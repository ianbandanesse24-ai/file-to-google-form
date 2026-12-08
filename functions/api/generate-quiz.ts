import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { distribute100Points } from '../../src/lib/pointDistributor';

interface Env {
  GEMINI_API_KEY?: string;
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

  str = str.replace(/,\s*$/, '');
  str = str.replace(/:\s*$/, ': null');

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

  text = text.replace(/^```(?:json|JSON)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();

  try {
    const res = JSON.parse(text);
    if (res !== null && typeof res === 'object') return res as T;
  } catch {
    // continue
  }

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
        // continue
      }
    }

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

function cleanErrorMessage(error: unknown, fallbackMessage = 'Gagal memproses kuis.'): string {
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

  if (msg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(msg);
      if (parsed?.error?.message) {
        msg = String(parsed.error.message);
      } else if (parsed?.message) {
        msg = String(parsed.message);
      }
    } catch {
      // ignore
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

      const candidateText = response.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('');
      if (candidateText && candidateText.trim()) {
        return {
          ...response,
          text: candidateText,
        };
      }

      console.warn(`Gemini attempt ${i + 1} (${model}) returned empty text.`);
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

export async function onRequestPost(context: { request: Request; env: Env }) {
  try {
    const body = (await context.request.json()) as Record<string, unknown>;
    const {
      documentText,
      pdfBase64,
      fileName,
      quizMode = 'auto',
      questionCount = 5,
      allowedTypes,
    } = body;

    const hasPdf = typeof pdfBase64 === 'string' && pdfBase64.trim().length > 0;
    const hasText = typeof documentText === 'string' && documentText.trim().length > 0;

    if (!hasPdf && !hasText) {
      return Response.json({ error: 'Konten dokumen kosong.' }, { status: 400 });
    }

    const apiKey = process.env.GEMINI_API_KEY || context.env.GEMINI_API_KEY || '';
    if (!apiKey) {
      return Response.json({ error: 'GEMINI_API_KEY belum dikonfigurasi.' }, { status: 500 });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const modeInstruction =
      quizMode === 'extract'
        ? 'MODE EKSTRAK: Ekstrak seluruh soal yang ada di dokumen secara berurutan.'
        : quizMode === 'generate'
          ? `MODE BUAT SOAL: Buat ${Math.min(20, Math.max(2, Number(questionCount) || 5))} soal kuis dari materi dokumen (tipe: ${Array.isArray(allowedTypes) && allowedTypes.length > 0 ? allowedTypes.join(', ') : 'multiple_choice, short_answer, matching, essay'}).`
          : `MODE DETEKSI CERDAS: Jika dokumen berisi butir soal, ekstrak semuanya ("sourceMode": "extracted"). Jika berupa materi ajar tanpa soal, buatkan ${Math.min(15, Math.max(3, Number(questionCount) || 5))} soal variasi ("sourceMode": "generated").`;

    const promptHeader = `
Konversi dokumen berikut menjadi kuis Google Form tanpa LaTeX (pakai simbol Unicode rapi: x², √x, π, Δ, ∫, ±, ≤, ≥, ≠, →).
Tipe valid: multiple_choice, short_answer, matching, essay, true_false.
ATURAN DETEKSI GAMBAR UTAMA OTOMATIS (BUKAN SCREENSHOT HALAMAN PENUH):
- Periksa secara otomatis setiap soal: jika teks soal memuat petunjuk visual ("perhatikan gambar", "diagram", "grafik", "bangun", "rangkaian", dll.) atau secara visual ada gambar patokan soal, WAJIB tautkan gambar utamanya.
- Abaikan kop surat/logo instansi, header/footer, watermark, dan jangan pernah mengambil screenshot halaman penuh.
- Jika ada penanda [[GAMBAR_FILE:img-X | ...]] yang merupakan gambar utama soal, isi image_ref HANYA dengan ID murninya (mis. "img-1") lalu hapus tag dari teks soal.
- Jika membaca PDF secara visual dan soal memiliki gambar/diagram/grafik utama sebagai patokan soal, WAJIB berikan image_page (mulai 1), image_note, dan image_box [ymin, xmin, ymax, xmax] (0-1000) yang melingkupi HANYA gambar utamanya saja (ketat tanpa teks soal, DILARANG [0,0,1000,1000]).
ATURAN BOBOT POIN TOTAL 100 (BILANGAN BULAT):
- Jumlah total seluruh soal WAJIB tepat 100 poin integer.
- Poin setiap soal harus berupa BILANGAN BULAT tanpa pecahan/desimal.
- Soal yang tingkat kesulitannya lebih tinggi (kompleks, penalaran, esai, hitungan bertingkat) WAJIB diberikan poin lebih tinggi.
${modeInstruction}
`;

    const contents = hasPdf
      ? {
          parts: [
            {
              inlineData: {
                data: (pdfBase64 as string).includes(',') ? (pdfBase64 as string).split(',')[1] : (pdfBase64 as string),
                mimeType: 'application/pdf',
              },
            },
            { text: promptHeader },
          ],
        }
      : `${promptHeader}\nDOKUMEN:\n${String(documentText).slice(0, 45000)}`;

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
                image_box: { type: Type.ARRAY, items: { type: Type.INTEGER } },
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
      settings?: Record<string, unknown>;
      questions?: Array<Record<string, unknown>>;
    }>(response.text, { settings: {}, questions: [] });
    const questions = Array.isArray(parsed.questions)
      ? parsed.questions.map((q: Record<string, unknown>, idx: number) => ({
          id: `q-${Date.now()}-${idx + 1}`,
          number: typeof q.number === 'number' ? q.number : idx + 1,
          type: String(q.type || 'short_answer'),
          question_text: String(q.question_text || '').replace(/\[\[GAMBAR_FILE:[^\]]+\]\]/g, '').trim(),
          options: Array.isArray(q.options) ? q.options.map(String) : [],
          matching_rows: Array.isArray(q.matching_rows) ? q.matching_rows.map(String) : [],
          matching_columns: Array.isArray(q.matching_columns) ? q.matching_columns.map(String) : [],
          correct_answer: String(q.correct_answer || ''),
          points: typeof q.points === 'number' ? q.points : 10,
          image_ref: (() => {
            if (typeof q.image_ref !== 'string') return undefined;
            const cleaned = q.image_ref.replace(/^\[\[GAMBAR_FILE:/i, '').replace(/\]\]$/g, '').split('|')[0].trim();
            return /^img-[a-zA-Z0-9_-]+$/.test(cleaned) ? cleaned : undefined;
          })(),
          image_note: typeof q.image_note === 'string' && q.image_note ? q.image_note : undefined,
          image_page: typeof q.image_page === 'number' && q.image_page >= 1 ? Math.round(q.image_page) : undefined,
          image_box: (() => {
            if (!Array.isArray(q.image_box) || q.image_box.length !== 4) return undefined;
            const nums = q.image_box.map((n) => Math.round(Number(n)));
            if (nums.some((n) => !Number.isFinite(n))) return undefined;
            const ymin = Math.max(0, Math.min(990, nums[0]));
            const xmin = Math.max(0, Math.min(990, nums[1]));
            const ymax = Math.max(ymin + 15, Math.min(1000, nums[2]));
            const xmax = Math.max(xmin + 15, Math.min(1000, nums[3]));
            const hSpan = ymax - ymin;
            const wSpan = xmax - xmin;
            if ((hSpan > 800 && wSpan > 800) || (hSpan * wSpan) / 1_000_000 > 0.65) return undefined;
            return [ymin, xmin, ymax, xmax];
          })(),
        }))
      : [];

    const normalizedQuestions = distribute100Points(questions);

    return Response.json({
      sourceMode: parsed.sourceMode === 'extracted' ? 'extracted' : 'generated',
      summaryNote: typeof parsed.summaryNote === 'string' ? parsed.summaryNote : '',
      settings: {
        title: parsed.settings?.title || `Kuis — ${String(fileName || 'Dokumen').replace(/\.docx$/i, '')}`,
        description: parsed.settings?.description || 'Kuis dari SMART DOC.',
        shuffle_questions: Boolean(parsed.settings?.shuffle_questions ?? false),
        limit_one_response: Boolean(parsed.settings?.limit_one_response ?? false),
        show_score: Boolean(parsed.settings?.show_score ?? true),
        default_points: Number(parsed.settings?.default_points) || 10,
      },
      questions: normalizedQuestions,
    });
  } catch (error: unknown) {
    console.error('Error in functions/api/generate-quiz:', error);
    const status = isTransientError(error) ? 503 : 500;
    const message = cleanErrorMessage(error, 'Gagal mengonversi dokumen menjadi kuis.');
    return Response.json(
      { error: message },
      { status }
    );
  }
}
