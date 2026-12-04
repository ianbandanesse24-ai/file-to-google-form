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
  maxX: number;
  fontSize: number;
  text: string;
  cells: string[];
}

interface ExtractedPdfImage {
  y: number;
  imageRun: ImageRun;
}

interface Box2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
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

  rows.sort((a, b) => b.y - a.y);

  return rows
    .map((row) => {
      row.parts.sort((a, b) => a.x - b.x);
      const minX = row.parts[0]?.x ?? 0;
      let maxX = minX;
      const avgFontSize =
        row.parts.reduce((acc, p) => acc + p.fontSize, 0) / Math.max(1, row.parts.length);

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
        maxX = Math.max(maxX, part.x + part.w);
      }
      if (currentCell.trim()) cells.push(cleanPdfText(currentCell));

      return {
        y: row.y,
        minX,
        maxX,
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

// Pangkas tepi putih berlebih pada gambar hasil crop sehingga hanya gambar utama yang tampil rapat
function trimCanvasWhitespace(sourceCanvas: HTMLCanvasElement, marginPx = 6): HTMLCanvasElement {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d');
  if (!ctx || w < 10 || h < 10) return sourceCanvas;

  const data = ctx.getImageData(0, 0, w, h).data;
  let top = h;
  let left = w;
  let bottom = 0;
  let right = 0;
  let foundInk = false;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a > 15 && (r < 245 || g < 245 || b < 245)) {
        foundInk = true;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
  }

  if (!foundInk || bottom <= top || right <= left) return sourceCanvas;

  const sx = Math.max(0, left - marginPx);
  const sy = Math.max(0, top - marginPx);
  const sw = Math.min(w - sx, right - left + 1 + marginPx * 2);
  const sh = Math.min(h - sy, bottom - top + 1 + marginPx * 2);

  if (sw < 16 || sh < 16) return sourceCanvas;

  const trimmed = document.createElement('canvas');
  trimmed.width = sw;
  trimmed.height = sh;
  const tCtx = trimmed.getContext('2d');
  if (!tCtx) return sourceCanvas;

  tCtx.fillStyle = '#FFFFFF';
  tCtx.fillRect(0, 0, sw, sh);
  tCtx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return trimmed;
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

  const sample = ctx.getImageData(0, 0, width, height).data;
  const step = Math.max(1, Math.floor((width * height) / 400));
  const firstR = sample[0];
  const firstG = sample[1];
  const firstB = sample[2];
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

function transformBox(ctm: number[], b: [number, number, number, number]): Box2D {
  const corners: Array<[number, number]> = [
    [b[0], b[1]],
    [b[2], b[1]],
    [b[0], b[3]],
    [b[2], b[3]],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const [cx, cy] of corners) {
    const tx = ctm[0] * cx + ctm[2] * cy + ctm[4];
    const ty = ctm[1] * cx + ctm[3] * cy + ctm[5];
    if (tx < minX) minX = tx;
    if (ty < minY) minY = ty;
    if (tx > maxX) maxX = tx;
    if (ty > maxY) maxY = ty;
  }
  return { minX, minY, maxX, maxY };
}

function clusterVectorBoxes(rawBoxes: Box2D[], pageW: number, pageH: number): Box2D[] {
  // Gabungkan path vektor yang saling berdekatan (jarak <= 18pt) menjadi kandidat diagram/gambar vektor
  const pad = 18;
  const clusters: Box2D[] = [];

  for (const box of rawBoxes) {
    const bw = box.maxX - box.minX;
    const bh = box.maxY - box.minY;
    if (bw <= 0 || bh <= 0) continue;
    // Abaikan bingkai halaman penuh atau garis tepi sangat panjang
    if (bw >= pageW * 0.88 && bh >= pageH * 0.85) continue;

    let merged = false;
    for (let i = 0; i < clusters.length; i++) {
      const c = clusters[i];
      if (
        box.minX <= c.maxX + pad &&
        box.maxX >= c.minX - pad &&
        box.minY <= c.maxY + pad &&
        box.maxY >= c.minY - pad
      ) {
        c.minX = Math.min(c.minX, box.minX);
        c.minY = Math.min(c.minY, box.minY);
        c.maxX = Math.max(c.maxX, box.maxX);
        c.maxY = Math.max(c.maxY, box.maxY);
        merged = true;
        break;
      }
    }
    if (!merged) {
      clusters.push({ ...box });
    }
  }

  // Lakukan 1 kali merge pass lagi agar sub-klaster yang tersambung ikut menyatu
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        const a = clusters[i];
        const b = clusters[j];
        if (
          b.minX <= a.maxX + pad &&
          b.maxX >= a.minX - pad &&
          b.minY <= a.maxY + pad &&
          b.maxY >= a.minY - pad
        ) {
          a.minX = Math.min(a.minX, b.minX);
          a.minY = Math.min(a.minY, b.minY);
          a.maxX = Math.max(a.maxX, b.maxX);
          a.maxY = Math.max(a.maxY, b.maxY);
          clusters.splice(j, 1);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }

  return clusters.filter((c) => {
    const w = c.maxX - c.minX;
    const h = c.maxY - c.minY;
    // Harus cukup besar sebagai diagram/gambar, tapi BUKAN satu halaman penuh
    return w >= 52 && h >= 44 && !(w >= pageW * 0.84 && h >= pageH * 0.72);
  });
}

// Ekstrak gambar utama dari halaman PDF: (1) XObject raster tertanam + (2) klaster diagram vektor terisolasi (bukan screenshot halaman)
async function extractMainFiguresOnPage(
  page: PDFPageProxy,
  pageNum: number,
  pageWidth: number,
  pageHeight: number,
  lines: PdfLine[],
  startImageCounter: number
): Promise<ExtractedPdfImage[]> {
  const opList = await page.getOperatorList();

  // Render diam-diam di kanvas kecil agar semua XObject terdekode
  const hiddenCanvas = document.createElement('canvas');
  const tinyViewport = page.getViewport({ scale: 0.12 });
  hiddenCanvas.width = Math.max(1, Math.round(tinyViewport.width));
  hiddenCanvas.height = Math.max(1, Math.round(tinyViewport.height));
  const hiddenCtx = hiddenCanvas.getContext('2d');
  if (hiddenCtx) {
    try {
      await page.render({ canvas: hiddenCanvas, canvasContext: hiddenCtx, viewport: tinyViewport }).promise;
    } catch {
      // Lanjutkan
    }
  }

  const results: ExtractedPdfImage[] = [];
  const rasterBoxes: Box2D[] = [];
  const vectorRawBoxes: Box2D[] = [];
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
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push([...ctm]);
      if (Array.isArray(args?.[0]) && args[0].length >= 6) {
        ctm = Util.transform(ctm, args[0] as number[]);
      }
    } else if (fn === OPS.paintFormXObjectEnd) {
      ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
      ctm = Util.transform(ctm, args as number[]);
    } else if (fn === OPS.constructPath && Array.isArray(args) && Array.isArray(args[2]) && args[2].length === 4) {
      const mm = args[2] as [number, number, number, number];
      if (Number.isFinite(mm[0]) && Number.isFinite(mm[1]) && Number.isFinite(mm[2]) && Number.isFinite(mm[3])) {
        const box = transformBox(ctm, mm);
        const bw = box.maxX - box.minX;
        const bh = box.maxY - box.minY;
        if (bw > 4 || bh > 4) {
          vectorRawBoxes.push(box);
        }
      }
    } else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const dispW = Math.hypot(ctm[0], ctm[1]);
      const dispH = Math.hypot(ctm[2], ctm[3]);

      if (dispW < 28 || dispH < 28) continue;
      // Tolak gambar latar/scan seukuran halaman penuh
      if (dispW >= pageWidth * 0.85 && dispH >= pageHeight * 0.8) continue;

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
          } else if (page.commonObjs.has(objId)) {
            imgData = page.commonObjs.get(objId);
          }
        } catch {
          imgData = null;
        }
      }

      if (!imgData) continue;
      const dataUrl = pdfImageDataToDataUrl(imgData);
      if (!dataUrl) continue;

      counter++;
      const imgBox = transformBox(ctm, [0, 0, 1, 1]);
      rasterBoxes.push(imgBox);

      results.push({
        y: imgBox.maxY,
        imageRun: {
          type: 'image',
          id: `img-${counter}`,
          src: dataUrl,
          mimeType: 'image/png',
          fileName: `Gambar_Hal${pageNum}_${results.length + 1}.png`,
          widthPx: Math.min(620, Math.max(48, Math.round((dispW * 96) / 72))),
          heightPx: Math.max(36, Math.round((dispH * 96) / 72)),
          alt: `Gambar tertanam halaman ${pageNum} (${imgData.width}×${imgData.height})`,
          isLegacyVector: false,
        },
      });
    }
  }

  // Cek klaster diagram vektor (misalnya bangun geometri, grafik koordinat, rangkaian) yang tidak berupa XObject raster
  const vectorClusters = clusterVectorBoxes(vectorRawBoxes, pageWidth, pageHeight).filter((vc) => {
    // Jangan duplikasi jika bertumpuk dengan raster image yang sudah diekstrak
    const overlapsRaster = rasterBoxes.some(
      (rb) =>
        vc.minX < rb.maxX &&
        vc.maxX > rb.minX &&
        vc.minY < rb.maxY &&
        vc.maxY > rb.minY
    );
    if (overlapsRaster) return false;

    // Pastikan bukan sekadar kotak teks soal / tabel penuh teks (cek jumlah baris teks panjang di dalam area)
    const longProseLinesInside = lines.filter(
      (l) =>
        l.y >= vc.minY - 4 &&
        l.y <= vc.maxY + 4 &&
        l.minX >= vc.minX - 12 &&
        l.maxX <= vc.maxX + 12 &&
        l.text.length > 38
    );
    return longProseLinesInside.length <= 1;
  });

  if (vectorClusters.length > 0) {
    const scale = 2.0;
    const viewport = page.getViewport({ scale });
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = Math.round(viewport.width);
    fullCanvas.height = Math.round(viewport.height);
    const fullCtx = fullCanvas.getContext('2d');

    if (fullCtx) {
      await page.render({ canvas: fullCanvas, canvasContext: fullCtx, viewport }).promise;

      for (const vc of vectorClusters) {
        const padPt = 10;
        const x0 = Math.max(0, vc.minX - padPt);
        const y0 = Math.max(0, vc.minY - padPt);
        const x1 = Math.min(pageWidth, vc.maxX + padPt);
        const y1 = Math.min(pageHeight, vc.maxY + padPt);

        // Konversi koordinat PDF (origin bawah-kiri) ke koordinat viewport Canvas
        const [vx0, vy0] = viewport.convertToViewportPoint(x0, y0);
        const [vx1, vy1] = viewport.convertToViewportPoint(x1, y1);
        const sx = Math.max(0, Math.floor(Math.min(vx0, vx1)));
        const sy = Math.max(0, Math.floor(Math.min(vy0, vy1)));
        const sw = Math.min(fullCanvas.width - sx, Math.ceil(Math.abs(vx1 - vx0)));
        const sh = Math.min(fullCanvas.height - sy, Math.ceil(Math.abs(vy1 - vy0)));

        if (sw < 40 || sh < 40) continue;

        const cropCanvas = document.createElement('canvas');
        cropCanvas.width = sw;
        cropCanvas.height = sh;
        const cropCtx = cropCanvas.getContext('2d');
        if (!cropCtx) continue;

        cropCtx.fillStyle = '#FFFFFF';
        cropCtx.fillRect(0, 0, sw, sh);
        cropCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

        const trimmed = trimCanvasWhitespace(cropCanvas, 6);
        counter++;
        results.push({
          y: vc.maxY,
          imageRun: {
            type: 'image',
            id: `img-${counter}`,
            src: trimmed.toDataURL('image/png'),
            mimeType: 'image/png',
            fileName: `Diagram_Hal${pageNum}_${results.length + 1}.png`,
            widthPx: Math.min(600, Math.round(trimmed.width / scale)),
            heightPx: Math.round(trimmed.height / scale),
            alt: `Diagram halaman ${pageNum}`,
            isLegacyVector: false,
          },
        });
      }
    }
  }

  results.sort((a, b) => b.y - a.y);
  return results;
}

// Potong HANYA area diagram/gambar utama [ymin, xmin, ymax, xmax] (0..1000) dari halaman PDF tertentu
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

    const heightSpan = ymax - ymin;
    const widthSpan = xmax - xmin;
    const areaFraction = (heightSpan * widthSpan) / 1_000_000;

    // Tolak bounding box jika hampir satu halaman penuh (bukan gambar utama soal)
    if ((heightSpan > 800 && widthSpan > 800) || areaFraction > 0.65) {
      return null;
    }

    const page = await pdf.getPage(pageNumber);
    const scale = 2.0;
    const viewport = page.getViewport({ scale });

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

    const trimmed = trimCanvasWhitespace(cropCanvas, 6);

    return {
      dataUrl: trimmed.toDataURL('image/png'),
      widthPx: Math.round(trimmed.width / scale),
      heightPx: Math.round(trimmed.height / scale),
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

  const firstPage = await pdf.getPage(1);
  const firstText = await firstPage.getTextContent();
  const firstLines = groupPdfItemsIntoLines(firstText.items as PdfTextItem[]);
  const fontSizes = firstLines.map((l) => l.fontSize).sort((a, b) => a - b);
  const bodyFontSize = fontSizes.length > 0 ? fontSizes[Math.floor(fontSizes.length / 2)] : 11;

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    const pct = 15 + Math.round((pageNum / numPages) * 80);
    onProgress?.({
      percent: Math.min(95, pct),
      stage: `Menata teks & mengekstrak gambar utama halaman ${pageNum} dari ${numPages}...`,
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

    const textContent = await page.getTextContent();
    const lines = groupPdfItemsIntoLines(textContent.items as PdfTextItem[]);
    const pageImages = await extractMainFiguresOnPage(
      page,
      pageNum,
      viewport.width,
      viewport.height,
      lines,
      imageCounter
    );
    imageCounter += pageImages.length;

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

    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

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

      if (
        line.cells.length >= 2 &&
        (line.cells.length >= 3 || (i + 1 < lines.length && lines[i + 1].cells.length >= 2))
      ) {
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
