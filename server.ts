import express from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

function calculateQuestionDifficultyScore(q: {
  type?: string;
  question_text?: string;
  options?: string[];
  matching_rows?: string[];
  points?: number;
  image_ref?: string;
}): number {
  let score = 10;
  const t = String(q.type || '').toLowerCase();

  // 1. Bobot dasar berdasarkan tipe model tes
  if (t === 'essay' || t.includes('esai') || t.includes('uraian')) {
    score = 28;
  } else if (t === 'matching' || t.includes('jodoh')) {
    const rowCount = Array.isArray(q.matching_rows) ? q.matching_rows.length : 3;
    score = 20 + Math.min(8, rowCount * 1.5);
  } else if (t === 'short_answer' || t.includes('isian') || t.includes('singkat')) {
    score = 16;
  } else if (t === 'multiple_choice' || t.includes('pilihan') || t.includes('ganda')) {
    score = 11;
  } else if (t === 'true_false' || t.includes('benar')) {
    score = 8;
  }

  const text = String(q.question_text || '');

  // 2. Deteksi rumus matematika/sains & komputasi tingkat tinggi
  if (/[²³ⁿ√±×÷≠≈≤≥∞πθαβγΔΣ∫∂∇%^/+\-=]/.test(text)) {
    score += 6;
  }
  if (
    /\b(hitunglah|tentukan|analisis|buktikan|turunkan|persamaan|gradien|integral|diferensial|kecepatan|percepatan|massa|energi|volume|luas\s+permukaan|matriks|peluang|vektor)\b/i.test(
      text
    )
  ) {
    score += 4;
  }

  // 3. Soal dengan interpretasi diagram/gambar
  if (q.image_ref || /\b(gambar|diagram|grafik|kurva|sketsa|tabel)\b/i.test(text)) {
    score += 4;
  }

  // 4. Soal dengan teks stimulus panjang
  if (text.length > 160) {
    score += 3;
  }

  // 5. Jika ada bobot poin awal
  if (typeof q.points === 'number' && Number.isFinite(q.points) && q.points > 0) {
    score = (score + q.points * 1.25) / 2;
  }

  return Math.max(1, score);
}

function distribute100Points<
  T extends {
    type?: string;
    question_text?: string;
    points: number;
    options?: string[];
    matching_rows?: string[];
    image_ref?: string;
  }
>(questions: T[]): T[] {
  const n = questions.length;
  if (n === 0) return [];

  if (n === 1) {
    return [{ ...questions[0], points: 100 }];
  }

  if (n >= 100) {
    return questions.map((q, idx) => ({
      ...q,
      points: idx < 100 ? 1 : 0,
    }));
  }

  const minPointsPerQuestion = 1;
  const poolToDistribute = 100 - n * minPointsPerQuestion;

  const weights = questions.map((q) => calculateQuestionDifficultyScore(q));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  const rawShares = weights.map((w) => (w / totalWeight) * poolToDistribute);
  const baseAllocations = rawShares.map((s) => Math.floor(s));
  const remainders = rawShares.map((s, idx) => ({
    index: idx,
    remainder: s - baseAllocations[idx],
    weight: weights[idx],
  }));

  const currentSum = baseAllocations.reduce((acc, b) => acc + b, 0);
  const deficit = poolToDistribute - currentSum;

  remainders.sort((a, b) => {
    if (Math.abs(b.remainder - a.remainder) > 0.000001) {
      return b.remainder - a.remainder;
    }
    return b.weight - a.weight;
  });

  for (let i = 0; i < deficit; i++) {
    const targetIdx = remainders[i % n].index;
    baseAllocations[targetIdx] += 1;
  }

  const finalPoints = baseAllocations.map((b) => b + minPointsPerQuestion);

  const totalCheck = finalPoints.reduce((acc, p) => acc + p, 0);
  if (totalCheck !== 100) {
    const diff = 100 - totalCheck;
    let maxIdx = 0;
    for (let i = 1; i < n; i++) {
      if (finalPoints[i] > finalPoints[maxIdx]) {
        maxIdx = i;
      }
    }
    finalPoints[maxIdx] += diff;
  }

  return questions.map((q, idx) => ({
    ...q,
    points: Math.max(1, Math.round(finalPoints[idx])),
  }));
}

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

function isTransientError(error: unknown): boolean {
  const err = error as { status?: number; code?: number | string; message?: string };
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || (typeof error === 'string' ? error : ''));
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('overloaded') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('fetch failed')
  );
}

function cleanErrorMessage(error: unknown, fallbackMessage = 'Gagal memproses permintaan AI.'): string {
  if (!error) return fallbackMessage;
  let msg = '';
  if (typeof error === 'string') {
    msg = error;
  } else if (typeof error === 'object' && error !== null) {
    const anyErr = error as { message?: unknown; error?: unknown; status?: unknown };
    if (typeof anyErr.message === 'string') {
      msg = anyErr.message;
    } else if (typeof anyErr.error === 'string') {
      msg = anyErr.error;
    } else {
      try {
        msg = JSON.stringify(error);
      } catch {
        msg = String(error);
      }
    }
  } else {
    msg = String(error);
  }

  // If error message is JSON string from Gemini API
  if (msg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(msg);
      if (parsed?.error?.message) {
        msg = String(parsed.error.message);
      } else if (parsed?.message) {
        msg = String(parsed.message);
      }
    } catch {
      // ignore JSON parse error
    }
  }

  if (
    msg.includes('503') ||
    msg.includes('high demand') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('overloaded')
  ) {
    return 'Layanan Gemini AI sedang mengalami lonjakan beban sementara (503). Silakan coba lagi beberapa saat lagi.';
  }

  return msg.trim() || fallbackMessage;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function cleanLatexResponse(raw: string): string {
  let text = raw.trim();
  // Remove markdown fenced blocks if present
  text = text.replace(/^```(?:latex|tex|math)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  // Remove outer $$ ... $$ or $ ... $ if model wrapped the entire expression
  if (text.startsWith('$$') && text.endsWith('$$') && text.length > 4) {
    text = text.slice(2, -2).trim();
  } else if (text.startsWith('$') && text.endsWith('$') && text.length > 2 && !text.slice(1, -1).includes('$')) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function sanitizeImageRef(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(/^\[\[GAMBAR_FILE:/i, '')
    .replace(/\]\]$/g, '')
    .split('|')[0]
    .trim();
  return /^img-[a-zA-Z0-9_-]+$/.test(cleaned) ? cleaned : undefined;
}

function sanitizeImageBox(raw: unknown): [number, number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined;
  const nums = raw.map((n) => Math.round(Number(n)));
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  const ymin = Math.max(0, Math.min(990, nums[0]));
  const xmin = Math.max(0, Math.min(990, nums[1]));
  const ymax = Math.max(ymin + 15, Math.min(1000, nums[2]));
  const xmax = Math.max(xmin + 15, Math.min(1000, nums[3]));
  const heightSpan = ymax - ymin;
  const widthSpan = xmax - xmin;
  const areaFraction = (heightSpan * widthSpan) / 1_000_000;
  // Tolak bounding box jika hampir satu halaman penuh (bukan gambar utama soal)
  if ((heightSpan > 800 && widthSpan > 800) || areaFraction > 0.65) {
    return undefined;
  }
  return [ymin, xmin, ymax, xmax];
}

function repairTruncatedJson(jsonStr: string): string | null {
  let str = jsonStr.trim();
  if (!str) return null;

  let inString = false;
  let escape = false;
  const stack: string[] = [];

  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (char === '\\') {
      escape = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (char === '{' || char === '[') {
        stack.push(char);
      } else if (char === '}' && stack[stack.length - 1] === '{') {
        stack.pop();
      } else if (char === ']' && stack[stack.length - 1] === '[') {
        stack.pop();
      }
    }
  }

  if (inString) {
    str += '"';
  }

  // Remove trailing dangling comma or colon
  str = str.replace(/,\s*$/, '');
  str = str.replace(/:\s*$/, ': null');

  // Close unclosed brackets and braces
  while (stack.length > 0) {
    const last = stack.pop();
    str = str.replace(/,\s*$/, '');
    if (last === '{') {
      str += '}';
    } else if (last === '[') {
      str += ']';
    }
  }

  return str;
}

function extractCleanJson<T>(rawText: unknown, fallback: T): T {
  if (typeof rawText !== 'string') return fallback;
  let text = rawText.trim();
  if (!text) return fallback;

  // 1. Remove markdown fences (e.g. ```json ... ```)
  text = text.replace(/^```(?:json|JSON)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();

  // 2. Direct JSON parse attempt
  try {
    const res = JSON.parse(text);
    if (res !== null && typeof res === 'object') return res as T;
  } catch {
    // continue to repair
  }

  // 3. Locate boundaries of object or array
  const firstBrace = text.indexOf('{');
  const firstBracket = text.indexOf('[');
  let startIdx = -1;
  let isObject = true;

  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    startIdx = firstBrace;
    isObject = true;
  } else if (firstBracket !== -1) {
    startIdx = firstBracket;
    isObject = false;
  }

  if (startIdx !== -1) {
    const candidate = text.slice(startIdx);
    const lastEnd = isObject ? candidate.lastIndexOf('}') : candidate.lastIndexOf(']');
    if (lastEnd !== -1 && lastEnd > 0) {
      const sub = candidate.slice(0, lastEnd + 1);
      try {
        const res = JSON.parse(sub);
        if (res !== null && typeof res === 'object') return res as T;
      } catch {
        // continue to repair
      }
    }

    // 4. Try repairing truncated JSON stream
    const repaired = repairTruncatedJson(candidate);
    if (repaired) {
      try {
        const res = JSON.parse(repaired);
        if (res !== null && typeof res === 'object') return res as T;
      } catch {
        // continue
      }
    }
  }

  return fallback;
}

async function callGeminiWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: unknown;
    systemInstruction?: string;
    jsonSchema?: Record<string, unknown>;
  }
) {
  const attempts: Array<{
    model: string;
    thinkingConfig?: { thinkingLevel: ThinkingLevel };
    backoffMs: number;
  }> = [
    { model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, backoffMs: 0 },
    { model: 'gemini-3.1-flash-lite', thinkingConfig: undefined, backoffMs: 650 },
    { model: 'gemini-4-hydrogen', thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, backoffMs: 1500 },
    { model: 'gemini-3.1-flash-lite', thinkingConfig: undefined, backoffMs: 2500 },
  ];

  let lastError: unknown = null;

  for (let i = 0; i < attempts.length; i++) {
    const { model, thinkingConfig, backoffMs } = attempts[i];
    if (i > 0 && backoffMs > 0) {
      await sleep(backoffMs + Math.floor(Math.random() * 300));
    }

    try {
      const config: Record<string, unknown> = {
        maxOutputTokens: 8192,
      };
      if (thinkingConfig) {
        config.thinkingConfig = thinkingConfig;
      }
      if (params.systemInstruction) {
        config.systemInstruction = params.systemInstruction;
      }
      if (params.jsonSchema) {
        config.responseMimeType = 'application/json';
        config.responseSchema = params.jsonSchema;
      }

      const response = await ai.models.generateContent({
        model,
        contents: params.contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
        config,
      });

      if (typeof response.text === 'string' && response.text.trim()) {
        return response;
      }

      // Check candidate text if response.text is empty
      const candidateText = response.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('');
      if (candidateText && candidateText.trim()) {
        return {
          ...response,
          text: candidateText,
        };
      }

      console.warn(`Gemini attempt ${i + 1} (${model}) returned empty response text.`);
      if (i < attempts.length - 1) {
        continue;
      }
      return response;
    } catch (err) {
      lastError = err;
      console.warn(`Gemini attempt ${i + 1} (${model}) failed:`, (err as Error)?.message || err);
      if (isTransientError(err) && i < attempts.length - 1) {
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
  app.use(express.json({ limit: '15mb' }));
  app.use(express.urlencoded({ extended: true, limit: '15mb' }));

  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  // Middleware CORS & preflight OPTIONS handler
  app.use('/api', (req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  app.get('/api/analyze-math', (_req, res) => {
    res.json({ ok: true, message: 'Endpoint /api/analyze-math siap menerima request POST.' });
  });

  app.get('/api/generate-quiz', (_req, res) => {
    res.json({ ok: true, message: 'Endpoint /api/generate-quiz siap menerima request POST.' });
  });

  app.post('/api/analyze-math', async (req, res) => {
    try {
      const { mode, latex, imageData, mimeType, context, task, pdfBase64, questionText, questionNumber } =
        req.body ?? {};

      if (typeof mode !== 'string') {
        return res.status(400).json({ error: 'Parameter "mode" wajib diisi.' });
      }

      const apiKey = process.env.GEMINI_API_KEY || '';
      if (!apiKey) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY belum dikonfigurasi di server. Atur di Settings > Secrets terlebih dahulu.',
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

      if (mode === 'transcribe_formula') {
        if (typeof imageData !== 'string' || !imageData) {
          return res.status(400).json({ error: 'Data gambar wajib disertakan.' });
        }
        const normalizedMime = typeof mimeType === 'string' ? mimeType.toLowerCase().trim() : 'image/png';
        if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
          return res.status(400).json({
            error: `Format gambar "${normalizedMime}" tidak didukung langsung untuk transkripsi visual. Gunakan PNG, JPEG, WEBP, atau GIF.`,
          });
        }

        const base64Content = imageData.includes(',') ? imageData.split(',')[1] : imageData;
        const safeMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;

        const systemInstruction =
          'Transkripsikan rumus pada gambar ke LaTeX yang valid. Keluarkan HANYA kode LaTeX tanpa penjelasan. Jika ada bagian yang tidak terbaca, tandai dengan \\text{[tidak terbaca]}.';

        const response = await callGeminiWithFallback(ai, {
          systemInstruction,
          contents: {
            parts: [
              {
                inlineData: {
                  data: base64Content,
                  mimeType: safeMime,
                },
              },
              {
                text: 'Transkripsikan rumus matematika atau persamaan pada gambar ini ke LaTeX yang valid.',
              },
            ],
          },
        });

        const resultLatex = cleanLatexResponse(response.text || '');
        if (!resultLatex) {
          return res.status(502).json({ error: 'AI tidak mengembalikan hasil transkripsi.' });
        }

        return res.json({
          latex: resultLatex,
          analysis: 'Transkripsi rumus selesai. Silakan periksa dan sunting LaTeX di sebelah kanan bila diperlukan.',
        });
      }

      if (mode === 'describe_diagram') {
        if (typeof imageData !== 'string' || !imageData) {
          return res.status(400).json({ error: 'Data gambar wajib disertakan.' });
        }
        const normalizedMime = typeof mimeType === 'string' ? mimeType.toLowerCase().trim() : 'image/png';
        if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
          return res.status(400).json({
            error: `Format gambar "${normalizedMime}" tidak didukung langsung untuk analisis AI. Gunakan PNG, JPEG, WEBP, atau GIF.`,
          });
        }

        const base64Content = imageData.includes(',') ? imageData.split(',')[1] : imageData;
        const safeMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;

        const promptText = [
          'Analisis gambar diagram, grafik, atau ilustrasi dari dokumen Word ini.',
          'Berikan deskripsi singkat, padat, dan akurat dalam Bahasa Indonesia.',
          'Bila gambar memuat data numerik, titik koordinat, label sumbu, atau persamaan matematika, tuliskan pula ringkasan data dan persamaannya (gunakan LaTeX hanya bila relevan di field suggestedLatex).',
          typeof context === 'string' && context.trim() ? `Konteks paragraf sekitar: ${context.slice(0, 500)}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const response = await callGeminiWithFallback(ai, {
          contents: {
            parts: [
              {
                inlineData: {
                  data: base64Content,
                  mimeType: safeMime,
                },
              },
              { text: promptText },
            ],
          },
          jsonSchema: {
            type: Type.OBJECT,
            properties: {
              description: { type: Type.STRING },
              equationsOrData: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              suggestedLatex: { type: Type.STRING },
            },
            required: ['description'],
          },
        });

        const parsed = extractCleanJson<{
          description?: string;
          equationsOrData?: string[];
          suggestedLatex?: string;
        }>(response.text, {
          description: 'Tidak ada deskripsi yang dihasilkan.',
          equationsOrData: [],
          suggestedLatex: '',
        });
        return res.json({
          analysis: parsed.description || 'Tidak ada deskripsi yang dihasilkan.',
          equationsOrData: Array.isArray(parsed.equationsOrData) ? parsed.equationsOrData : [],
          suggestedLatex: parsed.suggestedLatex ? cleanLatexResponse(parsed.suggestedLatex) : '',
        });
      }

      if (mode === 'analyze_latex') {
        if (typeof latex !== 'string' || !latex.trim()) {
          return res.status(400).json({ error: 'Kode LaTeX tidak boleh kosong.' });
        }

        const actionInstruction =
          task === 'verify'
            ? 'Periksa kebenaran matematis serta sintaks LaTeX dari rumus ini. Jika ada kesalahan tanda, sintaks KaTeX, atau kekeliruan matematis, perbaiki.'
            : task === 'fix'
              ? 'Perbaiki sintaks LaTeX rumus ini agar valid untuk KaTeX dan rapi secara tipografi matematika.'
              : 'Jelaskan arti rumus matematika ini secara ringkas dalam Bahasa Indonesia, periksa validitas sintaks LaTeX/KaTeX-nya, dan berikan perbaikan LaTeX bila ada yang kurang tepat.';

        const promptText = [
          actionInstruction,
          `Rumus LaTeX: ${latex.slice(0, 4000)}`,
          typeof context === 'string' && context.trim() ? `Konteks dokumen: ${context.slice(0, 500)}` : '',
          'Jawab dalam JSON dengan:',
          '- explanation: penjelasan ringkas dalam Bahasa Indonesia (maksimal 4-6 kalimat).',
          '- isValid: boolean apakah rumus & sintaks LaTeX sudah benar.',
          '- suggestedLatex: kode LaTeX hasil perbaikan atau versi yang lebih bersih (tanpa tanda $ pembungkus). Jika sudah sempurna, kembalikan rumus aslinya.',
        ]
          .filter(Boolean)
          .join('\n');

        const response = await callGeminiWithFallback(ai, {
          contents: promptText,
          jsonSchema: {
            type: Type.OBJECT,
            properties: {
              explanation: { type: Type.STRING },
              isValid: { type: Type.BOOLEAN },
              suggestedLatex: { type: Type.STRING },
            },
            required: ['explanation', 'isValid', 'suggestedLatex'],
          },
        });

        const parsed = extractCleanJson<{
          explanation?: string;
          isValid?: boolean;
          suggestedLatex?: string;
        }>(response.text, {
          explanation: 'Analisis selesai.',
          isValid: true,
          suggestedLatex: latex,
        });
        return res.json({
          analysis: parsed.explanation || 'Analisis selesai.',
          isValid: typeof parsed.isValid === 'boolean' ? parsed.isValid : true,
          suggestedLatex: parsed.suggestedLatex ? cleanLatexResponse(parsed.suggestedLatex) : latex,
        });
      }

      if (mode === 'detect_question_figure') {
        if (typeof pdfBase64 !== 'string' || !pdfBase64.trim()) {
          return res.status(400).json({ error: 'Data PDF wajib disertakan untuk mendeteksi gambar utama soal.' });
        }
        if (typeof questionText !== 'string' || !questionText.trim()) {
          return res.status(400).json({ error: 'Teks soal wajib diisi untuk mencocokkan gambar utama.' });
        }

        const cleanPdf = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64.trim();
        const qNumLabel =
          typeof questionNumber === 'number' && Number.isFinite(questionNumber)
            ? `Nomor soal: ${questionNumber}`
            : '';

        const promptText = [
          'Tugas: Temukan HANYA SATU gambar/diagram/grafik/ilustrasi UTAMA yang menjadi patokan untuk soal berikut di dalam PDF terlampir.',
          qNumLabel,
          `Teks soal: ${questionText.slice(0, 1500)}`,
          '',
          'ATURAN KETAT:',
          '1. Cari gambar/ilustrasi/diagram/bangun geometri/grafik yang benar-benar dirujuk atau menjadi bagian dari soal tersebut (bukan logo sekolah/kop surat, bukan header/footer, bukan watermark, dan BUKAN screenshot satu halaman penuh).',
          '2. Jika gambar utama tersebut ditemukan, kembalikan found = true, image_page = nomor halaman PDF (mulai dari 1), image_note = deskripsi singkat gambar utama dalam Bahasa Indonesia, dan image_box = [ymin, xmin, ymax, xmax] dalam skala 0..1000 yang melingkupi SECARA KETAT area gambar utamanya saja (tanpa teks soal maupun margin kosong).',
          '3. JANGAN pernah mengembalikan koordinat halaman penuh seperti [0, 0, 1000, 1000]. Jika soal ini tidak memiliki gambar utama khusus, kembalikan found = false, image_page = 0, image_box = [], image_note = "Tidak ada gambar utama pada soal ini.".',
        ]
          .filter(Boolean)
          .join('\n');

        const response = await callGeminiWithFallback(ai, {
          contents: {
            parts: [
              {
                inlineData: {
                  data: cleanPdf,
                  mimeType: 'application/pdf',
                },
              },
              { text: promptText },
            ],
          },
          jsonSchema: {
            type: Type.OBJECT,
            properties: {
              found: { type: Type.BOOLEAN },
              image_page: { type: Type.INTEGER },
              image_box: {
                type: Type.ARRAY,
                items: { type: Type.INTEGER },
              },
              image_note: { type: Type.STRING },
            },
            required: ['found', 'image_page', 'image_box', 'image_note'],
          },
        });

        const parsed = extractCleanJson<{
          found?: boolean;
          image_page?: number;
          image_box?: number[];
          image_note?: string;
        }>(response.text, {
          found: false,
          image_page: 0,
          image_box: [],
          image_note: 'Tidak ditemukan gambar utama khusus untuk soal ini.',
        });
        const validBox = parsed.found ? sanitizeImageBox(parsed.image_box) : undefined;
        const validPage =
          typeof parsed.image_page === 'number' && parsed.image_page >= 1
            ? Math.round(parsed.image_page)
            : 0;

        if (!parsed.found || !validBox || validPage < 1) {
          return res.json({
            found: false,
            image_page: 0,
            image_box: [],
            image_note:
              typeof parsed.image_note === 'string' && parsed.image_note.trim()
                ? parsed.image_note
                : 'Tidak ditemukan gambar utama khusus untuk soal ini.',
          });
        }

        return res.json({
          found: true,
          image_page: validPage,
          image_box: validBox,
          image_note:
            typeof parsed.image_note === 'string' && parsed.image_note.trim()
              ? parsed.image_note
              : 'Gambar utama soal terdeteksi.',
        });
      }

      return res.status(400).json({ error: `Mode analisis "${mode}" tidak dikenali.` });
    } catch (error: unknown) {
      console.error('Error in /api/analyze-math:', error);
      const status = isTransientError(error) ? 503 : 500;
      const message = cleanErrorMessage(error, 'Gagal memproses permintaan Analisis AI.');
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/generate-quiz', async (req, res) => {
    try {
      const { documentText, pdfBase64, fileName, quizMode = 'auto', questionCount = 5, allowedTypes } = req.body ?? {};

      const hasPdf = typeof pdfBase64 === 'string' && pdfBase64.trim().length > 0;
      const hasText = typeof documentText === 'string' && documentText.trim().length > 0;

      if (!hasPdf && !hasText) {
        return res.status(400).json({ error: 'Konten dokumen kosong, tidak dapat dijadikan kuis.' });
      }

      const apiKey = process.env.GEMINI_API_KEY || '';
      if (!apiKey) {
        return res.status(500).json({
          error: 'GEMINI_API_KEY belum dikonfigurasi di server. Atur di Settings > Secrets terlebih dahulu.',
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

      const modeInstruction =
        quizMode === 'extract'
          ? 'MODE EKSTRAK: Dokumen ini adalah naskah soal. Ekstrak SEMUA soal secara berurutan dari awal sampai akhir lengkap dengan nomor soal, opsi pilihan jawaban, pasangan menjodohkan, kunci jawaban (jika tertulis), dan poin/bobot.'
          : quizMode === 'generate'
            ? `MODE BUAT SOAL: Dokumen ini adalah bahan/materi ajar. Buatlah ${Math.min(20, Math.max(2, Number(questionCount) || 5))} soal kuis berkualitas dari materi tersebut (mencakup variasi tipe soal yang diminta: ${Array.isArray(allowedTypes) && allowedTypes.length > 0 ? allowedTypes.join(', ') : 'multiple_choice, short_answer, matching, essay'}). Sertakan kunci jawaban dan poin.`
            : `MODE DETEKSI CERDAS: Periksa apakah dokumen berisi soal ujian/latihan yang sudah ada. Jika SUDAH berisi butir soal, ekstrak seluruh soal tersebut secara utuh ("sourceMode": "extracted"). Jika dokumen hanya berisi materi/catatan tanpa butir soal, buatlah ${Math.min(15, Math.max(3, Number(questionCount) || 5))} butir soal kuis yang relevan dan akurat dari materi tersebut ("sourceMode": "generated") dengan variasi tipe: multiple_choice, short_answer, matching, dan essay.`;

      const promptHeader = `
Anda adalah mesin pembuat kuis Google Form ("Word Math Reader -> Kuis") yang ahli membaca dokumen matematika, sains, dan soal ujian (DOCX, DOC, maupun PDF).
Nama file sumber: ${typeof fileName === 'string' ? fileName.slice(0, 120) : 'Dokumen'}

${modeInstruction}

ATURAN PEMETAAN MODEL TES & FORMAT:
1. Petakan setiap soal ke salah satu tipe persis berikut:
   - "multiple_choice": Pilihan Ganda (isi options mis. ["A. ...", "B. ...", "C. ...", "D. ..."])
   - "short_answer": Isian Singkat (jawaban singkat berupa angka/kata/frasa)
   - "matching": Menjodohkan (isi matching_rows untuk daftar pernyataan kiri dan matching_columns untuk daftar pilihan kanan)
   - "essay": Esai / Uraian (pertanyaan uraian panjang)
   - "true_false": Benar / Salah (opsi ["Benar", "Salah"])
2. DILARANG memakai sintaks LaTeX (tanpa $, $$, \\frac, \\sqrt, \\sum, \\(, \\[) karena Google Form tidak merender LaTeX. Gunakan teks biasa dan simbol Unicode rapi: x², x₁, √(a² + b²), ½, ¾, ±, ×, ÷, ≠, ≈, ≤, ≥, ∞, π, θ, α, β, Δ, Σ, ∫, →, °, H₂O.
3. ATURAN DETEKSI GAMBAR UTAMA OTOMATIS (BUKAN SCREENSHOT HALAMAN PENUH):
   - Periksa secara otomatis setiap soal: apabila teks soal memuat petunjuk visual ("perhatikan gambar", "diagram", "grafik", "bangun", "rangkaian", "koordinat", "tabel bergambar", dll.) atau secara visual terdapat gambar/diagram yang menjadi patokan soal tersebut, WAJIB tautkan gambar utamanya.
   - ABAIKAN logo sekolah/instansi (kop surat), header/footer halaman, watermark, ikon dekoratif kecil, dan JANGAN pernah mengambil screenshot satu halaman penuh.
   - Jika pada teks dokumen Word (.docx/.doc) atau hasil parsing terdapat penanda gambar tertanam [[GAMBAR_FILE:img-1 | ...]] yang benar-benar merupakan gambar utama soal tersebut, isi "image_ref" HANYA dengan ID murninya (mis. "img-1") lalu HAPUS seluruh tag [[GAMBAR_FILE:...]] dari teks soal.
   - Jika membaca dokumen PDF secara visual dan soal memiliki gambar utama (baik foto/raster maupun diagram vektor), WAJIB isi:
     * "image_note": deskripsi singkat gambar utama tersebut.
     * "image_page": nomor halaman PDF (mulai dari 1).
     * "image_box": koordinat kotak pembatas KETAT [ymin, xmin, ymax, xmax] dalam skala 0..1000 yang melingkupi HANYA gambar/diagram utamanya saja (tanpa teks soal, tanpa pilihan jawaban, dan tanpa margin halaman; DILARANG mengisi [0,0,1000,1000]).
   - Jika soal tidak membutuhkan atau tidak memiliki gambar utama, biarkan "image_ref", "image_page", dan "image_box" kosong.
4. ATURAN BOBOT POIN TOTAL 100 (BILANGAN BULAT):
   - Seluruh soal dalam satu kuis WAJIB memiliki total penjumlahan poin persis 100.
   - Poin setiap soal harus berupa BILANGAN BULAT (tanpa desimal/pecahan).
   - Berikan poin lebih tinggi (mis. 15, 20, 25) untuk soal yang tingkat kesulitannya tinggi (kompleks, penalaran, esai, hitungan bertingkat), dan poin lebih rendah (mis. 5, 10) untuk soal yang mudah atau langsung. Pastikan jumlah total seluruh soal tepat 100 poin.
5. Gunakan Bahasa Indonesia yang jelas dan rapi.
`;

      let contents: unknown;
      if (hasPdf) {
        const cleanBase64 = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64;
        contents = {
          parts: [
            {
              inlineData: {
                data: cleanBase64,
                mimeType: 'application/pdf',
              },
            },
            {
              text: hasText
                ? `${promptHeader}\nPETUNJUK TAMBAHAN & PENANDA HALAMAN:\n${String(documentText).slice(0, 12000)}`
                : promptHeader,
            },
          ],
        };
      } else {
        contents = `${promptHeader}\nISI DOKUMEN:\n---\n${String(documentText).slice(0, 45000)}\n---`;
      }

      const response = await callGeminiWithFallback(ai, {
        contents,
        jsonSchema: {
          type: Type.OBJECT,
          properties: {
            sourceMode: { type: Type.STRING },
            summaryNote: { type: Type.STRING },
            settings: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                shuffle_questions: { type: Type.BOOLEAN },
                limit_one_response: { type: Type.BOOLEAN },
                show_score: { type: Type.BOOLEAN },
                default_points: { type: Type.INTEGER },
              },
              required: ['title', 'description'],
            },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  number: { type: Type.INTEGER },
                  type: { type: Type.STRING },
                  question_text: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  matching_rows: { type: Type.ARRAY, items: { type: Type.STRING } },
                  matching_columns: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correct_answer: { type: Type.STRING },
                  points: { type: Type.INTEGER },
                  image_ref: { type: Type.STRING },
                  image_note: { type: Type.STRING },
                  image_page: { type: Type.INTEGER },
                  image_box: {
                    type: Type.ARRAY,
                    items: { type: Type.INTEGER },
                  },
                },
                required: ['number', 'type', 'question_text', 'points'],
              },
            },
          },
          required: ['settings', 'questions'],
        },
      });

      const parsed = extractCleanJson<{
        sourceMode?: string;
        summaryNote?: string;
        settings?: {
          title?: string;
          description?: string;
          shuffle_questions?: boolean;
          limit_one_response?: boolean;
          show_score?: boolean;
          default_points?: number;
        };
        questions?: Array<Record<string, unknown>>;
      }>(response.text, { settings: {}, questions: [] });

      const normalizeType = (t: string, q: Record<string, unknown>) => {
        const lower = String(t || '').toLowerCase();
        if (lower.includes('match') || lower.includes('jodoh')) return 'matching';
        if (lower.includes('short') || lower.includes('isian') || lower.includes('singkat')) return 'short_answer';
        if (lower.includes('essay') || lower.includes('esai') || lower.includes('uraian')) return 'essay';
        if (lower.includes('true') || lower.includes('benar')) return 'true_false';
        if (lower.includes('multi') || lower.includes('pilihan') || lower.includes('ganda')) return 'multiple_choice';
        if (Array.isArray(q.matching_rows) && q.matching_rows.length > 0) return 'matching';
        if (Array.isArray(q.options) && q.options.length > 0) return 'multiple_choice';
        return 'short_answer';
      };

      const questions = Array.isArray(parsed.questions)
        ? parsed.questions.map((q: Record<string, unknown>, idx: number) => ({
            id: `q-${Date.now()}-${idx + 1}`,
            number: typeof q.number === 'number' ? q.number : idx + 1,
            type: normalizeType(String(q.type || ''), q),
            question_text: String(q.question_text || '').replace(/\[\[GAMBAR_FILE:[^\]]+\]\]/g, '').trim(),
            options: Array.isArray(q.options) ? q.options.map((o) => String(o)) : [],
            matching_rows: Array.isArray(q.matching_rows) ? q.matching_rows.map((r) => String(r)) : [],
            matching_columns: Array.isArray(q.matching_columns) ? q.matching_columns.map((c) => String(c)) : [],
            correct_answer: String(q.correct_answer || ''),
            points: typeof q.points === 'number' && Number.isFinite(q.points) ? Math.max(1, Math.round(q.points)) : 10,
            image_ref: sanitizeImageRef(q.image_ref),
            image_note: typeof q.image_note === 'string' && q.image_note ? q.image_note : undefined,
            image_page: typeof q.image_page === 'number' && q.image_page >= 1 ? Math.round(q.image_page) : undefined,
            image_box: sanitizeImageBox(q.image_box),
          }))
        : [];

      // Terapkan aturan ketat: seluruh soal total poinnya persis 100, berupa bilangan bulat, dan poin lebih tinggi untuk soal lebih sulit
      const normalizedQuestions = distribute100Points(questions);

      return res.json({
        sourceMode: parsed.sourceMode === 'extracted' ? 'extracted' : 'generated',
        summaryNote: typeof parsed.summaryNote === 'string' ? parsed.summaryNote : '',
        settings: {
          title: parsed.settings?.title || `Kuis — ${String(fileName || 'Dokumen').replace(/\.docx$/i, '')}`,
          description: parsed.settings?.description || 'Kuis dihasilkan otomatis dari Word Math Reader.',
          shuffle_questions: Boolean(parsed.settings?.shuffle_questions ?? false),
          limit_one_response: Boolean(parsed.settings?.limit_one_response ?? false),
          show_score: Boolean(parsed.settings?.show_score ?? true),
          default_points: Number(parsed.settings?.default_points) || 10,
        },
        questions: normalizedQuestions,
      });
    } catch (error: unknown) {
      console.error('Error in /api/generate-quiz:', error);
      const status = isTransientError(error) ? 503 : 500;
      const message = cleanErrorMessage(error, 'Gagal mengonversi dokumen menjadi kuis.');
      return res.status(status).json({ error: message });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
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
