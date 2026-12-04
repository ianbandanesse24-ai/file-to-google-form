import { QuizQuestion, QuizQuestionType } from '../types/quiz';

/**
 * Menghitung estimasi tingkat kesulitan soal berdasarkan tipe soal,
 * kompleksitas rumus/simbol matematika, interpretasi gambar, dan panjang pertanyaan.
 */
export function calculateQuestionDifficultyScore(q: {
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
    score = 28; // Esai/uraian membutuhkan penalaran analitis mendalam
  } else if (t === 'matching' || t.includes('jodoh')) {
    const rowCount = Array.isArray(q.matching_rows) ? q.matching_rows.length : 3;
    score = 20 + Math.min(8, rowCount * 1.5); // Menjodohkan memiliki banyak pasangan relasi
  } else if (t === 'short_answer' || t.includes('isian') || t.includes('singkat')) {
    score = 16; // Isian singkat tanpa opsi bantuan jawaban
  } else if (t === 'multiple_choice' || t.includes('pilihan') || t.includes('ganda')) {
    score = 11; // Pilihan ganda standar
  } else if (t === 'true_false' || t.includes('benar')) {
    score = 8; // Benar/salah (peluang tebakan 50%)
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

  // 3. Soal dengan interpretasi diagram/gambar membutuhkan penalaran spasial lebih tinggi
  if (q.image_ref || /\b(gambar|diagram|grafik|kurva|sketsa|tabel)\b/i.test(text)) {
    score += 4;
  }

  // 4. Soal dengan teks stimulus panjang
  if (text.length > 160) {
    score += 3;
  }

  // 5. Jika ada bobot poin awal dari dokumen / AI, kombinasikan secara harmonis
  if (typeof q.points === 'number' && Number.isFinite(q.points) && q.points > 0) {
    score = (score + q.points * 1.25) / 2;
  }

  return Math.max(1, score);
}

/**
 * Mendistribusikan poin seluruh soal sehingga:
 * 1. Total seluruh poin soal PASTI persis 100.
 * 2. Seluruh poin berupa BILANGAN BULAT (tanpa desimal/pecahan).
 * 3. Soal yang tingkat kesulitannya lebih tinggi mendapat poin lebih besar.
 */
export function distribute100Points<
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

  // Kasus khusus 1 soal
  if (n === 1) {
    return [{ ...questions[0], points: 100 }];
  }

  // Jika jumlah soal >= 100 (sangat langka), setiap soal minimal 1 poin
  if (n >= 100) {
    return questions.map((q, idx) => ({
      ...q,
      points: idx < 100 ? 1 : 0,
    }));
  }

  // Setiap soal mendapat minimal 1 poin integer
  const minPointsPerQuestion = 1;
  const poolToDistribute = 100 - n * minPointsPerQuestion;

  const weights = questions.map((q) => calculateQuestionDifficultyScore(q));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  // Gunakan metode Largest Remainder (Hare-Niemeyer) untuk menjamin bilangan bulat & total tepat 100
  const rawShares = weights.map((w) => (w / totalWeight) * poolToDistribute);
  const baseAllocations = rawShares.map((s) => Math.floor(s));
  const remainders = rawShares.map((s, idx) => ({
    index: idx,
    remainder: s - baseAllocations[idx],
    weight: weights[idx],
  }));

  const currentSum = baseAllocations.reduce((acc, b) => acc + b, 0);
  const deficit = poolToDistribute - currentSum;

  // Urutkan sisa pecahan terbesar terlebih dahulu; jika sama, utamakan bobot kesulitan lebih tinggi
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

  // Verifikasi dan kunci total 100 tepat
  const totalCheck = finalPoints.reduce((acc, p) => acc + p, 0);
  if (totalCheck !== 100) {
    const diff = 100 - totalCheck;
    // Tambahkan atau kurangi pada soal dengan poin tertinggi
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
