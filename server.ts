import express from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import mammoth from 'mammoth';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to extract text from DOCX/DOC binary buffer
async function extractTextFromWordBuffer(buffer: Buffer, fileName?: string, mimeType?: string): Promise<string> {
  const isDocx =
    fileName?.toLowerCase().endsWith('.docx') ||
    mimeType?.includes('wordprocessingml');

  if (isDocx) {
    try {
      const result = await mammoth.extractRawText({ buffer });
      if (result.value && result.value.trim().length > 0) {
        return result.value.trim();
      }
    } catch (err) {
      console.warn('Mammoth DOCX extraction failed, falling back to binary text extraction:', err);
    }
  }

  // Fallback for legacy .doc (binary Word 97-2003) or malformed files:
  // Extract readable UTF-8 / Latin-1 / UTF-16LE sequences
  const utf8Text = buffer.toString('utf8').replace(/[^\p{L}\p{N}\p{P}\p{Z}\n\r\t]/gu, ' ').replace(/\s{3,}/g, '\n');
  if (utf8Text.trim().length > 40) {
    return utf8Text.trim();
  }
  return buffer.toString('latin1').replace(/[^\x20-\x7E\n\r\t]/g, ' ').replace(/\s{3,}/g, '\n').trim();
}

function isTransientError(error: any): boolean {
  const status = error?.status || error?.code;
  const msg = String(error?.message || '');
  return (
    status === 503 ||
    status === 429 ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT')
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function generateWithRetryAndFallback(
  ai: GoogleGenAI,
  contents: any
) {
  const attempts: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
  ];

  let lastError: any = null;

  for (let i = 0; i < attempts.length; i++) {
    const { model, thinkingLevel } = attempts[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          thinkingConfig: { thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              shuffle_questions: { type: Type.BOOLEAN },
              limit_one_response: { type: Type.BOOLEAN },
              show_score: { type: Type.BOOLEAN },
              default_points: { type: Type.INTEGER },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    number: { type: Type.INTEGER },
                    type: { type: Type.STRING },
                    question_text: { type: Type.STRING },
                    options: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    correct_answer: { type: Type.STRING },
                    points: { type: Type.INTEGER },
                    image_note: { type: Type.STRING },
                  },
                  required: ['number', 'type', 'question_text', 'points'],
                },
              },
              ambiguous_questions: {
                type: Type.ARRAY,
                items: { type: Type.INTEGER },
              },
            },
            required: ['title', 'description', 'questions'],
          },
        },
      });
      return response;
    } catch (err: any) {
      lastError = err;
      console.warn(`Attempt ${i + 1} with model ${model} failed:`, err?.message || err);
      if (isTransientError(err) && i < attempts.length - 1) {
        await sleep(700 * (i + 1));
        continue;
      }
      if (!isTransientError(err)) {
        throw err;
      }
    }
  }

  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  // Initialize Gemini AI SDK with required User-Agent header
  const apiKey = process.env.GEMINI_API_KEY || '';
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  // API endpoint to parse exam raw text or uploaded PDF/DOC/DOCX files into structured quiz format using Gemini AI
  app.post('/api/parse-quiz', async (req, res) => {
    try {
      const { rawText, fileData, mimeType, fileName } = req.body;
      if (!rawText && !fileData) {
        return res.status(400).json({ error: 'rawText or fileData is required.' });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please set GEMINI_API_KEY in Settings > Secrets.',
        });
      }

      const prompt = `
Anda adalah asisten pembuat kuis Google Form AI yang sangat teliti. Analisis dokumen/teks paket soal berikut dan ubah menjadi struktur JSON kuis yang terstruktur.

ATURAN PARSING:
1. Ekstrak Judul Kuis (mis. "Ulangan Harian Matematika Kelas 8") dan Petunjuk Pengerjaan (Deskripsi).
2. Ekstrak SEMUA soal secara berurutan sesuai nomor aslinya. Jangan mengubah, meringkas, atau menambah isi soal.
3. Tentukan jenis pertanyaan: "multiple_choice" (pilihan ganda A-E), "short_answer" (isian singkat), "essay" (uraian/esai), atau "true_false" (benar/salah).
4. Untuk pilihan ganda, ekstrak opsi pilihan A, B, C, D, E (atau A-D jika hanya 4).
5. Ekstrak KUNCI JAWABAN jika ada di teks/dokumen (mis. "Kunci: A" atau bagian kunci jawaban di akhir dokumen). Jika tidak ada, isi string kosong "".
6. Berikan default points (mis. 2 untuk pilihan ganda/isian, 0 untuk uraian).
7. Jika ada gambar, tabel, atau rumus matematika/simbol yang tidak bisa direpresentasikan sebagai teks biasa, masukkan catatan dalam tanda [GAMBAR/TABEL: ...] di teks soal dan isi image_note.
8. Identifikasi nomor soal yang ambigu atau kunci tidak jelas ke dalam "ambiguous_questions".
`;

      let contents: any;
      let extractedPreviewText: string | undefined;

      if (fileData && mimeType) {
        let base64Content = fileData;
        if (fileData.includes(',')) {
          base64Content = fileData.split(',')[1];
        }

        const buffer = Buffer.from(base64Content, 'base64');
        const lowerName = (fileName || '').toLowerCase();

        if (
          mimeType.includes('wordprocessingml') ||
          mimeType.includes('msword') ||
          mimeType.includes('doc') ||
          lowerName.endsWith('.docx') ||
          lowerName.endsWith('.doc')
        ) {
          const extractedText = await extractTextFromWordBuffer(buffer, fileName, mimeType);
          if (!extractedText || extractedText.trim().length < 5) {
            return res.status(400).json({
              error: 'Teks pada dokumen Word tidak dapat diekstrak. Pastikan file .docx tidak kosong atau terkunci password.',
            });
          }
          extractedPreviewText = extractedText;
          contents = `${prompt}\nDOKUMEN PAKET SOAL:\n---\n${extractedText}\n---`;
        } else if (mimeType.includes('pdf') || lowerName.endsWith('.pdf')) {
          contents = {
            parts: [
              {
                inlineData: {
                  data: base64Content,
                  mimeType: 'application/pdf',
                },
              },
              {
                text: prompt,
              },
            ],
          };
        } else {
          const textContent = buffer.toString('utf8');
          extractedPreviewText = textContent;
          contents = `${prompt}\nDOKUMEN PAKET SOAL:\n---\n${textContent}\n---`;
        }
      } else {
        contents = `${prompt}\nTEKS PAKET SOAL:\n---\n${rawText}\n---`;
      }

      const response = await generateWithRetryAndFallback(ai, contents);

      const textResult = response.text;
      if (!textResult) {
        throw new Error('No response from Gemini AI');
      }

      const parsedData = JSON.parse(textResult.trim());
      return res.json({
        ...parsedData,
        extractedText: extractedPreviewText,
      });
    } catch (error: any) {
      console.error('Error parsing quiz with Gemini:', error);
      const status = typeof error?.status === 'number' ? error.status : isTransientError(error) ? 503 : 500;
      const message =
        status === 503
          ? 'Server AI sedang mengalami lonjakan permintaan sementara (503). Silakan tunggu beberapa detik lalu coba lagi.'
          : error?.message || 'Failed to parse quiz document.';
      return res.status(status).json({ error: message });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
