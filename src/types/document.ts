export interface TextRun {
  type: 'text';
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  superscript?: boolean;
  subscript?: boolean;
  isSymbol?: boolean;
}

export interface MathRun {
  type: 'math';
  id: string;
  latex: string;
  originalOmml: string;
  displayMode: false;
}

export interface ImageRun {
  type: 'image';
  id: string;
  src: string | null;
  mimeType: string;
  fileName: string;
  widthPx?: number;
  heightPx?: number;
  alt: string;
  isLegacyVector: boolean;
  vectorFormat?: 'wmf' | 'emf';
  isOleEquation?: boolean;
  oleProgId?: string;
  fallbackReason?: string;
}

export interface LineBreakRun {
  type: 'lineBreak';
}

export type InlineRun = TextRun | MathRun | ImageRun | LineBreakRun;

export interface ParagraphBlock {
  type: 'paragraph' | 'heading';
  id: string;
  level?: 1 | 2 | 3 | 4;
  align?: 'left' | 'center' | 'right' | 'justify';
  runs: InlineRun[];
}

export interface ListItemBlock {
  type: 'listItem';
  id: string;
  ordered: boolean;
  level: number;
  marker: string;
  runs: InlineRun[];
}

export interface MathBlock {
  type: 'mathBlock';
  id: string;
  formulaId: string;
  latex: string;
  originalOmml: string;
}

export interface TableCell {
  blocks: DocumentBlock[];
  colSpan?: number;
}

export interface TableBlock {
  type: 'table';
  id: string;
  rows: TableCell[][];
  hasHeaderRow: boolean;
}

export type DocumentBlock =
  | ParagraphBlock
  | ListItemBlock
  | MathBlock
  | TableBlock;

export interface ExtractedFormula {
  id: string;
  index: number;
  latex: string;
  originalLatex: string;
  originalOmml: string;
  displayMode: boolean;
  contextText: string;
  sourceLocation: string;
  isEdited: boolean;
}

export interface DocumentStats {
  formulas: number;
  symbols: number;
  images: number;
  tables: number;
  legacyVectors: number;
}

export interface ParsedDocument {
  fileName: string;
  fileSize: number;
  blocks: DocumentBlock[];
  formulas: ExtractedFormula[];
  stats: DocumentStats;
}
