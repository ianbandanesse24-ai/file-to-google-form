interface CfContext {
  request: Request;
  env: {
    GEMINI_API_KEY?: string;
    [key: string]: string | undefined;
  };
}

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
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, '$1');
  s = s.replace(/\$([^$]+?)\$/g, '$1');
  s = s.replace(/\\\[|\\\]|\\\(|\\\)/g, '');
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
  s = s.replace(/\\sqrt\[3\]\{([^{}]+)\}/g, '∛($1)');
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, (_m, inner) =>
    inner.length === 1 ? `√${inner}` : `√(${inner})`
  );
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
  s = s.replace(/\^\{([^{}]+)\}/g, (_m, g1) => toSuperscript(g1));
  s = s.replace(/\^([0-9n])/g, (_m, g1) => toSuperscript(g1));
  s = s.replace(/_\{([^{}]+)\}/g, (_m, g1) => toSubscript(g1));
  s = s.replace(/_([0-9a-z])/g, (_m, g1) => toSubscript(g1));
  return s.trim();
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  });
}

export async function onRequestPost(context: CfContext): Promise<Response> {
  try {
    const apiKey = context.env?.GEMINI_API_KEY || '';
    if (!apiKey) {
      return jsonResponse(
        {
          error:
            'GEMINI_API_KEY belum dikonfigurasi di Environment Variables Cloudflare Pages.',
          code: 'MISSING_API_KEY',
        },
        501
      );
    }

    const body = (await context.request.json()) as {
      rawText?: string;
      fileData?: string;
      mimeType?: string;
      fileName?: string;
    };

    const { rawText, fileData, mimeType, fileName } = body;
    if (!rawText && !fileData) {
      return jsonResponse({ error: 'rawText or fileData is required.' }, 400);
    }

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

KEMBALIKAN HANYA OBJEK JSON DENGAN FORMAT:
{
  "title": "Judul Kuis",
  "description": "Petunjuk pengerjaan",
  "shuffle_questions": false,
  "limit_one_response": true,
  "show_score": true,
  "default_points": 2,
  "questions": [
    {
      "number": 1,
      "type": "multiple_choice",
      "question_text": "Pertanyaan...",
      "options": ["A. ...", "B. ...", "C. ...", "D. ..."],
      "matching_rows": ["1. ...", "2. ..."],
      "matching_columns": ["A. ...", "B. ..."],
      "correct_answer": "A",
      "points": 2,
      "image_note": ""
    }
  ],
  "ambiguous_questions": []
}
`;

    const parts: any[] = [];
    if (fileData && mimeType) {
      const base64Content = fileData.includes(',') ? fileData.split(',')[1] : fileData;
      const lowerName = (fileName || '').toLowerCase();
      if (mimeType.includes('pdf') || lowerName.endsWith('.pdf')) {
        parts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data: base64Content,
          },
        });
        parts.push({ text: prompt });
      } else {
        const binary = atob(base64Content);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        parts.push({ text: `${prompt}\nDOKUMEN PAKET SOAL:\n---\n${decoded}\n---` });
      }
    } else {
      parts.push({ text: `${prompt}\nTEKS PAKET SOAL:\n---\n${rawText}\n---` });
    }

    const attempts = [
      { model: 'gemini-4-hydrogen', thinkingLevel: 'LOW' },
      { model: 'gemini-3.1-flash-lite', thinkingLevel: 'MINIMAL' },
    ];

    let lastStatus = 500;
    let lastErrMsg = 'Gagal memanggil Gemini API.';

    for (let i = 0; i < attempts.length; i++) {
      const { model, thinkingLevel } = attempts[i];
      const apiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
            'User-Agent': 'aistudio-build',
          },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              thinkingConfig: { thinkingLevel },
            },
          }),
        }
      );

      if (apiRes.ok) {
        const resultJson = (await apiRes.json()) as any;
        const textResult = resultJson?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!textResult) {
          return jsonResponse({ error: 'Respons kosong dari Gemini AI.' }, 500);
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

        const parsedData = JSON.parse(String(textResult).trim());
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
        return jsonResponse({
          ...parsedData,
          title: sanitizeLatexToUnicode(parsedData.title || ''),
          description: sanitizeLatexToUnicode(parsedData.description || ''),
        });
      }

      lastStatus = apiRes.status;
      lastErrMsg = await apiRes.text();
      if (lastStatus !== 503 && lastStatus !== 429) {
        break;
      }
    }

    return jsonResponse(
      {
        error:
          lastStatus === 503
            ? 'Server AI sedang mengalami lonjakan permintaan sementara (503). Silakan coba lagi.'
            : lastErrMsg,
      },
      lastStatus
    );
  } catch (err: any) {
    return jsonResponse(
      { error: err?.message || 'Terjadi kesalahan pada Cloudflare Pages Function.' },
      500
    );
  }
}
