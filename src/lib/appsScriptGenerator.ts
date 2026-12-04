import { DocumentBlock, ImageRun, InlineRun, ParsedDocument } from '../types/document';
import { GeneratedQuiz, QuizQuestion } from '../types/quiz';
import { latexToUnicode } from './latexToUnicode';

// Serialisasi ParsedDocument menjadi teks terstruktur (dengan rumus Unicode + penanda gambar) untuk dikirim ke Gemini API
export function serializeDocumentForQuiz(doc: ParsedDocument): {
  text: string;
  images: Array<{ id: string; fileName: string; alt: string; src: string | null; mimeType: string }>;
} {
  const formulaMap = new Map<string, string>();
  for (const f of doc.formulas) {
    formulaMap.set(f.id, latexToUnicode(f.latex));
  }

  const images: Array<{ id: string; fileName: string; alt: string; src: string | null; mimeType: string }> = [];

  const serializeRuns = (runs: InlineRun[]): string =>
    runs
      .map((r) => {
        if (r.type === 'lineBreak') return '\n';
        if (r.type === 'text') return r.text;
        if (r.type === 'math') return formulaMap.get(r.id) ?? latexToUnicode(r.latex);
        if (r.type === 'image') {
          images.push({
            id: r.id,
            fileName: r.fileName,
            alt: r.alt,
            src: r.src,
            mimeType: r.mimeType,
          });
          const dimLabel = r.widthPx && r.heightPx ? `${r.widthPx}x${r.heightPx}px` : 'ukuran-asli';
          return ` [[GAMBAR_FILE:${r.id} | ${dimLabel} | ${r.alt || r.fileName}]] `;
        }
        return '';
      })
      .join('');

  const serializeBlock = (block: DocumentBlock): string => {
    if (block.type === 'heading' || block.type === 'paragraph') {
      return serializeRuns(block.runs).trim();
    }
    if (block.type === 'listItem') {
      return `${block.marker} ${serializeRuns(block.runs).trim()}`;
    }
    if (block.type === 'mathBlock') {
      return formulaMap.get(block.formulaId) ?? latexToUnicode(block.latex);
    }
    if (block.type === 'table') {
      return block.rows
        .map((row) =>
          row
            .map((cell) =>
              cell.blocks
                .map((cb) => serializeBlock(cb))
                .filter(Boolean)
                .join(' ')
            )
            .join(' | ')
        )
        .join('\n');
    }
    return '';
  };

  const text = doc.blocks
    .map((b) => serializeBlock(b))
    .filter((line) => line.trim().length > 0)
    .join('\n');

  return { text, images };
}

export function collectImagesFromDocument(doc: ParsedDocument): Map<string, ImageRun> {
  const map = new Map<string, ImageRun>();

  const walkRuns = (runs: InlineRun[]) => {
    for (const r of runs) {
      if (r.type === 'image') {
        map.set(r.id, r);
      }
    }
  };

  const walkBlock = (block: DocumentBlock) => {
    if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'listItem') {
      walkRuns(block.runs);
    } else if (block.type === 'table') {
      for (const row of block.rows) {
        for (const cell of row) {
          for (const cb of cell.blocks) {
            walkBlock(cb);
          }
        }
      }
    }
  };

  for (const b of doc.blocks) {
    walkBlock(b);
  }
  return map;
}

const VISUAL_CUE_REGEX =
  /\b(gambar|diagram|grafik|kurva|bagan|sketsa|ilustrasi|rangkaian|bangun|kubus|balok|prisma|limas|tabung|kerucut|bola|segitiga|lingkaran|trapesium|jajar\s*genjang|belah\s*ketupat|layang|koordinat|vektor|peta|denah|foto|perhatikan\s+(?:berikut|di\s+atas|di\s+bawah|di\s+samping))\b/i;

export function hasVisualFigureCue(questionText: string): boolean {
  return VISUAL_CUE_REGEX.test(questionText || '');
}

function isLikelyLogoOrKop(img: ImageRun, indexInDoc: number): boolean {
  const label = `${img.fileName} ${img.alt}`.toLowerCase();
  if (/\b(logo|kop|header|footer|watermark|stempel|ttd|icon)\b/i.test(label)) {
    return true;
  }
  if (
    indexInDoc === 0 &&
    typeof img.widthPx === 'number' &&
    typeof img.heightPx === 'number' &&
    img.widthPx < 105 &&
    img.heightPx < 105
  ) {
    return true;
  }
  return false;
}

// Deteksi & tautkan otomatis gambar utama dokumen yang berada di dekat soal yang merujuk gambar/diagram
export function autoLinkDocumentImagesToQuestions(
  questions: QuizQuestion[],
  serializedText: string,
  docImages: Map<string, ImageRun>
): QuizQuestion[] {
  if (docImages.size === 0 || questions.length === 0) return questions;

  const markerRegex = /\[\[GAMBAR_FILE:(img-[a-zA-Z0-9_-]+)(?:\s*\|[^\]]*)?\]\]/g;
  const markers: Array<{ id: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = markerRegex.exec(serializedText)) !== null) {
    markers.push({ id: m[1], start: m.index, end: m.index + m[0].length });
  }

  const usedIds = new Set<string>();
  for (const q of questions) {
    if (q.image_ref && docImages.has(q.image_ref)) {
      usedIds.add(q.image_ref);
    }
  }

  const normalizedDoc = serializedText.toLowerCase();

  return questions.map((q) => {
    if (q.image_ref && docImages.has(q.image_ref)) return q;
    const needsFigure = hasVisualFigureCue(q.question_text) || Boolean(q.image_note);
    if (!needsFigure) return q;

    const cleanWords = q.question_text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter((w) => w.length >= 3)
      .slice(0, 5);

    let qPos = -1;
    if (cleanWords.length >= 2) {
      const anchor = cleanWords.slice(0, 3).join(' ');
      const idx = normalizedDoc.indexOf(anchor);
      if (idx >= 0) qPos = idx;
      if (qPos < 0) {
        const firstWordIdx = normalizedDoc.indexOf(`${q.number}. ${cleanWords[0]}`);
        if (firstWordIdx >= 0) qPos = firstWordIdx;
      }
    }

    if (qPos >= 0) {
      let bestId: string | null = null;
      let bestDist = Infinity;
      markers.forEach((mk, mkIdx) => {
        if (usedIds.has(mk.id)) return;
        const img = docImages.get(mk.id);
        if (!img || !img.src || isLikelyLogoOrKop(img, mkIdx)) return;

        const dist =
          mk.end <= qPos
            ? qPos - mk.end
            : mk.start >= qPos
              ? mk.start - qPos
              : 0;
        if (dist <= 380 && dist < bestDist) {
          bestDist = dist;
          bestId = mk.id;
        }
      });

      if (bestId) {
        usedIds.add(bestId);
        return {
          ...q,
          image_ref: bestId,
          image_note: q.image_note || docImages.get(bestId)?.alt || `Gambar utama Soal #${q.number}`,
        };
      }
    }

    return q;
  });
}

function gsString(str: string): string {
  return JSON.stringify(str ?? '');
}

function normalizeChoiceMatch(choice: string, correct: string): boolean {
  const cClean = choice.trim().toLowerCase();
  const ansClean = correct.trim().toLowerCase();
  if (!ansClean) return false;
  if (cClean === ansClean) return true;
  // Cocokkan huruf opsi A/B/C/D/E jika kunci jawaban hanya berupa huruf opsi
  const letterMatch = ansClean.match(/^([a-e])(?:\.|\)|$)/i);
  const optLetterMatch = cClean.match(/^([a-e])(?:\.|\)|:|\s)/i);
  if (letterMatch && optLetterMatch && letterMatch[1].toLowerCase() === optLetterMatch[1].toLowerCase()) {
    return true;
  }
  return false;
}

export function generateAppsScriptCode(
  quiz: GeneratedQuiz,
  docImages: Map<string, ImageRun>,
  options: { includeImages: boolean } = { includeImages: true }
): string {
  const { settings, questions } = quiz;
  const lines: string[] = [];

  lines.push('/**');
  lines.push(' * Kode Google Apps Script Siap Pakai — Dibuat dari Word Math Reader');
  lines.push(' * Cara pakai:');
  lines.push(' * 1. Buka https://script.google.com dan buat "Proyek baru".');
  lines.push(' * 2. Hapus kode bawaan, lalu tempel seluruh kode ini.');
  lines.push(' * 3. Simpan (Ctrl+S), pilih fungsi "buatKuisGoogleForm", lalu klik "Jalankan" (Run).');
  lines.push(' * 4. Cek Log Eksekusi untuk mendapatkan link Edit & link Responden Google Form.');
  lines.push(' */');
  lines.push('');
  lines.push('function buatKuisGoogleForm() {');
  lines.push(`  var form = FormApp.create(${gsString(settings.title || 'Kuis Dari Word Math Reader')});`);
  lines.push('  form.setIsQuiz(true);');
  lines.push(`  form.setDescription(${gsString(settings.description || 'Kuis otomatis hasil konversi dokumen Word (.docx).')});`);
  lines.push(`  form.setShuffleQuestions(${settings.shuffle_questions ? 'true' : 'false'});`);
  lines.push(`  form.setLimitOneResponsePerUser(${settings.limit_one_response ? 'true' : 'false'});`);
  lines.push(`  form.setShowLinkToRespondAgain(${settings.limit_one_response ? 'false' : 'true'});`);
  lines.push('');
  lines.push('  // Identitas peserta ujian');
  lines.push('  form.addTextItem().setTitle("Nama Lengkap").setRequired(true);');
  lines.push('  form.addTextItem().setTitle("Kelas / Nomor Induk").setRequired(true);');
  lines.push('  form.addPageBreakItem().setTitle("Bagian Soal");');
  lines.push('');

  questions.forEach((q: QuizQuestion, idx: number) => {
    const qTitle = `${q.number || idx + 1}. ${q.question_text}`;
    const points = Number.isFinite(q.points) ? Math.max(0, Math.round(q.points)) : settings.default_points;

    lines.push(`  // --- Soal #${q.number || idx + 1} (${q.type}) ---`);

    // Sisipkan gambar jika tersedia dan valid untuk Blob Apps Script
    if (options.includeImages && q.image_ref) {
      const img = docImages.get(q.image_ref);
      if (
        img &&
        img.src &&
        ['image/png', 'image/jpeg', 'image/jpg', 'image/gif'].includes(img.mimeType.toLowerCase())
      ) {
        const base64Part = img.src.includes(',') ? img.src.split(',')[1] : img.src;
        if (base64Part.length <= 750000) {
          const safeMime = img.mimeType === 'image/jpg' ? 'image/jpeg' : img.mimeType;
          lines.push(`  (function() {`);
          lines.push(`    var imgBytes = Utilities.base64Decode(${gsString(base64Part)});`);
          lines.push(`    var imgBlob = Utilities.newBlob(imgBytes, ${gsString(safeMime)}, ${gsString(img.fileName || `gambar_soal_${q.number}.png`)});`);
          lines.push(`    form.addImageItem().setTitle(${gsString(`Gambar pendukung Soal #${q.number || idx + 1}`)}).setImage(imgBlob);`);
          lines.push(`  })();`);
        } else {
          lines.push(`  // Catatan: Gambar "${img.fileName}" berukuran besar; unggah manual ke Google Form jika perlu.`);
        }
      }
    }

    if (q.type === 'multiple_choice' || q.type === 'true_false') {
      const opts =
        q.type === 'true_false'
          ? q.options.length >= 2
            ? q.options
            : ['Benar', 'Salah']
          : q.options.length > 0
            ? q.options
            : ['A. Opsi 1', 'B. Opsi 2', 'C. Opsi 3', 'D. Opsi 4'];

      lines.push(`  var item${idx} = form.addMultipleChoiceItem();`);
      lines.push(`  item${idx}.setTitle(${gsString(qTitle)}).setRequired(true);`);
      if (points > 0) {
        lines.push(`  item${idx}.setPoints(${points});`);
      }
      lines.push(`  item${idx}.setChoices([`);
      opts.forEach((opt, oIdx) => {
        const isCorrect = normalizeChoiceMatch(opt, q.correct_answer);
        const comma = oIdx < opts.length - 1 ? ',' : '';
        lines.push(`    item${idx}.createChoice(${gsString(opt)}, ${isCorrect ? 'true' : 'false'})${comma}`);
      });
      lines.push(`  ]);`);
    } else if (q.type === 'matching') {
      const rows = q.matching_rows.length > 0 ? q.matching_rows : ['1. Pernyataan 1', '2. Pernyataan 2'];
      const cols = q.matching_columns.length > 0 ? q.matching_columns : ['A. Pasangan A', 'B. Pasangan B'];
      lines.push(`  var item${idx} = form.addGridItem();`);
      lines.push(`  item${idx}.setTitle(${gsString(qTitle)}).setRequired(true);`);
      lines.push(`  item${idx}.setRows(${JSON.stringify(rows)});`);
      lines.push(`  item${idx}.setColumns(${JSON.stringify(cols)});`);
      if (q.correct_answer) {
        lines.push(`  item${idx}.setHelpText(${gsString(`Catatan kunci pasangan: ${q.correct_answer} (Bobot: ${points} poin)`)});`);
      } else if (points > 0) {
        lines.push(`  item${idx}.setHelpText(${gsString(`Bobot soal menjodohkan: ${points} poin`)});`);
      }
    } else if (q.type === 'short_answer') {
      lines.push(`  var item${idx} = form.addTextItem();`);
      lines.push(`  item${idx}.setTitle(${gsString(qTitle)}).setRequired(true);`);
      if (points > 0) {
        lines.push(`  item${idx}.setPoints(${points});`);
      }
      if (q.correct_answer) {
        lines.push(`  item${idx}.setHelpText(${gsString(`Kunci jawaban referensi: ${q.correct_answer}`)});`);
      }
    } else {
      // essay
      lines.push(`  var item${idx} = form.addParagraphTextItem();`);
      lines.push(`  item${idx}.setTitle(${gsString(qTitle)}).setRequired(true);`);
      if (points > 0) {
        lines.push(`  item${idx}.setPoints(${points});`);
      }
      if (q.correct_answer) {
        lines.push(`  item${idx}.setHelpText(${gsString(`Rubrik / kunci uraian: ${q.correct_answer}`)});`);
      }
    }

    lines.push('');
  });

  lines.push('  Logger.log("Kuis berhasil dibuat!");');
  lines.push('  Logger.log("Link Edit Form: " + form.getEditUrl());');
  lines.push('  Logger.log("Link Responden (Siswa): " + form.getPublishedUrl());');
  lines.push('}');

  return lines.join('\n');
}
