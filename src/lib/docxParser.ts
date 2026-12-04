import JSZip from 'jszip';
import {
  DocumentBlock,
  ExtractedFormula,
  ImageRun,
  InlineRun,
  MathBlock,
  ParagraphBlock,
  ParsedDocument,
  TableBlock,
  TableCell,
  TextRun,
} from '../types/document';
import { ommlToLatex } from './ommlToLatex';
import { countSpecialSymbols, mapWordSymbol, normalizeWordSpecialChars } from './symbolMap';
import { convertLegacyVectorToPng } from './wmfConverter';

export interface ParseProgress {
  percent: number;
  stage: string;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  wmf: 'image/x-wmf',
  emf: 'image/x-emf',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function getChildren(el: Element): Element[] {
  const list: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 1) list.push(child as Element);
  }
  return list;
}

function findFirstDescendant(el: Element, localName: string): Element | null {
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 1) {
      const childEl = child as Element;
      if (childEl.localName === localName) return childEl;
      const deep = findFirstDescendant(childEl, localName);
      if (deep) return deep;
    }
  }
  return null;
}

function findDirectChild(el: Element, localName: string): Element | null {
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 1 && (child as Element).localName === localName) {
      return child as Element;
    }
  }
  return null;
}

function getAttr(el: Element | null, names: string[]): string {
  if (!el) return '';
  for (const name of names) {
    const direct = el.getAttribute(name);
    if (direct !== null) return direct;
  }
  const suffixNames = names.map((n) => (n.includes(':') ? n.split(':')[1] : n));
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    const local = attr.localName || attr.name.split(':').pop() || '';
    if (suffixNames.includes(local)) return attr.value;
  }
  return '';
}

function isToggleOn(el: Element | null): boolean {
  if (!el) return false;
  const val = getAttr(el, ['w:val', 'val']);
  if (!val) return true;
  return val !== '0' && val !== 'false' && val !== 'off';
}

function emuToPx(emuStr: string): number | undefined {
  const num = Number(emuStr);
  if (!Number.isFinite(num) || num <= 0) return undefined;
  return Math.max(12, Math.round(num / 9525));
}

function parseCssPtOrPx(styleStr: string, prop: 'width' | 'height'): number | undefined {
  const match = styleStr.match(new RegExp(`${prop}\\s*:\\s*([0-9.]+)\\s*(pt|px|in|cm|mm)?`, 'i'));
  if (!match) return undefined;
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  const unit = (match[2] || 'px').toLowerCase();
  if (unit === 'pt') return Math.round((val * 96) / 72);
  if (unit === 'in') return Math.round(val * 96);
  if (unit === 'cm') return Math.round((val * 96) / 2.54);
  if (unit === 'mm') return Math.round((val * 96) / 25.4);
  return Math.round(val);
}

function normalizeZipPath(target: string): string {
  const clean = target.replace(/^\/+/, '');
  if (clean.startsWith('word/')) return clean;
  if (clean.startsWith('../')) return clean.replace(/^(\.\.\/)+/, '');
  return `word/${clean}`;
}

function extractContextPreview(runs: InlineRun[]): string {
  return runs
    .map((r) => {
      if (r.type === 'text') return r.text;
      if (r.type === 'math') return `$${r.latex}$`;
      if (r.type === 'image') return `[Gambar: ${r.alt || r.fileName}]`;
      return ' ';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

function formatListMarker(ordered: boolean, numFmt: string, count: number, level: number): string {
  if (!ordered) {
    return level % 3 === 0 ? '•' : level % 3 === 1 ? '◦' : '▪';
  }
  if (numFmt === 'lowerLetter') {
    const idx = ((count - 1) % 26) + 97;
    return `${String.fromCharCode(idx)}.`;
  }
  if (numFmt === 'upperLetter') {
    const idx = ((count - 1) % 26) + 65;
    return `${String.fromCharCode(idx)}.`;
  }
  if (numFmt === 'lowerRoman' || numFmt === 'upperRoman') {
    const romans: Array<[number, string]> = [
      [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
      [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
      [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
    ];
    let n = count;
    let res = '';
    for (const [val, sym] of romans) {
      while (n >= val) {
        res += sym;
        n -= val;
      }
    }
    return `${numFmt === 'lowerRoman' ? res.toLowerCase() : res}.`;
  }
  return `${count}.`;
}

export async function parseDocxBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  onProgress?: (p: ParseProgress) => void
): Promise<ParsedDocument> {
  const bytes = new Uint8Array(buffer);

  if (bytes.length < 4) {
    throw new Error('File kosong atau rusak sehingga tidak dapat dibaca.');
  }

  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new Error(
      'File ini berformat .doc (Word 97–2003) lama. Silakan buka file di Microsoft Word lalu pilih "Save As" dan simpan sebagai "Word Document (.docx)".'
    );
  }

  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error(
      `File "${fileName}" bukan arsip .docx yang valid. Pastikan Anda mengunggah file Microsoft Word berekstensi .docx.`
    );
  }

  onProgress?.({ percent: 15, stage: 'Membuka arsip ZIP .docx...' });

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('Arsip .docx rusak atau terenkripsi password sehingga gagal dibuka.');
  }

  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error(
      'Struktur file tidak valid: tidak ditemukan "word/document.xml" di dalam arsip .docx.'
    );
  }

  const domParser = new DOMParser();

  onProgress?.({ percent: 28, stage: 'Memetakan relasi gambar & media...' });
  const relsMap = new Map<string, string>();
  const relsXmlFile = zip.file('word/_rels/document.xml.rels');
  if (relsXmlFile) {
    const relsStr = await relsXmlFile.async('string');
    const relsDoc = domParser.parseFromString(relsStr, 'application/xml');
    const relEls = relsDoc.getElementsByTagName('*');
    for (let i = 0; i < relEls.length; i++) {
      const el = relEls[i];
      if (el.localName === 'Relationship') {
        const id = el.getAttribute('Id');
        const target = el.getAttribute('Target');
        const targetMode = el.getAttribute('TargetMode');
        if (id && target && targetMode !== 'External') {
          relsMap.set(id, normalizeZipPath(target));
        }
      }
    }
  }

  onProgress?.({ percent: 38, stage: 'Membaca gaya heading & penomoran daftar...' });
  const numIdToFmt = new Map<string, string>();
  const numberingFile = zip.file('word/numbering.xml');
  if (numberingFile) {
    const numStr = await numberingFile.async('string');
    const numDoc = domParser.parseFromString(numStr, 'application/xml');
    const abstractFmt = new Map<string, string>();
    const allEls = numDoc.getElementsByTagName('*');
    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      if (el.localName === 'abstractNum') {
        const absId = getAttr(el, ['w:abstractNumId', 'abstractNumId']);
        const lvl0 = findFirstDescendant(el, 'lvl');
        const numFmtEl = lvl0 ? findDirectChild(lvl0, 'numFmt') : null;
        const fmt = getAttr(numFmtEl, ['w:val', 'val']) || 'bullet';
        if (absId) abstractFmt.set(absId, fmt);
      } else if (el.localName === 'num') {
        const numId = getAttr(el, ['w:numId', 'numId']);
        const absRef = findDirectChild(el, 'abstractNumId');
        const absId = getAttr(absRef, ['w:val', 'val']);
        if (numId && absId && abstractFmt.has(absId)) {
          numIdToFmt.set(numId, abstractFmt.get(absId)!);
        }
      }
    }
  }

  const styleHeadingMap = new Map<string, 1 | 2 | 3 | 4>();
  const stylesFile = zip.file('word/styles.xml');
  if (stylesFile) {
    const stylesStr = await stylesFile.async('string');
    const stylesDoc = domParser.parseFromString(stylesStr, 'application/xml');
    const allEls = stylesDoc.getElementsByTagName('*');
    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      if (el.localName === 'style') {
        const styleId = getAttr(el, ['w:styleId', 'styleId']);
        const nameEl = findDirectChild(el, 'name');
        const styleName = (getAttr(nameEl, ['w:val', 'val']) || styleId).toLowerCase();
        if (styleId) {
          if (styleName === 'title' || styleName === 'heading 1' || styleName === 'heading1' || styleName === 'judul 1') {
            styleHeadingMap.set(styleId, 1);
          } else if (styleName === 'subtitle' || styleName === 'heading 2' || styleName === 'heading2' || styleName === 'judul 2') {
            styleHeadingMap.set(styleId, 2);
          } else if (styleName === 'heading 3' || styleName === 'heading3' || styleName === 'judul 3') {
            styleHeadingMap.set(styleId, 3);
          } else if (styleName.startsWith('heading') || styleName.startsWith('judul')) {
            styleHeadingMap.set(styleId, 4);
          }
        }
      }
    }
  }

  onProgress?.({ percent: 52, stage: 'Mem-parsing struktur teks, tabel, dan rumus OMML...' });
  const docStr = await docXmlFile.async('string');
  const docXml = domParser.parseFromString(docStr, 'application/xml');
  const parserError = docXml.getElementsByTagName('parsererror');
  if (parserError.length > 0) {
    throw new Error('Isi XML di dalam dokumen .docx tidak valid atau rusak.');
  }

  const bodyEl = findFirstDescendant(docXml.documentElement, 'body');
  if (!bodyEl) {
    throw new Error('Elemen w:body tidak ditemukan di dalam word/document.xml.');
  }

  const mediaCache = new Map<string, Omit<ImageRun, 'id'>>();
  let imageCounter = 0;
  let formulaCounter = 0;
  let blockCounter = 0;
  let symbolCount = 0;
  let tableCount = 0;
  let legacyVectorCount = 0;

  const formulas: ExtractedFormula[] = [];
  const listCounters = new Map<string, number>();

  async function resolveMediaByRelId(
    relId: string,
    dims?: { widthPx?: number; heightPx?: number; alt?: string; isOleEquation?: boolean; oleProgId?: string }
  ): Promise<ImageRun | null> {
    if (!relId) return null;
    imageCounter++;
    const imgId = `img-${imageCounter}`;
    const targetPath = relsMap.get(relId);

    if (!targetPath) {
      return {
        type: 'image',
        id: imgId,
        src: null,
        mimeType: 'application/octet-stream',
        fileName: relId,
        widthPx: dims?.widthPx,
        heightPx: dims?.heightPx,
        alt: dims?.alt || 'Gambar dokumen',
        isLegacyVector: false,
        isOleEquation: dims?.isOleEquation,
        oleProgId: dims?.oleProgId,
        fallbackReason: 'Relasi media gambar tidak ditemukan di document.xml.rels.',
      };
    }

    if (mediaCache.has(relId)) {
      const cached = mediaCache.get(relId)!;
      return {
        ...cached,
        id: imgId,
        widthPx: dims?.widthPx ?? cached.widthPx,
        heightPx: dims?.heightPx ?? cached.heightPx,
        alt: dims?.alt || cached.alt,
        isOleEquation: dims?.isOleEquation ?? cached.isOleEquation,
        oleProgId: dims?.oleProgId ?? cached.oleProgId,
      };
    }

    const zipEntry = zip.file(targetPath);
    const shortName = targetPath.split('/').pop() || targetPath;
    const ext = (shortName.split('.').pop() || '').toLowerCase();
    const mimeType = MIME_BY_EXT[ext] || 'application/octet-stream';

    if (!zipEntry) {
      return {
        type: 'image',
        id: imgId,
        src: null,
        mimeType,
        fileName: shortName,
        widthPx: dims?.widthPx,
        heightPx: dims?.heightPx,
        alt: dims?.alt || shortName,
        isLegacyVector: ext === 'wmf' || ext === 'emf',
        vectorFormat: ext === 'wmf' || ext === 'emf' ? ext : undefined,
        isOleEquation: dims?.isOleEquation,
        oleProgId: dims?.oleProgId,
        fallbackReason: `File media "${shortName}" tidak ditemukan di arsip .docx.`,
      };
    }

    const mediaBytes = await zipEntry.async('uint8array');

    if (ext === 'wmf' || ext === 'emf') {
      const converted = await convertLegacyVectorToPng(mediaBytes, ext);
      if (converted) {
        const entry: Omit<ImageRun, 'id'> = {
          type: 'image',
          src: converted.dataUrl,
          mimeType: converted.mimeType,
          fileName: shortName,
          widthPx: dims?.widthPx,
          heightPx: dims?.heightPx,
          alt: dims?.alt || shortName,
          isLegacyVector: true,
          vectorFormat: ext,
          isOleEquation: dims?.isOleEquation,
          oleProgId: dims?.oleProgId,
        };
        mediaCache.set(relId, entry);
        return { ...entry, id: imgId };
      }

      legacyVectorCount++;
      const fallbackEntry: Omit<ImageRun, 'id'> = {
        type: 'image',
        src: null,
        mimeType,
        fileName: shortName,
        widthPx: dims?.widthPx,
        heightPx: dims?.heightPx,
        alt: dims?.alt || shortName,
        isLegacyVector: true,
        vectorFormat: ext,
        isOleEquation: dims?.isOleEquation,
        oleProgId: dims?.oleProgId,
        fallbackReason: `Format vektor ${ext.toUpperCase()} tidak memiliki pratinjau raster tertanam untuk ditampilkan langsung di browser.`,
      };
      mediaCache.set(relId, fallbackEntry);
      return { ...fallbackEntry, id: imgId };
    }

    const base64 = uint8ToBase64(mediaBytes);
    const dataUrl = `data:${mimeType};base64,${base64}`;
    const entry: Omit<ImageRun, 'id'> = {
      type: 'image',
      src: dataUrl,
      mimeType,
      fileName: shortName,
      widthPx: dims?.widthPx,
      heightPx: dims?.heightPx,
      alt: dims?.alt || shortName,
      isLegacyVector: false,
      isOleEquation: dims?.isOleEquation,
      oleProgId: dims?.oleProgId,
    };
    mediaCache.set(relId, entry);
    return { ...entry, id: imgId };
  }

  function findAllDescendants(el: Element, localName: string): Element[] {
    const matches: Element[] = [];
    const walk = (node: Element) => {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType === 1) {
          const childEl = child as Element;
          if (childEl.localName === localName) {
            matches.push(childEl);
          }
          walk(childEl);
        }
      }
    };
    walk(el);
    return matches;
  }

  async function extractDrawingImages(drawingEl: Element): Promise<ImageRun[]> {
    const blips = findAllDescendants(drawingEl, 'blip');
    if (blips.length === 0) return [];

    const extentEl = findFirstDescendant(drawingEl, 'extent') || findFirstDescendant(drawingEl, 'ext');
    const cx = getAttr(extentEl, ['cx']);
    const cy = getAttr(extentEl, ['cy']);
    const docPr = findFirstDescendant(drawingEl, 'docPr');
    const alt = getAttr(docPr, ['descr', 'title', 'name']) || 'Gambar dokumen';

    const seenRels = new Set<string>();
    const out: ImageRun[] = [];
    for (const blipEl of blips) {
      const relId = getAttr(blipEl, ['r:embed', 'embed', 'r:link', 'link']);
      if (!relId || seenRels.has(relId)) continue;
      seenRels.add(relId);
      const img = await resolveMediaByRelId(relId, {
        widthPx: blips.length === 1 ? emuToPx(cx) : undefined,
        heightPx: blips.length === 1 ? emuToPx(cy) : undefined,
        alt,
      });
      if (img) out.push(img);
    }
    return out;
  }

  async function extractPictOrObjectImage(
    containerEl: Element,
    oleInfo?: { isOleEquation: boolean; oleProgId: string }
  ): Promise<ImageRun | null> {
    const imgDataEl = findFirstDescendant(containerEl, 'imagedata');
    if (!imgDataEl) return null;
    const relId = getAttr(imgDataEl, ['r:id', 'id', 'o:relid', 'relid']);
    if (!relId) return null;

    const shapeEl = findFirstDescendant(containerEl, 'shape');
    const styleStr = getAttr(shapeEl, ['style']);
    const alt = getAttr(imgDataEl, ['o:title', 'title']) || (oleInfo?.isOleEquation ? 'Rumus Equation Editor / MathType' : 'Gambar VML');

    return resolveMediaByRelId(relId, {
      widthPx: parseCssPtOrPx(styleStr, 'width'),
      heightPx: parseCssPtOrPx(styleStr, 'height'),
      alt,
      isOleEquation: oleInfo?.isOleEquation,
      oleProgId: oleInfo?.oleProgId,
    });
  }

  async function parseRunElement(runEl: Element, runsOut: InlineRun[], sourceLocation: string) {
    const rPr = findDirectChild(runEl, 'rPr');
    const bold = isToggleOn(rPr ? findDirectChild(rPr, 'b') : null);
    const italic = isToggleOn(rPr ? findDirectChild(rPr, 'i') : null);
    const uEl = rPr ? findDirectChild(rPr, 'u') : null;
    const underline = Boolean(uEl && getAttr(uEl, ['w:val', 'val']) !== 'none');
    const strike = isToggleOn(rPr ? findDirectChild(rPr, 'strike') : null);
    const vertEl = rPr ? findDirectChild(rPr, 'vertAlign') : null;
    const vertVal = getAttr(vertEl, ['w:val', 'val']);
    const superscript = vertVal === 'superscript';
    const subscript = vertVal === 'subscript';

    const pushText = (text: string, isSymbol = false) => {
      if (!text) return;
      symbolCount += countSpecialSymbols(text);
      const last = runsOut[runsOut.length - 1];
      if (
        last &&
        last.type === 'text' &&
        Boolean(last.bold) === bold &&
        Boolean(last.italic) === italic &&
        Boolean(last.underline) === underline &&
        Boolean(last.strike) === strike &&
        Boolean(last.superscript) === superscript &&
        Boolean(last.subscript) === subscript &&
        Boolean(last.isSymbol) === isSymbol
      ) {
        last.text += text;
        return;
      }
      const tr: TextRun = {
        type: 'text',
        text,
        bold,
        italic,
        underline,
        strike,
        superscript,
        subscript,
        isSymbol,
      };
      runsOut.push(tr);
    };

    for (const child of getChildren(runEl)) {
      const name = child.localName;
      if (name === 'rPr') continue;

      if (name === 't' || name === 'instrText') {
        if (name === 't') {
          const normalized = normalizeWordSpecialChars(child.textContent || '');
          pushText(normalized);
        }
      } else if (name === 'sym') {
        const font = getAttr(child, ['w:font', 'font']);
        const charHex = getAttr(child, ['w:char', 'char']);
        const mapped = mapWordSymbol(font, charHex);
        if (mapped) {
          pushText(mapped, true);
        }
      } else if (name === 'tab') {
        pushText('    ');
      } else if (name === 'br' || name === 'cr') {
        runsOut.push({ type: 'lineBreak' });
      } else if (name === 'drawing') {
        const imgs = await extractDrawingImages(child);
        for (const img of imgs) runsOut.push(img);
      } else if (name === 'pict') {
        const img = await extractPictOrObjectImage(child);
        if (img) runsOut.push(img);
      } else if (name === 'object') {
        const oleEl = findFirstDescendant(child, 'OLEObject');
        const progId = getAttr(oleEl, ['ProgID', 'progId']);
        const isOleEquation = /equation|mathtype|dsmt/i.test(progId || '') || Boolean(oleEl);
        const img = await extractPictOrObjectImage(child, {
          isOleEquation,
          oleProgId: progId || 'OLE Object',
        });
        if (img) runsOut.push(img);
      } else if (name === 'oMath') {
        formulaCounter++;
        const fId = `formula-${formulaCounter}`;
        const { latex, rawXml } = ommlToLatex(child);
        runsOut.push({
          type: 'math',
          id: fId,
          latex,
          originalOmml: rawXml,
          displayMode: false,
        });
        formulas.push({
          id: fId,
          index: formulaCounter,
          latex,
          originalLatex: latex,
          originalOmml: rawXml,
          displayMode: false,
          contextText: extractContextPreview(runsOut),
          sourceLocation,
          isEdited: false,
        });
      } else if (name === 'AlternateContent') {
        const choiceEl = findDirectChild(child, 'Choice');
        const fallbackEl = findDirectChild(child, 'Fallback');
        let added = false;

        if (choiceEl) {
          const drawingEl = findFirstDescendant(choiceEl, 'drawing');
          if (drawingEl) {
            const imgs = await extractDrawingImages(drawingEl);
            for (const img of imgs) {
              runsOut.push(img);
              added = true;
            }
          }
          if (!added) {
            const pictEl = findFirstDescendant(choiceEl, 'pict');
            if (pictEl) {
              const img = await extractPictOrObjectImage(pictEl);
              if (img) {
                runsOut.push(img);
                added = true;
              }
            }
          }
        }

        if (!added && fallbackEl) {
          const drawingEl = findFirstDescendant(fallbackEl, 'drawing');
          if (drawingEl) {
            const imgs = await extractDrawingImages(drawingEl);
            for (const img of imgs) {
              runsOut.push(img);
              added = true;
            }
          }
          if (!added) {
            const pictEl = findFirstDescendant(fallbackEl, 'pict');
            if (pictEl) {
              const img = await extractPictOrObjectImage(pictEl);
              if (img) {
                runsOut.push(img);
                added = true;
              }
            }
          }
        }

        if (!added && !choiceEl && !fallbackEl) {
          const drawingEl = findFirstDescendant(child, 'drawing');
          if (drawingEl) {
            const imgs = await extractDrawingImages(drawingEl);
            for (const img of imgs) runsOut.push(img);
          }
        }
      }
    }
  }

  async function parseParagraphElement(
    pEl: Element,
    sourceLocation: string
  ): Promise<DocumentBlock[]> {
    const pPr = findDirectChild(pEl, 'pPr');
    const pStyleEl = pPr ? findDirectChild(pPr, 'pStyle') : null;
    const styleId = getAttr(pStyleEl, ['w:val', 'val']);

    const jcEl = pPr ? findDirectChild(pPr, 'jc') : null;
    const jcVal = getAttr(jcEl, ['w:val', 'val']);
    const align: ParagraphBlock['align'] =
      jcVal === 'center'
        ? 'center'
        : jcVal === 'right'
          ? 'right'
          : jcVal === 'both' || jcVal === 'justify'
            ? 'justify'
            : 'left';

    let headingLevel = styleId ? styleHeadingMap.get(styleId) : undefined;
    if (!headingLevel && styleId) {
      const lower = styleId.toLowerCase();
      if (lower.includes('heading1') || lower === 'title' || lower === 'judul1') headingLevel = 1;
      else if (lower.includes('heading2') || lower === 'subtitle' || lower === 'judul2') headingLevel = 2;
      else if (lower.includes('heading3') || lower === 'judul3') headingLevel = 3;
      else if (lower.includes('heading')) headingLevel = 4;
    }

    const numPr = pPr ? findDirectChild(pPr, 'numPr') : null;
    let isList = false;
    let listOrdered = false;
    let listLevel = 0;
    let listMarker = '';

    if (numPr) {
      const numIdEl = findDirectChild(numPr, 'numId');
      const ilvlEl = findDirectChild(numPr, 'ilvl');
      const numId = getAttr(numIdEl, ['w:val', 'val']);
      if (numId && numId !== '0') {
        isList = true;
        listLevel = parseInt(getAttr(ilvlEl, ['w:val', 'val']) || '0', 10) || 0;
        const fmt = numIdToFmt.get(numId) || 'bullet';
        listOrdered = fmt !== 'bullet';
        const key = `${numId}:${listLevel}`;
        const nextCount = (listCounters.get(key) || 0) + 1;
        listCounters.set(key, nextCount);
        listMarker = formatListMarker(listOrdered, fmt, nextCount, listLevel);
      }
    }

    const resultBlocks: DocumentBlock[] = [];
    let currentRuns: InlineRun[] = [];

    const flushRunsAsBlock = () => {
      if (currentRuns.length === 0) return;
      const hasMeaningfulContent = currentRuns.some(
        (r) => r.type !== 'text' || r.text.trim().length > 0
      );
      if (!hasMeaningfulContent && resultBlocks.length > 0) {
        currentRuns = [];
        return;
      }

      blockCounter++;
      if (isList && resultBlocks.length === 0) {
        resultBlocks.push({
          type: 'listItem',
          id: `block-${blockCounter}`,
          ordered: listOrdered,
          level: listLevel,
          marker: listMarker,
          runs: currentRuns,
        });
      } else if (headingLevel && resultBlocks.length === 0) {
        resultBlocks.push({
          type: 'heading',
          id: `block-${blockCounter}`,
          level: headingLevel,
          align,
          runs: currentRuns,
        });
      } else {
        resultBlocks.push({
          type: 'paragraph',
          id: `block-${blockCounter}`,
          align,
          runs: currentRuns,
        });
      }
      currentRuns = [];
    };

    async function walkParagraphChildren(container: Element) {
      for (const child of getChildren(container)) {
        const name = child.localName;
        if (name === 'pPr' || name === 'bookmarkStart' || name === 'bookmarkEnd' || name === 'proofErr') {
          continue;
        }
        if (name === 'r') {
          await parseRunElement(child, currentRuns, sourceLocation);
        } else if (name === 'oMath') {
          formulaCounter++;
          const fId = `formula-${formulaCounter}`;
          const { latex, rawXml } = ommlToLatex(child);
          currentRuns.push({
            type: 'math',
            id: fId,
            latex,
            originalOmml: rawXml,
            displayMode: false,
          });
          formulas.push({
            id: fId,
            index: formulaCounter,
            latex,
            originalLatex: latex,
            originalOmml: rawXml,
            displayMode: false,
            contextText: extractContextPreview(currentRuns),
            sourceLocation,
            isEdited: false,
          });
        } else if (name === 'oMathPara') {
          flushRunsAsBlock();
          formulaCounter++;
          blockCounter++;
          const fId = `formula-${formulaCounter}`;
          const { latex, rawXml } = ommlToLatex(child);
          const mathBlk: MathBlock = {
            type: 'mathBlock',
            id: `block-${blockCounter}`,
            formulaId: fId,
            latex,
            originalOmml: rawXml,
          };
          resultBlocks.push(mathBlk);
          formulas.push({
            id: fId,
            index: formulaCounter,
            latex,
            originalLatex: latex,
            originalOmml: rawXml,
            displayMode: true,
            contextText: `Rumus tampilan (${sourceLocation})`,
            sourceLocation,
            isEdited: false,
          });
        } else if (name === 'hyperlink' || name === 'ins' || name === 'smartTag') {
          await walkParagraphChildren(child);
        } else if (name === 'sdt') {
          const sdtContent = findDirectChild(child, 'sdtContent');
          if (sdtContent) await walkParagraphChildren(sdtContent);
        }
      }
    }

    await walkParagraphChildren(pEl);
    flushRunsAsBlock();

    if (resultBlocks.length === 0) {
      blockCounter++;
      resultBlocks.push({
        type: 'paragraph',
        id: `block-${blockCounter}`,
        align,
        runs: [],
      });
    }

    return resultBlocks;
  }

  async function parseTableElement(tblEl: Element, tableIdx: number): Promise<TableBlock> {
    tableCount++;
    const rows: TableCell[][] = [];
    let hasHeaderRow = false;

    const trEls = getChildren(tblEl).filter((el) => el.localName === 'tr');
    for (let rIdx = 0; rIdx < trEls.length; rIdx++) {
      const tr = trEls[rIdx];
      const trPr = findDirectChild(tr, 'trPr');
      if (rIdx === 0 && trPr && findDirectChild(trPr, 'tblHeader')) {
        hasHeaderRow = true;
      }

      const rowCells: TableCell[] = [];
      const tcEls = getChildren(tr).filter((el) => el.localName === 'tc');
      for (let cIdx = 0; cIdx < tcEls.length; cIdx++) {
        const tc = tcEls[cIdx];
        const tcPr = findDirectChild(tc, 'tcPr');
        const gridSpanEl = tcPr ? findDirectChild(tcPr, 'gridSpan') : null;
        const colSpanVal = parseInt(getAttr(gridSpanEl, ['w:val', 'val']) || '1', 10);

        const cellBlocks: DocumentBlock[] = [];
        const loc = `Tabel ${tableIdx} (B${rIdx + 1}, K${cIdx + 1})`;
        for (const child of getChildren(tc)) {
          if (child.localName === 'p') {
            const pBlocks = await parseParagraphElement(child, loc);
            cellBlocks.push(...pBlocks);
          } else if (child.localName === 'tbl') {
            const nestedTbl = await parseTableElement(child, tableCount + 1);
            cellBlocks.push(nestedTbl);
          }
        }

        rowCells.push({
          blocks: cellBlocks,
          colSpan: colSpanVal > 1 ? colSpanVal : undefined,
        });
      }
      if (rowCells.length > 0) {
        rows.push(rowCells);
      }
    }

    blockCounter++;
    return {
      type: 'table',
      id: `block-${blockCounter}`,
      rows,
      hasHeaderRow,
    };
  }

  const blocks: DocumentBlock[] = [];
  const bodyChildren = getChildren(bodyEl);
  const totalNodes = Math.max(1, bodyChildren.length);
  let pIndex = 0;

  async function processBodyNodes(nodes: Element[]) {
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (i % 15 === 0) {
        const pct = 55 + Math.round((i / totalNodes) * 40);
        onProgress?.({ percent: Math.min(95, pct), stage: 'Merender paragraf, simbol, dan gambar...' });
      }

      if (node.localName === 'p') {
        pIndex++;
        const parsed = await parseParagraphElement(node, `Paragraf ${pIndex}`);
        blocks.push(...parsed);
      } else if (node.localName === 'tbl') {
        const tbl = await parseTableElement(node, tableCount + 1);
        blocks.push(tbl);
      } else if (node.localName === 'sdt') {
        const sdtContent = findDirectChild(node, 'sdtContent');
        if (sdtContent) {
          await processBodyNodes(getChildren(sdtContent));
        }
      }
    }
  }

  await processBodyNodes(bodyChildren);

  onProgress?.({ percent: 100, stage: 'Selesai membaca dokumen.' });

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
      legacyVectors: legacyVectorCount,
    },
  };
}
