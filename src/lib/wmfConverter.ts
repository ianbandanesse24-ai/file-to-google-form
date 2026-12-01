function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function findEmbeddedRaster(bytes: Uint8Array): { dataUrl: string; mime: string } | null {
  for (let i = 0; i <= bytes.length - 16; i++) {
    if (
      bytes[i] === 0x89 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x47 &&
      bytes[i + 4] === 0x0d && bytes[i + 5] === 0x0a && bytes[i + 6] === 0x1a && bytes[i + 7] === 0x0a
    ) {
      for (let j = i + 8; j <= bytes.length - 8; j++) {
        if (bytes[j] === 0x49 && bytes[j + 1] === 0x45 && bytes[j + 2] === 0x4e && bytes[j + 3] === 0x44) {
          const slice = bytes.subarray(i, Math.min(bytes.length, j + 8));
          return { dataUrl: `data:image/png;base64,${uint8ToBase64(slice)}`, mime: 'image/png' };
        }
      }
    }
  }
  return null;
}

function dibToPngDataUrl(dib: Uint8Array): string | null {
  if (dib.length < 40) return null;
  const view = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const headerSize = view.getUint32(0, true);
  if (headerSize < 40 || headerSize > dib.length) return null;
  const width = view.getInt32(4, true);
  const rawHeight = view.getInt32(8, true);
  const absHeight = Math.abs(rawHeight);
  const bpp = view.getUint16(14, true);
  const compression = view.getUint32(16, true);
  const colorsUsed = view.getUint32(32, true);
  if (width <= 0 || absHeight <= 0 || width > 4096 || absHeight > 4096) return null;
  if (compression !== 0 && compression !== 3) return null;

  const paletteCount = bpp <= 8 ? (colorsUsed > 0 ? colorsUsed : 1 << bpp) : compression === 3 ? 3 : 0;
  const pixelOffset = headerSize + paletteCount * 4;
  if (pixelOffset >= dib.length) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = absHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(width, absHeight);
  const out = imgData.data;
  const topDown = rawHeight < 0;
  const rowStride = Math.floor((width * bpp + 31) / 32) * 4;

  for (let y = 0; y < absHeight; y++) {
    const srcY = topDown ? y : absHeight - 1 - y;
    const rowStart = pixelOffset + srcY * rowStride;
    if (rowStart >= dib.length) break;
    for (let x = 0; x < width; x++) {
      const dstIdx = (y * width + x) * 4;
      if (bpp === 32) {
        const p = rowStart + x * 4;
        if (p + 3 >= dib.length) break;
        out[dstIdx] = dib[p + 2]; out[dstIdx + 1] = dib[p + 1]; out[dstIdx + 2] = dib[p]; out[dstIdx + 3] = dib[p + 3] || 255;
      } else if (bpp === 24) {
        const p = rowStart + x * 3;
        if (p + 2 >= dib.length) break;
        out[dstIdx] = dib[p + 2]; out[dstIdx + 1] = dib[p + 1]; out[dstIdx + 2] = dib[p]; out[dstIdx + 3] = 255;
      } else if (bpp === 8 || bpp === 4 || bpp === 1) {
        let colorIdx = 0;
        if (bpp === 8) colorIdx = dib[rowStart + x] ?? 0;
        else if (bpp === 4) {
          const byte = dib[rowStart + (x >> 1)] ?? 0;
          colorIdx = x % 2 === 0 ? (byte >> 4) & 0x0f : byte & 0x0f;
        } else {
          const byte = dib[rowStart + (x >> 3)] ?? 0;
          colorIdx = (byte >> (7 - (x % 8))) & 1;
        }
        const palOff = headerSize + colorIdx * 4;
        if (palOff + 2 < dib.length) {
          out[dstIdx] = dib[palOff + 2]; out[dstIdx + 1] = dib[palOff + 1]; out[dstIdx + 2] = dib[palOff]; out[dstIdx + 3] = 255;
        }
      }
    }
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

function tryParseEmfBitmap(bytes: Uint8Array): string | null {
  if (bytes.length < 88) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 1) return null;
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    const recType = view.getUint32(offset, true);
    const recSize = view.getUint32(offset + 4, true);
    if (recSize < 8 || offset + recSize > bytes.length) break;
    if (recType === 81 && recSize >= 80) {
      const offBmiSrc = view.getUint32(offset + 48, true);
      const cbBmiSrc = view.getUint32(offset + 52, true);
      const offBitsSrc = view.getUint32(offset + 56, true);
      const cbBitsSrc = view.getUint32(offset + 60, true);
      if (offBmiSrc > 0 && cbBmiSrc >= 40 && offBitsSrc >= offBmiSrc + cbBmiSrc) {
        const total = new Uint8Array(cbBmiSrc + cbBitsSrc);
        total.set(bytes.subarray(offset + offBmiSrc, offset + offBmiSrc + cbBmiSrc), 0);
        total.set(bytes.subarray(offset + offBitsSrc, offset + offBitsSrc + cbBitsSrc), cbBmiSrc);
        const png = dibToPngDataUrl(total);
        if (png) return png;
      }
    }
    if (recType === 14) break;
    offset += recSize;
  }
  return null;
}

function tryParseWmfBitmap(bytes: Uint8Array): string | null {
  if (bytes.length < 18) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = view.getUint32(0, true) === 0x9ac6cdd7 ? 22 : 0;
  if (offset + 18 > bytes.length) return null;
  offset += view.getUint16(offset + 2, true) * 2;
  while (offset + 6 <= bytes.length) {
    const sizeWords = view.getUint32(offset, true);
    const func = view.getUint16(offset + 4, true);
    const recBytes = sizeWords * 2;
    if (recBytes < 6 || offset + recBytes > bytes.length) break;
    if (func === 0x0f43 && recBytes > 28) {
      const png = dibToPngDataUrl(bytes.subarray(offset + 28, offset + recBytes));
      if (png) return png;
    } else if (func === 0x0b41 && recBytes > 26) {
      const png = dibToPngDataUrl(bytes.subarray(offset + 26, offset + recBytes));
      if (png) return png;
    }
    if (func === 0x0000) break;
    offset += recBytes;
  }
  return null;
}

export async function convertLegacyVectorToPng(
  bytes: Uint8Array,
  format: 'wmf' | 'emf'
): Promise<{ dataUrl: string; mimeType: string } | null> {
  try {
    const embedded = findEmbeddedRaster(bytes);
    if (embedded) return { dataUrl: embedded.dataUrl, mimeType: embedded.mime };
    const pngUrl = format === 'emf' ? tryParseEmfBitmap(bytes) : tryParseWmfBitmap(bytes);
    if (pngUrl) return { dataUrl: pngUrl, mimeType: 'image/png' };
  } catch {
    // Fallback
  }
  return null;
}
