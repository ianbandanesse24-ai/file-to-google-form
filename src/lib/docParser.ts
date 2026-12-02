import {
  DocumentBlock,
  ImageRun,
  ParsedDocument,
} from '../types/document';
import { parseDocxBuffer, ParseProgress } from './docxParser';
import { countSpecialSymbols } from './symbolMap';

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function extractEmbeddedImagesFromBinary(bytes: Uint8Array): Array<{ dataUrl: string; mimeType: string; ext: string }> {
  const found: Array<{ dataUrl: string; mimeType: string; ext: string }> = [];

  for (let i = 0; i < bytes.length - 16 && found.length < 15; i++) {
    if (
      bytes[i] === 0x89 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x47 &&
      bytes[i + 4] === 0x0d && bytes[i + 5] === 0x0a && bytes[i + 6] === 0x1a && bytes[i + 7] === 0x0a
    ) {
      for (let j = i + 8; j <= bytes.length - 8; j++) {
        if (bytes[j] === 0x49 && bytes[j + 1] === 0x45 && bytes[j + 2] === 0x4e && bytes[j + 3] === 0x44) {
          const end = Math.min(bytes.length, j + 8);
          if (end - i > 64 && end - i < 5_000_000) {
            found.push({
              dataUrl: `data:image/png;base64,${uint8ToBase64(bytes.subarray(i, end))}`,
              mimeType: 'image/png',
              ext: 'png',
            });
            i = end;
            break;
          }
        }
      }
    }
  }

  for (let i = 0; i < bytes.length - 16 && found.length < 15; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
      for (let j = i + 3; j < bytes.length - 1; j++) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
          const end = j + 2;
          if (end - i > 256 && end - i < 5_000_000) {
            found.push({
              dataUrl: `data:image/jpeg;base64,${uint8ToBase64(bytes.subarray(i, end))}`,
              mimeType: 'image/jpeg',
              ext: 'jpg',
            });
            i = end;
            break;
          }
        }
      }
    }
  }

  return found;
}

function extractOleWordDocumentStream(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < 512) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const sectorShift = view.getUint16(30, true);
  const sectorSize = 1 << (sectorShift || 9);
  const numFatSectors = view.getUint32(44, true);
  const firstDirSector = view.getUint32(48, true);

  if (sectorSize !== 512 && sectorSize !== 4096) return null;
  const readSectorOffset = (secId: number) => 512 + secId * sectorSize;

  const fat: number[] = [];
  const maxDifat = Math.min(numFatSectors, 109);
  for (let i = 0; i < maxDifat; i++) {
    const fatSec = view.getUint32(76 + i * 4, true);
    if (fatSec === 0xffffffff || fatSec === 0xfffffffe) break;
    const off = readSectorOffset(fatSec);
    if (off + sectorSize > bytes.length) break;
    for (let j = 0; j < sectorSize; j += 4) {
      fat.push(view.getUint32(off + j, true));
    }
  }

  const readStreamChain = (startSec: number, maxLen: number): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let sec = startSec;
    let total = 0;
    const visited = new Set<number>();
    while (sec !== 0xfffffffe && sec !== 0xffffffff && !visited.has(sec) && total < maxLen) {
      visited.add(sec);
      const off = readSectorOffset(sec);
      if (off < 512 || off >= bytes.length) break;
      const take = Math.min(sectorSize, maxLen - total, bytes.length - off);
      chunks.push(bytes.subarray(off, off + take));
      total += take;
      sec = fat[sec] ?? 0xfffffffe;
    }
    const merged = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      merged.set(c, pos);
      pos += c.length;
    }
    return merged;
  };

  const dirBytes = readStreamChain(firstDirSector, 1024 * 64);
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset + off, 128);
    const nameLen = dirView.getUint16(64, true);
    if (nameLen < 2 || nameLen > 64) continue;
    const nameChars: string[] = [];
    for (let i = 0; i < nameLen - 2; i += 2) {
      nameChars.push(String.fromCharCode(dirView.getUint16(i, true)));
    }
    if (nameChars.join('') === 'WordDocument') {
      const startSec = dirView.getUint32(116, true);
      const size = dirView.getUint32(120, true);
      if (size > 0 && size < bytes.length) {
        return readStreamChain(startSec, size);
      }
    }
  }
  return null;
}

function extractReadableTextFromWordStream(streamBytes: Uint8Array): string[] {
  let targetSlice = streamBytes;
  if (streamBytes.length >= 64) {
    const view = new DataView(streamBytes.buffer, streamBytes.byteOffset, streamBytes.byteLength);
    if (view.getUint16(0, true) === 0xa5ec) {
      const fcMin = view.getUint32(24, true);
      const fcMac = view.getUint32(28, true);
      if (fcMin >= 512 && fcMac > fcMin && fcMac <= streamBytes.length) {
        targetSlice = streamBytes.subarray(fcMin, fcMac);
      }
    }
  }

  let zeroHighBytes = 0;
  const sampleLen = Math.min(targetSlice.length, 400);
  for (let i = 1; i < sampleLen; i += 2) {
    if (targetSlice[i] === 0) zeroHighBytes++;
  }
  const isUtf16 = sampleLen >= 40 && zeroHighBytes > sampleLen * 0.25;

  const rawText = isUtf16
    ? new TextDecoder('utf-16le', { fatal: false }).decode(targetSlice)
    : new TextDecoder('windows-1252', { fatal: false }).decode(targetSlice);

  const cleaned = rawText
    .replace(/\x07/g, ' | ')
    .replace(/\r\n|\r/g, '\n')
    .replace(/[\x00-\x08\x0B-\x1F\x7F]/g, ' ')
    .replace(/\uFFFD+/g, ' ');

  return cleaned
    .split('\n')
    .map((line) => line.replace(/\s{2,}/g, ' ').trim())
    .filter((line) => {
      if (line.length < 2) return false;
      const readableChars = (line.match(/[\p{L}\p{N}\s.,?!:;()+\-=/*%°±×÷≤≥≠∞π√]/gu) || []).length;
      return readableChars / line.length >= 0.65;
    });
}

function parseRtfText(raw: string): string[] {
  const noGroups = raw
    .replace(/\\par\b/g, '\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_m, code) => {
      const n = parseInt(code, 10);
      return String.fromCharCode(n < 0 ? n + 65536 : n);
    })
    .replace(/\{\\\*\\[^}]*\}/g, '')
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
    .replace(/[{}]/g, '');

  return noGroups
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

export async function parseDocBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (p: ParseProgress) => void
): Promise<ParsedDocument> {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 8) {
    throw new Error('File .doc kosong atau rusak.');
  }

  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return parseDocxBuffer(buffer, fileName, onProgress);
  }

  onProgress?.({ percent: 25, stage: 'Membaca dokumen Word (.doc)...' });

  const prefix = new TextDecoder('ascii').decode(bytes.subarray(0, 16));
  const blocks: DocumentBlock[] = [];
  let blockCounter = 0;
  let symbolCount = 0;
  let imageCounter = 0;
  let tableCount = 0;

  let lines: string[] = [];

  if (prefix.startsWith('{\\rtf')) {
    const rtfStr = new TextDecoder('windows-1252').decode(bytes);
    lines = parseRtfText(rtfStr);
  } else if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    onProgress?.({ percent: 50, stage: 'Mengekstrak teks & gambar dari biner .doc (OLE2)...' });
    const wordStream = extractOleWordDocumentStream(bytes);
    lines = extractReadableTextFromWordStream(wordStream || bytes);
  } else {
    const txt = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    lines = txt
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
  }

  if (lines.length === 0) {
    throw new Error(
      'Tidak ada teks yang dapat diekstrak dari file .doc ini (kemungkinan file terenkripsi atau hanya berisi gambar vektor lama). Coba simpan ulang sebagai .docx atau .pdf.'
    );
  }

  onProgress?.({ percent: 75, stage: 'Merapikan struktur paragraf, daftar soal & gambar...' });

  blockCounter++;
  blocks.push({
    type: 'heading',
    id: `block-${blockCounter}`,
    level: 1,
    align: 'left',
    runs: [{ type: 'text', text: fileName.replace(/\.doc$/i, ''), bold: true }],
  });

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    symbolCount += countSpecialSymbols(line);

    // Baris tabel bertanda pipe '|' dari sel Word biner (\x07)
    if (line.includes(' | ')) {
      const tableRows = [];
      while (i < lines.length && lines[i].includes(' | ')) {
        const parts = lines[i]
          .split(' | ')
          .map((c) => c.trim())
          .filter((c, idx, arr) => c.length > 0 || idx < arr.length - 1);
        if (parts.length > 0) {
          tableRows.push(
            parts.map((cellTxt) => ({
              blocks: [
                {
                  type: 'paragraph' as const,
                  id: `block-doc-tbl-${++blockCounter}`,
                  align: 'left' as const,
                  runs: [{ type: 'text' as const, text: cellTxt }],
                },
              ],
            }))
          );
        }
        i++;
      }
      if (tableRows.length > 0) {
        tableCount++;
        blockCounter++;
        blocks.push({
          type: 'table',
          id: `block-${blockCounter}`,
          rows: tableRows,
          hasHeaderRow: tableRows.length > 1,
        });
      }
      continue;
    }

    const orderedMatch = line.match(/^(\d{1,3}[.)]|[A-Ea-e][.)])\s+(.*)$/);
    const bulletMatch = line.match(/^([•◦▪\-–—*])\s+(.*)$/);

    blockCounter++;
    if (orderedMatch) {
      blocks.push({
        type: 'listItem',
        id: `block-${blockCounter}`,
        ordered: true,
        level: /^[A-Ea-e][.)]/.test(orderedMatch[1]) ? 1 : 0,
        marker: orderedMatch[1],
        runs: [{ type: 'text', text: orderedMatch[2] }],
      });
    } else if (bulletMatch) {
      blocks.push({
        type: 'listItem',
        id: `block-${blockCounter}`,
        ordered: false,
        level: 0,
        marker: '•',
        runs: [{ type: 'text', text: bulletMatch[2] }],
      });
    } else if (/^(?:BAB\s+[IVX0-9]+|BAGIAN\s+[A-Z0-9]+|PETUNJUK\b|SOAL\b)/i.test(line) && line.length < 80) {
      blocks.push({
        type: 'heading',
        id: `block-${blockCounter}`,
        level: 2,
        align: 'left',
        runs: [{ type: 'text', text: line, bold: true }],
      });
    } else {
      blocks.push({
        type: 'paragraph',
        id: `block-${blockCounter}`,
        align: 'left',
        runs: [{ type: 'text', text: line }],
      });
    }
    i++;
  }

  const embeddedImgs = extractEmbeddedImagesFromBinary(bytes);
  for (const img of embeddedImgs) {
    imageCounter++;
    const imgRun: ImageRun = {
      type: 'image',
      id: `img-${imageCounter}`,
      src: img.dataUrl,
      mimeType: img.mimeType,
      fileName: `Gambar_${imageCounter}.${img.ext}`,
      alt: `Gambar tersemat #${imageCounter} dari .doc`,
      isLegacyVector: false,
    };
    blockCounter++;
    blocks.push({
      type: 'paragraph',
      id: `block-${blockCounter}`,
      align: 'center',
      runs: [imgRun],
    });
  }

  onProgress?.({ percent: 100, stage: 'Selesai membaca file .doc.' });

  return {
    fileName,
    fileSize: bytes.byteLength,
    blocks,
    formulas: [],
    stats: {
      formulas: 0,
      symbols: symbolCount,
      images: imageCounter,
      tables: tableCount,
      legacyVectors: 0,
    },
  };
}
