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

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', 'n': 'ⁿ', 'i': 'ⁱ',
};

const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
  'a': 'ₐ', 'e': 'ₑ', 'i': 'ᵢ', 'n': 'ₙ', 'o': 'ₒ', 'x': 'ₓ',
};

function toSuperscript(str: string): string {
  return [...str].map((c) => SUPERSCRIPT_MAP[c] ?? c).join('');
}

function toSubscript(str: string): string {
  return [...str].map((c) => SUBSCRIPT_MAP[c] ?? c).join('');
}

function sanitizeLatexToUnicode(input: string): string {
  if (!input) return input;
  let s = input;
  // Strip LaTeX math delimiters
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, '$1');
  s = s.replace(/\$([^$]+?)\$/g, '$1');
  s = s.replace(/\\\[|\\\]|\\\(|\\\)/g, '');
  // Common fractions
  s = s.replace(/\\d?frac\{1\}\{2\}/g, '½');
  s = s.replace(/\\d?frac\{1\}\{3\}/g, '⅓');
  s = s.replace(/\\d?frac\{2\}\{3\}/g, '⅔');
  s = s.replace(/\\d?frac\{1\}\{4\}/g, '¼');
  s = s.replace(/\\d?frac\{3\}\{4\}/g, '¾');
  s = s.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, a, b) => {
    const cleanA = String(a).trim();
    const cleanB = String(b).trim();
    const wrapA = /[+\-\s]/.test(cleanA) ? `(${cleanA})` : cleanA;
    const wrapB = /[+\-\s]/.test(cleanB) ? `(${cleanB})` : cleanB;
    return `${wrapA}/${wrapB}`;
  });
  // Roots
  s = s.replace(/\\sqrt\[3\]\{([^{}]+)\}/g, '∛($1)');
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, (_m, inner) =>
    inner.length === 1 ? `√${inner}` : `√(${inner})`
  );
  // Common symbols
  const symbolMap: Array<[RegExp, string]> = [
    [/\\times/g, '×'],
    [/\\cdot/g, '·'],
    [/\\div/g, '÷'],
    [/\\pm/g, '±'],
    [/\\neq|\\ne(?![a-z])/g, '≠'],
    [/\\approx/g, '≈'],
    [/\\leq|\\le(?![a-z])/g, '≤'],
    [/\\geq|\\ge(?![a-z])/g, '≥'],
    [/\\infty/g, '∞'],
    [/\\pi(?![a-z])/g, 'π'],
    [/\\theta/g, 'θ'],
    [/\\alpha/g, 'α'],
    [/\\beta/g, 'β'],
    [/\\gamma/g, 'γ'],
    [/\\Delta/g, 'Δ'],
    [/\\Sigma|\\sum/g, 'Σ'],
    [/\\int/g, '∫'],
    [/\\partial/g, '∂'],
    [/\\nabla/g, '∇'],
    [/\\in(?![a-z])/g, '∈'],
    [/\\notin/g, '∉'],
    [/\\subset/g, '⊂'],
    [/\\cup/g, '∪'],
    [/\\cap/g, '∩'],
    [/\\rightarrow|\\to(?![a-z])/g, '→'],
    [/\\Rightarrow/g, '⇒'],
    [/\\Leftrightarrow/g, '⇔'],
    [/\\rightleftharpoons/g, '⇌'],
    [/\\forall/g, '∀'],
    [/\\exists/g, '∃'],
    [/\\circ|\^\\circ/g, '°'],
    [/\\mu(?![a-z])/g, 'μ'],
    [/\\Omega/g, 'Ω'],
  ];
  for (const [regex, rep] of symbolMap) {
    s = s.replace(regex, rep);
  }
  // Superscripts & subscripts
  s = s.replace(/\^\{([^{}]+)\}/g, (_m, g1) => toSuperscript(g1));
  s = s.replace(/\^([0-9n])/g, (_m, g1) => toSuperscript(g1));
  s = s.replace(/_\{([^{}]+)\}/g, (_m, g1) => toSubscript(g1));
  s = s.replace(/_([0-9a-z])/g, (_m, g1) => toSubscript(g1));
  return s.trim();
}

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
                    matching_rows: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    matching_columns: {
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
  app.use(express.urlencoded({ extended: true, limit: '25mb' }));

  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  app.options(['/api/parse-quiz', '/api/parse-quiz/'], (_req, res) => {
    res.sendStatus(204);
  });

  // API endpoint to parse exam raw text or uploaded PDF/DOC/DOCX files into structured quiz format using Gemini AI
  app.post(['/api/parse-quiz', '/api/parse-quiz/'], async (req, res) => {
    try {
      const { rawText, fileData, mimeType, fileName } = req.body;
      if (!rawText && !fileData) {
        return res.status(400).json({ error: 'rawText or fileData is required.' });
      }

      const apiKey = process.env.GEMINI_API_KEY || '';
      if (!apiKey) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY is not configured. Please set GEMINI_API_KEY in Settings > Secrets.',
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = `
Anda adalah asisten pembuat kuis Google Form ("File to Google Form") yang ahli menganalisis dan membaca dokumen soal secara menyeluruh.
Analisis SELURUH isi dokumen atau teks paket soal berikut dari awal sampai akhir tanpa ada yang terlewat, dan ubah menjadi struktur JSON kuis yang siap dimasukkan ke Google Form.

ATURAN UTAMA ANALISIS & PEMETAAN MODEL TES:
1. Analisis dan petakan model tes setiap soal secara tepat ke salah satu tipe:
   - "multiple_choice": Pilihan Ganda (opsi pilihan A, B, C, D, E)
   - "short_answer": Isian Singkat (jawaban singkat kata/angka/frasa)
   - "matching": Menjodohkan (pasangan baris pernyataan/premis di kiri dan kolom pilihan jawaban di kanan)
   - "essay": Esai / Uraian (pertanyaan deskriptif/penjelasan panjang)
   - "true_false": Benar / Salah (pernyataan dengan dua opsi Benar atau Salah)
2. Ekstrak SEMUA soal secara berurutan sesuai nomor aslinya dari awal hingga akhir dokumen tanpa ada yang terlewat.
3. Untuk pilihan ganda, ekstrak opsi pilihan A, B, C, D, E secara lengkap.
4. Untuk soal menjodohkan ("matching"), ekstrak:
   - matching_rows: daftar pernyataan di baris (mis. ["1. Premis 1", "2. Premis 2", ...])
   - matching_columns: daftar pilihan jawaban di kolom pasangan (mis. ["A. Opsi A", "B. Opsi B", ...])
5. Ekstrak KUNCI JAWABAN jika ada di teks/dokumen. Jika tidak ada atau tidak jelas, isi string kosong "". Jangan menebak jika ambigu.
6. Ekstrak POIN / BOBOT NILAI (points) sesuai dengan nilai yang tertera pada setiap soal di dokumen (mis. 2, 3, 5, 10). Jika tidak disebutkan pada soal, gunakan nilai default_points (mis. 2 untuk pilihan ganda/isian/menjodohkan, 0 untuk uraian).
7. ATURAN RUMUS MATEMATIKA, KIMIA, FISIKA & SIMBOL (DILARANG MEMAKAI LATEX):
   - DILARANG keras memakai sintaks LaTeX: tanpa tanda $, $$, \\frac, \\sqrt, \\sum, \\(, \\[, dan sejenisnya (karena Google Form tidak merender LaTeX).
   - Konversi seluruh rumus, pangkat, indeks, pecahan, akar, reaksi kimia, dan notasi sains menjadi teks biasa dengan simbol Unicode yang rapi:
     * Pangkat: x², x³, aⁿ, 10⁻³
     * Indeks bawah: x₁, x₂, aₙ, H₂O, H₂SO₄, Fe³⁺
     * Akar: √x, ∛x, √(a² + b²)
     * Pecahan sederhana: ½, ¾, atau a/b; pecahan bertingkat gunakan tanda kurung: (a + b) / (c − d)
     * Simbol: ± × ÷ ≠ ≈ ≤ ≥ ∞ π θ α β γ Δ Σ ∫ ∂ ∇ ∈ ∉ ⊂ ∪ ∩ → ⇒ ⇔ ∀ ∃ ° ⇌ μ Ω
8. GAMBAR, DIAGRAM, & TABEL:
   - Jika ada gambar, grafik, bangun geometri, rangkaian, atau diagram yang tidak dapat direpresentasikan sebagai teks/Unicode, sisipkan tanda "[GAMBAR/TABEL: deskripsi singkat isi gambar/tabel]" di teks soal dan isi field image_note.
9. Identifikasi nomor soal yang memiliki gambar/tabel/rumus rumit atau kunci jawaban ambigu ke dalam "ambiguous_questions".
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

      const normalizeQuestionType = (t: string, q: any): string => {
        const lower = String(t || '').toLowerCase().trim();
        if (lower.includes('match') || lower.includes('jodoh') || lower.includes('pasang') || lower.includes('grid')) {
          return 'matching';
        }
        if (lower.includes('short') || lower.includes('isian') || lower.includes('singkat')) {
          return 'short_answer';
        }
        if (lower.includes('essay') || lower.includes('esai') || lower.includes('uraian') || lower.includes('paragraph')) {
          return 'essay';
        }
        if (lower.includes('true') || lower.includes('benar')) {
          return 'true_false';
        }
        if (lower.includes('multi') || lower.includes('pilihan') || lower.includes('ganda')) {
          return 'multiple_choice';
        }
        if (Array.isArray(q?.matching_rows) && q.matching_rows.length > 0) return 'matching';
        if (Array.isArray(q?.options) && q.options.length > 0) return 'multiple_choice';
        return 'short_answer';
      };

      const parsedData = JSON.parse(textResult.trim());
      if (Array.isArray(parsedData.questions)) {
        parsedData.questions = parsedData.questions.map((q: any) => ({
          ...q,
          type: normalizeQuestionType(q.type, q),
          question_text: sanitizeLatexToUnicode(q.question_text || ''),
          options: Array.isArray(q.options)
            ? q.options.map((opt: string) => sanitizeLatexToUnicode(opt))
            : q.options,
          matching_rows: Array.isArray(q.matching_rows)
            ? q.matching_rows.map((row: string) => sanitizeLatexToUnicode(row))
            : q.matching_rows,
          matching_columns: Array.isArray(q.matching_columns)
            ? q.matching_columns.map((col: string) => sanitizeLatexToUnicode(col))
            : q.matching_columns,
        }));
      }
      return res.json({
        ...parsedData,
        title: sanitizeLatexToUnicode(parsedData.title || ''),
        description: sanitizeLatexToUnicode(parsedData.description || ''),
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

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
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
