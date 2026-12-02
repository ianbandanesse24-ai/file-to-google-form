import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

interface Env {
  GEMINI_API_KEY?: string;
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
Jika ada [[GAMBAR_FILE:img-...]] relevan dengan soal, isi image_ref dan hapus tag dari teks soal.
Jika membaca PDF dan soal memiliki diagram/ilustrasi, JANGAN pakai screenshot satu halaman penuh; berikan image_page (mulai 1) dan image_box [ymin, xmin, ymax, xmax] (0-1000) yang melingkupi HANYA gambar utamanya saja.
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

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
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
      },
    });

    const parsed = JSON.parse((response.text || '{}').trim());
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
          image_ref: typeof q.image_ref === 'string' && q.image_ref ? q.image_ref : undefined,
          image_note: typeof q.image_note === 'string' && q.image_note ? q.image_note : undefined,
          image_page: typeof q.image_page === 'number' ? q.image_page : undefined,
          image_box:
            Array.isArray(q.image_box) && q.image_box.length === 4
              ? q.image_box.map((n) => Number(n))
              : undefined,
        }))
      : [];

    return Response.json({
      sourceMode: parsed.sourceMode === 'extracted' ? 'extracted' : 'generated',
      summaryNote: typeof parsed.summaryNote === 'string' ? parsed.summaryNote : '',
      settings: {
        title: parsed.settings?.title || `Kuis — ${String(fileName || 'Dokumen').replace(/\.docx$/i, '')}`,
        description: parsed.settings?.description || 'Kuis dari Word Math Reader.',
        shuffle_questions: Boolean(parsed.settings?.shuffle_questions ?? false),
        limit_one_response: Boolean(parsed.settings?.limit_one_response ?? false),
        show_score: Boolean(parsed.settings?.show_score ?? true),
        default_points: Number(parsed.settings?.default_points) || 10,
      },
      questions,
    });
  } catch (error: unknown) {
    return Response.json(
      { error: (error as Error)?.message || 'Gagal memproses kuis.' },
      { status: 500 }
    );
  }
}
