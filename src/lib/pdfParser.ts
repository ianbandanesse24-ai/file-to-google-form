import { GlobalWorkerOptions, ImageKind, OPS, Util, getDocument } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist/types/src/display/api';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  DocumentBlock,
  ExtractedFormula,
  ImageRun,
  InlineRun,
  ParsedDocument,
  TableCell,
} from '../types/document';
import { ParseProgress } from './docxParser';
import { countSpecialSymbols } from './symbolMap';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfTextItem {
  str: string;
  hasEOL?: boolean;
  transform: number[];
  width?: number;
  height?: number;
}

interface PdfLine {
  y: number;
  minX: number;
  fontSize: number;
  text: string;
  cells: string[]; // terisi bila baris memiliki kolom tabel yang jelas
}

interface ExtractedPdfImage {
  y: number;
  imageRun: ImageRun;
}

function cleanPdfText(raw: string): string {
  return raw
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\u00AD/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function groupPdfItemsIntoLines(items: PdfTextItem[]): PdfLine[] {
  interface RawRow {
    y: number;
    parts: Array<{ x: number; w: number; fontSize: number; text: string }>;
  }
  const rows: RawRow[] = [];

  for (const item of items) {
    if (!item.str || !item.str.trim()) continue;
    const x = item.transform?.[4] ?? 0;
    const y = item.transform?.[5] ?? 0;
    const fontSize = Math.abs(item.transform?.[3] ?? item.height ?? 11) || 11;
    const w = item.width ?? item.str.length * (fontSize * 0.5);

    const existing = rows.find((r) => Math.abs(r.y - y) <= Math.max(3.2, fontSize * 0.32));
    if (existing) {
      existing.parts.push({ x, w, fontSize, text: item.str });
    } else {
      rows.push({ y, parts: [{ x, w, fontSize, text: item.str }] });
    }
  }

  // Urutkan dari atas ke bawah (Y terbesar -> terkecil)
  rows.sort((a, b) => b.y - a.y);

  return rows
    .map((row) => {
      row.parts.sort((a, b) => a.x - b.x);
      const minX = row.parts[0]?.x ?? 0;
      const avgFontSize =
        row.parts.reduce((acc, p) => acc + p.fontSize, 0) / Math.max(1, row.parts.length);

      // Gabungkan kata/fragmen sambil mendeteksi pemisahan kolom tabel (gap horizontal lebar)
      const cells: string[] = [];
      let currentCell = '';
      let joinedText = '';
      let prevEnd = row.parts[0]?.x ?? 0;

      for (let i = 0; i < row.parts.length; i++) {
        const part = row.parts[i];
        const gap = i === 0 ? 0 : part.x - prevEnd;
        if (i > 0 && gap > Math.max(26, avgFontSize * 2.4)) {
          if (currentCell.trim()) cells.push(cleanPdfText(currentCell));
          currentCell = part.text;
          joinedText += `   ${part.text}`;
        } else {
          const spacer = i > 0 && gap > Math.max(1.8, avgFontSize * 0.14) ? ' ' : '';
          currentCell += spacer + part.text;
          joinedText += spacer + part.text;
        }
        prevEnd = Math.max(prevEnd, part.x + part.w);
      }
      if (currentCell.trim()) cells.push(cleanPdfText(currentCell));

      return {
        y: row.y,
        minX,
        fontSize: avgFontSize,
        text: cleanPdfText(joinedText),
        cells: cells.length >= 2 ? cells : [],
      };
    })
    .filter((l) => l.text.length > 0);
}

function isNewStructuralLine(text: string): boolean {
  return /^(?:\d{1,3}[.)]\s+|[A-Ea-e][.)]\s+|[•◦▪\-–—*]\s+|Soal\s+\d+|Nomor\s+\d+|Bagian\s+[IVX0-9]+|BAB\s+[IVX0-9]+|Petunjuk\b|Kunci\b|Jawaban\b)/i.test(
    text
  );
}

function pdfImageDataToDataUrl(imgData: {
  bitmap?: ImageBitmap;
  data?: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  kind?: number;
}): string | null {
  const { width, height } = imgData;
  if (!width || !height || width < 28 || height < 28 || width > 4500 || height > 4500) {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (imgData.bitmap) {
    ctx.drawImage(imgData.bitmap, 0, 0);
  } else if (imgData.data) {
    const src = imgData.data;
    const out = ctx.createImageData(width, height);
    const dst = out.data;

    if (imgData.kind === ImageKind.RGBA_32BPP || src.length === width * height * 4) {
      dst.set(src.subarray(0, width * height * 4));
    } else if (imgData.kind === ImageKind.RGB_24BPP || src.length === width * height * 3) {
      for (let i = 0, j = 0; i < width * height; i++, j += 3) {
        dst[i * 4] = src[j];
        dst[i * 4 + 1] = src[j + 1];
        dst[i * 4 + 2] = src[j + 2];
        dst[i * 4 + 3] = 255;
      }
    } else if (imgData.kind === ImageKind.GRAYSCALE_1BPP) {
      const rowBytes = Math.ceil(width / 8);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const byte = src[y * rowBytes + (x >> 3)] ?? 0;
          const bit = (byte >> (7 - (x % 8))) & 1;
          const val = bit ? 255 : 0;
          const idx = (y * width + x) * 4;
          dst[idx] = val;
          dst[idx + 1] = val;
          dst[idx + 2] = val;
          dst[idx + 3] = 255;
        }
      }
    } else {
      return null;
    }
    ctx.putImageData(out, 0, 0);
  } else {
    return null;
  }

  // Abaikan gambar polos/kosong (satu warna) seperti kotak latar atau spacer putih
  const sample = ctx.getImageData(0, 0, width, height).data;
  const step = Math.max(1, Math.floor((width * height) / 400));
  let firstR = sample[0];
  let firstG = sample[1];
  let firstB = sample[2];
  let hasVariation = false;
  for (let p = 0; p < width * height; p += step) {
    const idx = p * 4;
    if (
      Math.abs(sample[idx] - firstR) > 12 ||
      Math.abs(sample[idx + 1] - firstG) > 12 ||
      Math.abs(sample[idx + 2] - firstB) > 12
    ) {
      hasVariation = true;
      break;
    }
  }
  if (!hasVariation) return null;

  return canvas.toDataURL('image/png');
}

// Ekstrak HANYA gambar XObject tertanam asli dari halaman PDF (bukan screenshot seluruh halaman)
async function extractEmbeddedImagesOnPage(
  page: PDFPageProxy,
  pageNum: number,
  pageWidth: number,
  pageHeight: number,
  startImageCounter: number
): Promise<ExtractedPdfImage[]> {
  const opList = await page.getOperatorList();
  // Render diam-diam di kanvas kecil hanya agar semua page.objs terdekode oleh pdf.js
  const hiddenCanvas = document.createElement('canvas');
  hiddenCanvas.width = 10;
  hiddenCanvas.height = 10;
  const hiddenCtx = hiddenCanvas.getContext('2d');
  if (hiddenCtx) {
    try {
      const tinyViewport = page.getViewport({ scale: 0.1 });
      hiddenCanvas.width = Math.max(1, Math.round(tinyViewport.width));
      hiddenCanvas.height = Math.max(1, Math.round(tinyViewport.height));
      await page.render({ canvas: hiddenCanvas, canvasContext: hiddenCtx, viewport: tinyViewport }).promise;
    } catch {
      // Lanjutkan mencoba ambil objek gambar yang sudah termuat
    }
  }

  const results: ExtractedPdfImage[] = [];
  const seenObjIds = new Set<string>();
  let ctm: number[] = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  let counter = startImageCounter;

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];

    if (fn === OPS.save) {
      stack.push([...ctm]);
    } else if (fn === OPS.restore) {
      ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      ctm = Util.transform(ctm, args as number[]);
    } else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const dispW = Math.hypot(ctm[0], ctm[1]);
      const dispH = Math.hypot(ctm[2], ctm[3]);

      // Lewati gambar latar/scan seukuran satu halaman penuh atau garis tipis/dekorasi kecil
      if (dispW < 24 || dispH < 24) continue;
      if (dispW >= pageWidth * 0.88 && dispH >= pageHeight * 0.88) continue;

      let imgData: {
        bitmap?: ImageBitmap;
        data?: Uint8Array | Uint8ClampedArray;
        width: number;
        height: number;
        kind?: number;
      } | null = null;

      if (fn === OPS.paintInlineImageXObject) {
        imgData = args?.[0] || null;
      } else {
        const objId = String(args?.[0] || '');
        if (!objId || seenObjIds.has(objId)) continue;
        seenObjIds.add(objId);
        try {
          if (page.objs.has(objId)) {
            imgData = page.objs.get(objId);
          }
        } catch {
          imgData = null;
        }
      }

      if (!imgData) continue;
      const dataUrl = pdfImageDataToDataUrl(imgData);
      if (!dataUrl) continue;

      counter++;
      const topY = ctm[5] + dispH;
      results.push({
        y: topY,
        imageRun: {
          type: 'image',
          id: `img-${counter}`,
          src: dataUrl,
          mimeType: 'image/png',
          fileName: `Gambar_Hal${pageNum}_${results.length + 1}.png`,
          widthPx: Math.min(620, Math.max(48, Math.round((dispW * 96) / 72))),
          heightPx: Math.max(36, Math.round((dispH * 96) / 72)),
          alt: `Gambar halaman ${pageNum} (${imgData.width}×${imgData.height})`,
          isLegacyVector: false,
        },
      });
    }
  }

  // Urutkan gambar dari atas ke bawah halaman
  results.sort((a, b) => b.y - a.y);
  return results;
}

// Potong HANYA area diagram/gambar [ymin, xmin, ymax, xmax] (0..1000) dari halaman PDF tertentu
export async function cropPdfRegionToPng(
  pdfBase64: string,
  pageNumber: number,
  box: [number, number, number, number]
): Promise<{ dataUrl: string; widthPx: number; heightPx: number } | null> {
  try {
    const cleanB64 = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64;
    const binStr = atob(cleanB64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }

    const pdf = await getDocument({ data: bytes }).promise;
    if (pageNumber < 1 || pageNumber > pdf.numPages) return null;

    const [yminRaw, xminRaw, ymaxRaw, xmaxRaw] = box;
    const ymin = Math.max(0, Math.min(990, yminRaw));
    const xmin = Math.max(0, Math.min(990, xminRaw));
    const ymax = Math.max(ymin + 15, Math.min(1000, ymaxRaw));
    const xmax = Math.max(xmin + 15, Math.min(1000, xmaxRaw));

    // Tolak bounding box jika hampir satu halaman penuh (bukan gambar spesifik)
    if (ymax - ymin > 860 && xmax - xmin > 860) {
      return null;
    }

    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 2.0 });

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = Math.round(viewport.width);
    fullCanvas.height = Math.round(viewport.height);
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) return null;

    await page.render({ canvas: fullCanvas, canvasContext: fullCtx, viewport }).promise;

    const pad = 6;
    const sx = Math.max(0, Math.floor((xmin / 1000) * fullCanvas.width) - pad);
    const sy = Math.max(0, Math.floor((ymin / 1000) * fullCanvas.height) - pad);
    const sw = Math.min(
      fullCanvas.width - sx,
      Math.ceil(((xmax - xmin) / 1000) * fullCanvas.width) + pad * 2
    );
    const sh = Math.min(
      fullCanvas.height - sy,
      Math.ceil(((ymax - ymin) / 1000) * fullCanvas.height) + pad * 2
    );

    if (sw < 20 || sh < 20) return null;

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const cropCtx = cropCanvas.getContext('2d');
    if (!cropCtx) return null;

    cropCtx.fillStyle = '#FFFFFF';
    cropCtx.fillRect(0, 0, sw, sh);
    cropCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

    return {
      dataUrl: cropCanvas.toDataURL('image/png'),
      widthPx: Math.round(sw / 2),
      heightPx: Math.round(sh / 2),
    };
  } catch {
    return null;
  }
}

export async function parsePdfBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (p: ParseProgress) => void
): Promise<ParsedDocument> {
  const bytes = new Uint8Array(buffer);
  const header = new TextDecoder('ascii').decode(bytes.subarray(0, 8));
  if (!header.includes('%PDF-')) {
    throw new Error(`File "${fileName}" bukan file PDF yang valid.`);
  }

  onProgress?.({ percent: 10, stage: 'Membuka dokumen PDF...' });

  const pdf = await getDocument({ data: bytes.slice() }).promise;
  const numPages = pdf.numPages;

  const blocks: DocumentBlock[] = [];
  const formulas: ExtractedFormula[] = [];
  let blockCounter = 0;
  let imageCounter = 0;
  let formulaCounter = 0;
  let symbolCount = 0;
  let tableCount = 0;

  blockCounter++;
  blocks.push({
    type: 'heading',
    id: `block-${blockCounter}`,
    level: 1,
    align: 'left',
    runs: [{ type: 'text', text: fileName.replace(/\.pdf$/i, ''), bold: true }],
  });

  // Hitung font dasar dokumen dari halaman pertama
  const firstPage = await pdf.getPage(1);
  const firstText = await firstPage.getTextContent();
  const firstLines = groupPdfItemsIntoLines(firstText.items as PdfTextItem[]);
  const fontSizes = firstLines.map((l) => l.fontSize).sort((a, b) => a - b);
  const bodyFontSize = fontSizes.length > 0 ? fontSizes[Math.floor(fontSizes.length / 2)] : 11;

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    const pct = 15 + Math.round((pageNum / numPages) * 80);
    onProgress?.({
      percent: Math.min(95, pct),
      stage: `Menata teks & mengekstrak gambar halaman ${pageNum} dari ${numPages}...`,
    });

    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });

    if (numPages > 1) {
      blockCounter++;
      blocks.push({
        type: 'heading',
        id: `block-${blockCounter}`,
        level: 3,
        align: 'left',
        runs: [{ type: 'text', text: `Halaman ${pageNum}`, bold: true }],
      });
    }

    const [textContent, pageImages] = await Promise.all([
      page.getTextContent(),
      extractEmbeddedImagesOnPage(page, pageNum, viewport.width, viewport.height, imageCounter),
    ]);
    imageCounter += pageImages.length;

    const lines = groupPdfItemsIntoLines(textContent.items as PdfTextItem[]);
    let imgCursor = 0;
    let pendingParagraphLines: string[] = [];
    let lastLineY: number | null = null;
    let lastLineSize = bodyFontSize;

    const pushFormattedRuns = (text: string): InlineRun[] => {
      symbolCount += countSpecialSymbols(text);
      const latexMatches = [...text.matchAll(/\$([^$]+)\$/g)];
      if (latexMatches.length === 0) {
        return [{ type: 'text', text }];
      }
      const runs: InlineRun[] = [];
      let lastIdx = 0;
      for (const m of latexMatches) {
        const start = m.index ?? 0;
        if (start > lastIdx) {
          runs.push({ type: 'text', text: text.slice(lastIdx, start) });
        }
        formulaCounter++;
        const fId = `formula-${formulaCounter}`;
        const latex = m[1].trim();
        runs.push({ type: 'math', id: fId, latex, originalOmml: '', displayMode: false });
        formulas.push({
          id: fId,
          index: formulaCounter,
          latex,
          originalLatex: latex,
          originalOmml: '',
          displayMode: false,
          contextText: text.slice(0, 180),
          sourceLocation: `PDF Halaman ${pageNum}`,
          isEdited: false,
        });
        lastIdx = start + m[0].length;
      }
      if (lastIdx < text.length) {
        runs.push({ type: 'text', text: text.slice(lastIdx) });
      }
      return runs;
    };

    const flushParagraph = () => {
      if (pendingParagraphLines.length === 0) return;
      const joined = pendingParagraphLines.join(' ').replace(/\s+/g, ' ').trim();
      pendingParagraphLines = [];
      if (!joined) return;

      // Cek apakah diawali nomor daftar atau poin
      const orderedMatch = joined.match(/^(\d{1,3}[.)]|[A-Ea-e][.)])\s+(.*)$/);
      const bulletMatch = joined.match(/^([•◦▪\-–—*])\s+(.*)$/);

      blockCounter++;
      if (orderedMatch) {
        blocks.push({
          type: 'listItem',
          id: `block-${blockCounter}`,
          ordered: true,
          level: /^[A-Ea-e][.)]/.test(orderedMatch[1]) ? 1 : 0,
          marker: orderedMatch[1],
          runs: pushFormattedRuns(orderedMatch[2]),
        });
      } else if (bulletMatch) {
        blocks.push({
          type: 'listItem',
          id: `block-${blockCounter}`,
          ordered: false,
          level: 0,
          marker: '•',
          runs: pushFormattedRuns(bulletMatch[2]),
        });
      } else {
        blocks.push({
          type: 'paragraph',
          id: `block-${blockCounter}`,
          align: 'left',
          runs: pushFormattedRuns(joined),
        });
      }
    };

    // Kelompokkan baris tabel berurutan bila ada
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      // Sisipkan gambar tertanam asli yang posisinya berada di atas baris ini
      while (imgCursor < pageImages.length && pageImages[imgCursor].y >= line.y - 8) {
        flushParagraph();
        blockCounter++;
        blocks.push({
          type: 'paragraph',
          id: `block-${blockCounter}`,
          align: 'center',
          runs: [pageImages[imgCursor].imageRun],
        });
        imgCursor++;
      }

      // Deteksi baris tabel (minimal 2 baris berturut-turut berkolom atau 3+ kolom pada satu baris)
      if (line.cells.length >= 2 && (line.cells.length >= 3 || (i + 1 < lines.length && lines[i + 1].cells.length >= 2))) {
        flushParagraph();
        const tableRows: TableCell[][] = [];
        while (i < lines.length && lines[i].cells.length >= 2) {
          const rowCells: TableCell[] = lines[i].cells.map((cellTxt) => ({
            blocks: [
              {
                type: 'paragraph',
                id: `block-tbl-${++blockCounter}`,
                align: 'left',
                runs: pushFormattedRuns(cellTxt),
              },
            ],
          }));
          tableRows.push(rowCells);
          i++;
        }
        tableCount++;
        blockCounter++;
        blocks.push({
          type: 'table',
          id: `block-${blockCounter}`,
          rows: tableRows,
          hasHeaderRow: tableRows.length > 1,
        });
        lastLineY = null;
        continue;
      }

      // Deteksi heading berdasarkan ukuran font yang lebih besar dari body
      const isHeading =
        line.fontSize >= bodyFontSize * 1.18 &&
        line.text.length <= 120 &&
        !isNewStructuralLine(line.text);

      if (isHeading) {
        flushParagraph();
        blockCounter++;
        blocks.push({
          type: 'heading',
          id: `block-${blockCounter}`,
          level: line.fontSize >= bodyFontSize * 1.45 ? 1 : 2,
          align: 'left',
          runs: pushFormattedRuns(line.text),
        });
        lastLineY = line.y;
        lastLineSize = line.fontSize;
        i++;
        continue;
      }

      const verticalGap = lastLineY !== null ? lastLineY - line.y : 0;
      const startsNewBlock =
        isNewStructuralLine(line.text) ||
        (lastLineY !== null && verticalGap > lastLineSize * 1.65);

      if (startsNewBlock) {
        flushParagraph();
      }

      pendingParagraphLines.push(line.text);
      lastLineY = line.y;
      lastLineSize = line.fontSize;
      i++;
    }

    flushParagraph();

    // Sisa gambar tertanam di bagian bawah halaman
    while (imgCursor < pageImages.length) {
      blockCounter++;
      blocks.push({
        type: 'paragraph',
        id: `block-${blockCounter}`,
        align: 'center',
        runs: [pageImages[imgCursor].imageRun],
      });
      imgCursor++;
    }
  }

  onProgress?.({ percent: 100, stage: 'Selesai merapikan dokumen PDF.' });

  return {
    fileName,
    fileSize: bytes.byteLength,
    blocks,
    formulas,
    stats: {
      formulas: formulas.length,
      symbols: symbolCount,
      images: imageCounter,
      tables: tableCount,
      legacyVectors: 0,
    },
  };
}
