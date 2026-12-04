import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

interface Env {
  GEMINI_API_KEY?: string;
}

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

function cleanLatexResponse(raw: string): string {
  let text = raw.trim();
  text = text.replace(/^```(?:latex|tex|math)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  if (text.startsWith('$$') && text.endsWith('$$') && text.length > 4) {
    text = text.slice(2, -2).trim();
  } else if (text.startsWith('$') && text.endsWith('$') && text.length > 2 && !text.slice(1, -1).includes('$')) {
    text = text.slice(1, -1).trim();
  }
  return text;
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

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function onRequestGet() {
  return Response.json(
    { ok: true, message: 'Endpoint /api/analyze-math siap menerima permintaan POST.' },
    { headers: CORS_HEADERS }
  );
}

export async function onRequestPost(context: { request: Request; env: Env }) {
  try {
    const body = (await context.request.json()) as Record<string, unknown>;
    const { mode, latex, imageData, mimeType, context: docContext, task, pdfBase64, questionText, questionNumber } =
      body ?? {};

    if (typeof mode !== 'string') {
      return Response.json({ error: 'Parameter "mode" wajib diisi.' }, { status: 400, headers: CORS_HEADERS });
    }

    const apiKey = process.env.GEMINI_API_KEY || context.env.GEMINI_API_KEY || '';
    if (!apiKey) {
      return Response.json(
        { error: 'GEMINI_API_KEY belum dikonfigurasi di server.' },
        { status: 500, headers: CORS_HEADERS }
      );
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
        return Response.json({ error: 'Data gambar wajib disertakan.' }, { status: 400, headers: CORS_HEADERS });
      }
      const normalizedMime = typeof mimeType === 'string' ? mimeType.toLowerCase().trim() : 'image/png';
      if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
        return Response.json(
          { error: `Format gambar "${normalizedMime}" tidak didukung.` },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const base64Content = imageData.includes(',') ? imageData.split(',')[1] : imageData;
      const safeMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { data: base64Content, mimeType: safeMime } },
            { text: 'Transkripsikan rumus matematika pada gambar ini ke LaTeX yang valid tanpa penjelasan.' },
          ],
        },
        config: {
          maxOutputTokens: 2048,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const resultLatex = cleanLatexResponse(response.text || '');
      return Response.json(
        {
          latex: resultLatex,
          analysis: 'Transkripsi rumus selesai.',
        },
        { headers: CORS_HEADERS }
      );
    }

    if (mode === 'describe_diagram') {
      if (typeof imageData !== 'string' || !imageData) {
        return Response.json({ error: 'Data gambar wajib disertakan.' }, { status: 400, headers: CORS_HEADERS });
      }
      const normalizedMime = typeof mimeType === 'string' ? mimeType.toLowerCase().trim() : 'image/png';
      const base64Content = imageData.includes(',') ? imageData.split(',')[1] : imageData;
      const safeMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { data: base64Content, mimeType: safeMime } },
            { text: 'Analisis gambar diagram/grafik ini. Berikan deskripsi ringkas dalam Bahasa Indonesia.' },
          ],
        },
        config: {
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              description: { type: Type.STRING },
              equationsOrData: { type: Type.ARRAY, items: { type: Type.STRING } },
              suggestedLatex: { type: Type.STRING },
            },
            required: ['description'],
          },
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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

      return Response.json(
        {
          analysis: parsed.description || 'Tidak ada deskripsi yang dihasilkan.',
          equationsOrData: Array.isArray(parsed.equationsOrData) ? parsed.equationsOrData : [],
          suggestedLatex: parsed.suggestedLatex ? cleanLatexResponse(parsed.suggestedLatex) : '',
        },
        { headers: CORS_HEADERS }
      );
    }

    if (mode === 'analyze_latex') {
      if (typeof latex !== 'string' || !latex.trim()) {
        return Response.json({ error: 'Kode LaTeX tidak boleh kosong.' }, { status: 400, headers: CORS_HEADERS });
      }

      const promptText = `Periksa dan jelaskan rumus LaTeX: ${latex.slice(0, 3000)}`;
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptText,
        config: {
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              explanation: { type: Type.STRING },
              isValid: { type: Type.BOOLEAN },
              suggestedLatex: { type: Type.STRING },
            },
            required: ['explanation', 'isValid', 'suggestedLatex'],
          },
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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

      return Response.json(
        {
          analysis: parsed.explanation || 'Analisis selesai.',
          isValid: typeof parsed.isValid === 'boolean' ? parsed.isValid : true,
          suggestedLatex: parsed.suggestedLatex ? cleanLatexResponse(parsed.suggestedLatex) : latex,
        },
        { headers: CORS_HEADERS }
      );
    }

    if (mode === 'detect_question_figure') {
      if (typeof pdfBase64 !== 'string' || !pdfBase64.trim()) {
        return Response.json(
          { error: 'Data PDF wajib disertakan untuk mendeteksi gambar utama soal.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      if (typeof questionText !== 'string' || !questionText.trim()) {
        return Response.json(
          { error: 'Teks soal wajib diisi untuk mencocokkan gambar utama.' },
          { status: 400, headers: CORS_HEADERS }
        );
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { data: cleanPdf, mimeType: 'application/pdf' } },
            { text: promptText },
          ],
        },
        config: {
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              found: { type: Type.BOOLEAN },
              image_page: { type: Type.INTEGER },
              image_box: { type: Type.ARRAY, items: { type: Type.INTEGER } },
              image_note: { type: Type.STRING },
            },
            required: ['found', 'image_page', 'image_box', 'image_note'],
          },
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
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
        return Response.json(
          {
            found: false,
            image_page: 0,
            image_box: [],
            image_note:
              typeof parsed.image_note === 'string' && parsed.image_note.trim()
                ? parsed.image_note
                : 'Tidak ditemukan gambar utama khusus untuk soal ini.',
          },
          { headers: CORS_HEADERS }
        );
      }

      return Response.json(
        {
          found: true,
          image_page: validPage,
          image_box: validBox,
          image_note:
            typeof parsed.image_note === 'string' && parsed.image_note.trim()
              ? parsed.image_note
              : 'Gambar utama soal terdeteksi.',
        },
        { headers: CORS_HEADERS }
      );
    }

    return Response.json(
      { error: `Mode analisis "${mode}" tidak dikenali.` },
      { status: 400, headers: CORS_HEADERS }
    );
  } catch (error: unknown) {
    console.error('Error in functions/api/analyze-math:', error);
    return Response.json(
      { error: (error as Error)?.message || 'Gagal memproses permintaan Analisis AI.' },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
