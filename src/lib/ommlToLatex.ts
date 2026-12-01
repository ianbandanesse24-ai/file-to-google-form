import { mapWordSymbol, normalizeWordSpecialChars } from './symbolMap';

const UNICODE_TO_LATEX: Record<string, string> = {
  'α': '\\alpha ', 'β': '\\beta ', 'γ': '\\gamma ', 'δ': '\\delta ', 'ε': '\\varepsilon ',
  'ϵ': '\\epsilon ', 'ζ': '\\zeta ', 'η': '\\eta ', 'θ': '\\theta ', 'ϑ': '\\vartheta ',
  'ι': '\\iota ', 'κ': '\\kappa ', 'λ': '\\lambda ', 'μ': '\\mu ', 'ν': '\\nu ',
  'ξ': '\\xi ', 'π': '\\pi ', 'ϖ': '\\varpi ', 'ρ': '\\rho ', 'ϱ': '\\varrho ',
  'σ': '\\sigma ', 'ς': '\\varsigma ', 'τ': '\\tau ', 'υ': '\\upsilon ', 'φ': '\\varphi ',
  'ϕ': '\\phi ', 'χ': '\\chi ', 'ψ': '\\psi ', 'ω': '\\omega ',
  'Γ': '\\Gamma ', 'Δ': '\\Delta ', 'Θ': '\\Theta ', 'Λ': '\\Lambda ', 'Ξ': '\\Xi ',
  'Π': '\\Pi ', 'Σ': '\\Sigma ', 'Υ': '\\Upsilon ', 'Φ': '\\Phi ', 'Ψ': '\\Psi ', 'Ω': '\\Omega ',
  '±': '\\pm ', '∓': '\\mp ', '×': '\\times ', '÷': '\\div ', '⋅': '\\cdot ', '·': '\\cdot ',
  '∗': '*', '−': '-', '≠': '\\neq ', '≈': '\\approx ', '≡': '\\equiv ', '≤': '\\le ', '≥': '\\ge ',
  '≪': '\\ll ', '≫': '\\gg ', '∝': '\\propto ', '∞': '\\infty ', '∂': '\\partial ', '∇': '\\nabla ',
  '∈': '\\in ', '∉': '\\notin ', '∋': '\\ni ', '⊂': '\\subset ', '⊃': '\\supset ',
  '⊆': '\\subseteq ', '⊇': '\\supseteq ', '⊄': '\\not\\subset ', '∪': '\\cup ', '∩': '\\cap ',
  '∅': '\\emptyset ', '∀': '\\forall ', '∃': '\\exists ', '¬': '\\neg ', '∧': '\\land ', '∨': '\\lor ',
  '→': '\\to ', '←': '\\leftarrow ', '↔': '\\leftrightarrow ', '⇒': '\\Rightarrow ', '⇐': '\\Leftarrow ',
  '⇔': '\\Leftrightarrow ', '↦': '\\mapsto ', '⇌': '\\rightleftharpoons ', '∠': '\\angle ',
  '⊥': '\\perp ', '∥': '\\parallel ', '°': '^\\circ ', '′': "'", '″': "''",
  '…': '\\dots ', '⋯': '\\cdots ', '⋮': '\\vdots ', '⋱': '\\ddots ',
  '∴': '\\therefore ', '∵': '\\because ', 'ℵ': '\\aleph ',
  'ℝ': '\\mathbb{R}', 'ℤ': '\\mathbb{Z}', 'ℕ': '\\mathbb{N}', 'ℚ': '\\mathbb{Q}', 'ℂ': '\\mathbb{C}',
  '⟨': '\\langle ', '⟩': '\\rangle ', '⌊': '\\lfloor ', '⌋': '\\rfloor ', '⌈': '\\lceil ', '⌉': '\\rceil ',
  '{': '\\{', '}': '\\}',
};

const KNOWN_FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'coth',
  'log', 'ln', 'lg', 'exp', 'lim', 'limsup', 'liminf',
  'max', 'min', 'sup', 'inf', 'det', 'dim', 'gcd', 'ker', 'deg', 'arg', 'mod', 'Pr',
]);

const NARY_CHAR_MAP: Record<string, string> = {
  '∫': '\\int', '∬': '\\iint', '∭': '\\iiint', '∮': '\\oint',
  '∑': '\\sum', '∏': '\\prod', '∐': '\\coprod', '⋃': '\\bigcup',
  '⋂': '\\bigcap', '⋁': '\\bigvee', '⋀': '\\bigwedge', '⨁': '\\bigoplus', '⨂': '\\bigotimes',
};

const ACCENT_MAP: Record<string, string> = {
  '\u0302': '\\hat', '^': '\\hat', '\u0303': '\\tilde', '~': '\\tilde',
  '\u0304': '\\bar', '¯': '\\bar', '\u0307': '\\dot', '˙': '\\dot',
  '\u0308': '\\ddot', '¨': '\\ddot', '\u20d7': '\\vec', '→': '\\vec',
  '\u20d6': '\\overleftarrow', '\u030c': '\\check', '\u0306': '\\breve',
};

function childElements(node: Element): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];
    if (child.nodeType === 1) out.push(child as Element);
  }
  return out;
}

function findChild(node: Element, localName: string): Element | null {
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];
    if (child.nodeType === 1 && (child as Element).localName === localName) {
      return child as Element;
    }
  }
  return null;
}

function findAllChildren(node: Element, localName: string): Element[] {
  return childElements(node).filter((el) => el.localName === localName);
}

function getValAttr(el: Element | null): string {
  if (!el) return '';
  return el.getAttribute('m:val') || el.getAttribute('val') || el.getAttribute('w:val') || '';
}

function textToLatex(rawText: string, style?: string): string {
  const normalized = normalizeWordSpecialChars(rawText);
  if (!normalized) return '';
  if (style === 'p') {
    const escaped = normalized.replace(/\\/g, '\\textbackslash ').replace(/([#$%&_{}])/g, '\\$1');
    return `\\text{${escaped}}`;
  }
  let out = '';
  for (const ch of normalized) {
    if (UNICODE_TO_LATEX[ch]) out += UNICODE_TO_LATEX[ch];
    else if (ch === '%' || ch === '#' || ch === '$' || ch === '&') out += `\\${ch}`;
    else out += ch;
  }
  if (style === 'b') return `\\mathbf{${out.trim()}}`;
  if (style === 'bi') return `\\boldsymbol{${out.trim()}}`;
  return out;
}

function convertMathRun(runEl: Element): string {
  const rPr = findChild(runEl, 'rPr');
  const styEl = rPr ? findChild(rPr, 'sty') : null;
  const sty = getValAttr(styEl);
  let rawBuffer = '';
  for (const ch of childElements(runEl)) {
    if (ch.localName === 't') rawBuffer += ch.textContent || '';
    else if (ch.localName === 'sym') {
      const font = ch.getAttribute('w:font') || ch.getAttribute('font');
      const charHex = ch.getAttribute('w:char') || ch.getAttribute('char');
      rawBuffer += mapWordSymbol(font, charHex);
    } else if (ch.localName === 'br' || ch.localName === 'cr') {
      rawBuffer += ' ';
    }
  }
  if (!rawBuffer) return '';
  return textToLatex(rawBuffer, sty);
}

function convertSequence(nodes: Element[]): string {
  return nodes.map((n) => convertNode(n)).join('').trim();
}

function convertContainer(el: Element | null): string {
  if (!el) return '';
  return convertSequence(childElements(el));
}

function wrapDelimiter(chr: string, isLeft: boolean): string {
  if (!chr || chr === '' || chr === 'none') return '.';
  if (chr === '{') return '\\{';
  if (chr === '}') return '\\}';
  if (chr === '|') return '|';
  if (chr === '‖' || chr === '||') return '\\|';
  if (chr === '⟨' || chr === '<') return isLeft ? '\\langle' : '\\rangle';
  if (chr === '⟩' || chr === '>') return '\\rangle';
  if (chr === '⌊') return '\\lfloor';
  if (chr === '⌋') return '\\rfloor';
  if (chr === '⌈') return '\\lceil';
  if (chr === '⌉') return '\\rceil';
  return chr;
}

function needsBracesForScript(latex: string): boolean {
  const trimmed = latex.trim();
  if (!trimmed) return true;
  if (trimmed.length === 1 && /^[a-zA-Z0-9]$/.test(trimmed)) return false;
  return true;
}

function wrapBaseForScript(base: string): string {
  const trimmed = base.trim();
  if (!trimmed) return '{}';
  if (/[\^_](\{[^{}]*\}|[a-zA-Z0-9])$/.test(trimmed) || trimmed.includes('^') || trimmed.includes('_')) {
    return `{${trimmed}}`;
  }
  if (/^[a-zA-Z0-9]+$/.test(trimmed) && trimmed.length === 1) return trimmed;
  return `{${trimmed}}`;
}

function convertNode(node: Element): string {
  const name = node.localName;
  switch (name) {
    case 'oMathPara': {
      const maths = findAllChildren(node, 'oMath');
      if (maths.length === 0) return convertSequence(childElements(node));
      if (maths.length === 1) return convertNode(maths[0]);
      const lines = maths.map((m) => convertNode(m)).filter(Boolean);
      return `\\begin{aligned}${lines.join(' \\\\ ')}\\end{aligned}`;
    }
    case 'oMath':
      return convertSequence(childElements(node));
    case 'r':
      return convertMathRun(node);
    case 'e':
    case 'num':
    case 'den':
    case 'sub':
    case 'sup':
    case 'deg':
    case 'lim':
    case 'fName':
      return convertSequence(childElements(node));
    case 'f': {
      const fPr = findChild(node, 'fPr');
      const typeVal = getValAttr(fPr ? findChild(fPr, 'type') : null);
      const num = convertContainer(findChild(node, 'num')) || ' ';
      const den = convertContainer(findChild(node, 'den')) || ' ';
      if (typeVal === 'noBar') return `\\binom{${num}}{${den}}`;
      if (typeVal === 'lin') return `${num} / ${den}`;
      if (typeVal === 'skw') return `{}^{${num}}/{}_{${den}}`;
      return `\\frac{${num}}{${den}}`;
    }
    case 'sSup': {
      const base = wrapBaseForScript(convertContainer(findChild(node, 'e')));
      const sup = convertContainer(findChild(node, 'sup'));
      return `${base}^{${sup}}`;
    }
    case 'sSub': {
      const base = wrapBaseForScript(convertContainer(findChild(node, 'e')));
      const sub = convertContainer(findChild(node, 'sub'));
      return `${base}_{${sub}}`;
    }
    case 'sSubSup': {
      const base = wrapBaseForScript(convertContainer(findChild(node, 'e')));
      const sub = convertContainer(findChild(node, 'sub'));
      const sup = convertContainer(findChild(node, 'sup'));
      return `${base}_{${sub}}^{${sup}}`;
    }
    case 'sPre': {
      const sub = convertContainer(findChild(node, 'sub'));
      const sup = convertContainer(findChild(node, 'sup'));
      const base = convertContainer(findChild(node, 'e'));
      return `{}_{${sub}}^{${sup}}${needsBracesForScript(base) ? `{${base}}` : base}`;
    }
    case 'rad': {
      const radPr = findChild(node, 'radPr');
      const degHide = getValAttr(radPr ? findChild(radPr, 'degHide') : null);
      const deg = convertContainer(findChild(node, 'deg'));
      const expr = convertContainer(findChild(node, 'e'));
      if (deg && degHide !== '1' && degHide !== 'on' && degHide !== 'true') {
        return `\\sqrt[${deg}]{${expr}}`;
      }
      return `\\sqrt{${expr}}`;
    }
    case 'nary': {
      const naryPr = findChild(node, 'naryPr');
      const chr = getValAttr(naryPr ? findChild(naryPr, 'chr') : null) || '∫';
      const subHide = getValAttr(naryPr ? findChild(naryPr, 'subHide') : null);
      const supHide = getValAttr(naryPr ? findChild(naryPr, 'supHide') : null);
      const op = NARY_CHAR_MAP[chr] || '\\int';
      const sub = subHide === '1' ? '' : convertContainer(findChild(node, 'sub'));
      const sup = supHide === '1' ? '' : convertContainer(findChild(node, 'sup'));
      const expr = convertContainer(findChild(node, 'e'));
      let out = op;
      if (sub) out += `_{${sub}}`;
      if (sup) out += `^{${sup}}`;
      if (expr) out += ` ${expr}`;
      return out.trim();
    }
    case 'func': {
      const rawName = convertContainer(findChild(node, 'fName'));
      const expr = convertContainer(findChild(node, 'e'));
      const cleanWord = rawName.replace(/\\text\{([^}]*)\}/g, '$1').trim();
      let fnLatex = rawName;
      if (KNOWN_FUNCTIONS.has(cleanWord)) fnLatex = `\\${cleanWord}`;
      else if (/^[A-Za-z]{2,}$/.test(cleanWord)) fnLatex = `\\operatorname{${cleanWord}}`;
      return expr ? `${fnLatex} ${expr}` : fnLatex;
    }
    case 'limLow': {
      const base = convertContainer(findChild(node, 'e')).trim();
      const lim = convertContainer(findChild(node, 'lim')).trim();
      const plainBase = base.replace(/\\text\{([^}]*)\}/g, '$1').trim();
      if (KNOWN_FUNCTIONS.has(plainBase)) return `\\${plainBase}_{${lim}}`;
      return `\\underset{${lim}}{${base}}`;
    }
    case 'limUpp': {
      const base = convertContainer(findChild(node, 'e')).trim();
      const lim = convertContainer(findChild(node, 'lim')).trim();
      return `\\overset{${lim}}{${base}}`;
    }
    case 'd': {
      const dPr = findChild(node, 'dPr');
      const begChrEl = dPr ? findChild(dPr, 'begChr') : null;
      const endChrEl = dPr ? findChild(dPr, 'endChr') : null;
      const sepChrEl = dPr ? findChild(dPr, 'sepChr') : null;
      const begRaw = begChrEl !== null ? getValAttr(begChrEl) : '(';
      const endRaw = endChrEl !== null ? getValAttr(endChrEl) : ')';
      const sepRaw = sepChrEl ? getValAttr(sepChrEl) : '|';
      const leftDelim = wrapDelimiter(begRaw, true);
      const rightDelim = wrapDelimiter(endRaw, false);
      const sep = sepRaw === '' ? '' : sepRaw === '|' ? ' \\middle| ' : ` ${sepRaw} `;
      const entries = findAllChildren(node, 'e').map((e) => convertContainer(e));
      return `\\left${leftDelim} ${entries.join(sep || ', ')} \\right${rightDelim}`;
    }
    case 'm': {
      const rows = findAllChildren(node, 'mr').map((mr) =>
        findAllChildren(mr, 'e').map((e) => convertContainer(e)).join(' & ')
      );
      return `\\begin{matrix} ${rows.join(' \\\\ ')} \\end{matrix}`;
    }
    case 'eqArr': {
      const lines = findAllChildren(node, 'e').map((e) => convertContainer(e)).filter(Boolean);
      if (lines.length <= 1) return lines[0] || '';
      return `\\begin{aligned} ${lines.join(' \\\\ ')} \\end{aligned}`;
    }
    case 'acc': {
      const accPr = findChild(node, 'accPr');
      const chr = getValAttr(accPr ? findChild(accPr, 'chr') : null) || '\u0302';
      const expr = convertContainer(findChild(node, 'e'));
      return `${ACCENT_MAP[chr] || '\\hat'}{${expr}}`;
    }
    case 'bar': {
      const barPr = findChild(node, 'barPr');
      const pos = getValAttr(barPr ? findChild(barPr, 'pos') : null) || 'top';
      const expr = convertContainer(findChild(node, 'e'));
      return pos === 'bot' ? `\\underline{${expr}}` : `\\overline{${expr}}`;
    }
    case 'groupChr': {
      const gPr = findChild(node, 'groupChrPr');
      const chr = getValAttr(gPr ? findChild(gPr, 'chr') : null);
      const pos = getValAttr(gPr ? findChild(gPr, 'pos') : null) || 'bot';
      const expr = convertContainer(findChild(node, 'e'));
      return chr === '⏞' || chr === '︷' || pos === 'top' ? `\\overbrace{${expr}}` : `\\underbrace{${expr}}`;
    }
    case 'borderBox': {
      const bPr = findChild(node, 'borderBoxPr');
      const hideTop = getValAttr(bPr ? findChild(bPr, 'hideTop') : null) === '1';
      const hideBot = getValAttr(bPr ? findChild(bPr, 'hideBot') : null) === '1';
      const hideLeft = getValAttr(bPr ? findChild(bPr, 'hideLeft') : null) === '1';
      const hideRight = getValAttr(bPr ? findChild(bPr, 'hideRight') : null) === '1';
      const expr = convertContainer(findChild(node, 'e'));
      return !hideTop && !hideBot && !hideLeft && !hideRight ? `\\boxed{${expr}}` : expr;
    }
    case 'box':
    case 'phant':
      return convertContainer(findChild(node, 'e'));
    case 'oMathParaPr':
    case 'fPr':
    case 'sSupPr':
    case 'sSubPr':
    case 'sSubSupPr':
    case 'sPrePr':
    case 'radPr':
    case 'naryPr':
    case 'funcPr':
    case 'limLowPr':
    case 'limUppPr':
    case 'dPr':
    case 'mPr':
    case 'eqArrPr':
    case 'accPr':
    case 'barPr':
    case 'groupChrPr':
    case 'borderBoxPr':
    case 'boxPr':
    case 'phantPr':
    case 'ctrlPr':
    case 'rPr':
      return '';
    default:
      return convertSequence(childElements(node));
  }
}

export function ommlToLatex(ommlElement: Element): { latex: string; rawXml: string } {
  const serializer = new XMLSerializer();
  const rawXml = serializer.serializeToString(ommlElement);
  let latex = convertNode(ommlElement)
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
  if (!latex) latex = '\\text{[rumus kosong]}';
  return { latex, rawXml };
}
