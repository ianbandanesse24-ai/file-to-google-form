// Konversi LaTeX / simbol matematika menjadi teks Unicode rapi (tanpa sintaks LaTeX) untuk Google Form & Apps Script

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

export function latexToUnicode(input: string): string {
  if (!input) return '';
  let s = input;

  // Hapus pembungkus LaTeX jika ada
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, '$1');
  s = s.replace(/\$([^$]+?)\$/g, '$1');
  s = s.replace(/\\\[|\\\]|\\\(|\\\)/g, '');
  s = s.replace(/\\left|\\right/g, '');

  // Matriks & eqArr sederhana menjadi format baris terbaca
  s = s.replace(/\\begin\{(?:matrix|pmatrix|bmatrix|vmatrix|aligned|cases)\}([\s\S]*?)\\end\{(?:matrix|pmatrix|bmatrix|vmatrix|aligned|cases)\}/g, (_m, body) => {
    return String(body)
      .replace(/\\\\/g, ' ; ')
      .replace(/&/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  });

  // Pecahan umum & bertingkat
  s = s.replace(/\\d?frac\{1\}\{2\}/g, '½');
  s = s.replace(/\\d?frac\{1\}\{3\}/g, '⅓');
  s = s.replace(/\\d?frac\{2\}\{3\}/g, '⅔');
  s = s.replace(/\\d?frac\{1\}\{4\}/g, '¼');
  s = s.replace(/\\d?frac\{3\}\{4\}/g, '¾');
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, a, b) => {
      const cleanA = String(a).trim();
      const cleanB = String(b).trim();
      const wrapA = /[+\-\s]/.test(cleanA) ? `(${cleanA})` : cleanA;
      const wrapB = /[+\-\s]/.test(cleanB) ? `(${cleanB})` : cleanB;
      return `${wrapA}/${wrapB}`;
    });
  }

  // Akar
  s = s.replace(/\\sqrt\[3\]\{([^{}]+)\}/g, '∛($1)');
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, (_m, inner) => {
    const t = String(inner).trim();
    return t.length === 1 ? `√${t}` : `√(${t})`;
  });

  // Simbol dan fungsi umum
  const replacements: Array<[RegExp, string]> = [
    [/\\text\{([^{}]*)\}/g, '$1'],
    [/\\mathrm\{([^{}]*)\}/g, '$1'],
    [/\\mathbf\{([^{}]*)\}/g, '$1'],
    [/\\operatorname\{([^{}]*)\}/g, '$1'],
    [/\\times/g, '×'],
    [/\\cdot/g, '·'],
    [/\\div/g, '÷'],
    [/\\pm/g, '±'],
    [/\\mp/g, '∓'],
    [/\\neq|\\ne(?![a-z])/g, '≠'],
    [/\\approx/g, '≈'],
    [/\\equiv/g, '≡'],
    [/\\leq|\\le(?![a-z])/g, '≤'],
    [/\\geq|\\ge(?![a-z])/g, '≥'],
    [/\\infty/g, '∞'],
    [/\\pi(?![a-z])/g, 'π'],
    [/\\theta/g, 'θ'],
    [/\\vartheta/g, 'ϑ'],
    [/\\alpha/g, 'α'],
    [/\\beta/g, 'β'],
    [/\\gamma/g, 'γ'],
    [/\\delta/g, 'δ'],
    [/\\varepsilon|\\epsilon/g, 'ε'],
    [/\\lambda/g, 'λ'],
    [/\\mu(?![a-z])/g, 'μ'],
    [/\\sigma/g, 'σ'],
    [/\\omega/g, 'ω'],
    [/\\Delta/g, 'Δ'],
    [/\\Sigma|\\sum/g, 'Σ'],
    [/\\prod/g, 'Π'],
    [/\\int/g, '∫'],
    [/\\partial/g, '∂'],
    [/\\nabla/g, '∇'],
    [/\\in(?![a-z])/g, '∈'],
    [/\\notin/g, '∉'],
    [/\\subset/g, '⊂'],
    [/\\cup/g, '∪'],
    [/\\cap/g, '∩'],
    [/\\rightarrow|\\to(?![a-z])/g, '→'],
    [/\\leftarrow/g, '←'],
    [/\\Rightarrow/g, '⇒'],
    [/\\Leftrightarrow/g, '⇔'],
    [/\\rightleftharpoons/g, '⇌'],
    [/\\forall/g, '∀'],
    [/\\exists/g, '∃'],
    [/\^\\circ|\\circ/g, '°'],
    [/\\Omega/g, 'Ω'],
    [/\\(sin|cos|tan|cot|sec|csc|log|ln|lim|max|min)\b/g, '$1'],
    [/\\([{}])/g, '$1'],
  ];

  for (const [regex, rep] of replacements) {
    s = s.replace(regex, rep);
  }

  // Pangkat & indeks
  s = s.replace(/\^\{([^{}]+)\}/g, (_m, g1) => toSuperscript(g1));
  s = s.replace(/\^([0-9n+-])/g, (_m, g1) => toSuperscript(g1));
  s = s.replace(/_\{([^{}]+)\}/g, (_m, g1) => toSubscript(g1));
  s = s.replace(/_([0-9a-z])/g, (_m, g1) => toSubscript(g1));

  // Bersihkan spasi berlebih
  return s.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}
