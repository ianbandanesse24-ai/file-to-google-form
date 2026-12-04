import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FileUp,
  FlaskConical,
  Image as ImageIcon,
  ListChecks,
  RotateCcw,
  Search,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { KatexMath } from './components/KatexMath';
import { AiAnalysisModal, AiModalTarget } from './components/AiAnalysisModal';
import { QuizBuilderPanel } from './components/QuizBuilderPanel';
import { parseDocxBuffer, ParseProgress } from './lib/docxParser';
import { parseDocBuffer } from './lib/docParser';
import { parsePdfBuffer } from './lib/pdfParser';
import { exportToHtml, exportToJson, exportToMarkdown } from './lib/exporters';
import { buildSampleDocxBuffer } from './lib/sampleDocx';
import {
  DocumentBlock,
  ImageRun,
  InlineRun,
  ParsedDocument,
  TextRun,
} from './types/document';
import { GeneratedQuiz } from './types/quiz';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerFileDownload(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function App() {
  const [doc, setDoc] = useState<ParsedDocument | null>(null);
  const [parsing, setParsing] = useState(false);
  const [progress, setProgress] = useState<ParseProgress>({ percent: 0, stage: '' });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const [selectedFormulaId, setSelectedFormulaId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedExport, setCopiedExport] = useState<string | null>(null);
  const [formulaFilter, setFormulaFilter] = useState<'all' | 'display' | 'inline'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileTab, setMobileTab] = useState<'preview' | 'formulas'>('preview');
  const [aiTarget, setAiTarget] = useState<AiModalTarget | null>(null);
  const [workspaceView, setWorkspaceView] = useState<'reader' | 'quiz'>('reader');
  const [generatedQuiz, setGeneratedQuiz] = useState<GeneratedQuiz | null>(null);
  const [quizTriggerCount, setQuizTriggerCount] = useState(0);
  const [pdfBase64, setPdfBase64] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formulaCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const formulaMap = useMemo(() => {
    const map = new Map<string, { latex: string; index: number }>();
    if (!doc) return map;
    for (const f of doc.formulas) {
      map.set(f.id, { latex: f.latex, index: f.index });
    }
    return map;
  }, [doc]);

  const filteredFormulas = useMemo(() => {
    if (!doc) return [];
    const q = searchQuery.trim().toLowerCase();
    return doc.formulas.filter((f) => {
      if (formulaFilter === 'display' && !f.displayMode) return false;
      if (formulaFilter === 'inline' && f.displayMode) return false;
      if (!q) return true;
      return (
        f.latex.toLowerCase().includes(q) ||
        f.sourceLocation.toLowerCase().includes(q) ||
        f.contextText.toLowerCase().includes(q)
      );
    });
  }, [doc, formulaFilter, searchQuery]);

  const processBuffer = useCallback(async (buffer: ArrayBuffer, fileName: string) => {
    setParsing(true);
    setErrorMsg(null);
    setSelectedFormulaId(null);
    setGeneratedQuiz(null);
    setPdfBase64(null);
    setWorkspaceView('reader');
    setProgress({ percent: 5, stage: 'Memulai pembacaan dokumen...' });

    try {
      const lower = fileName.toLowerCase();
      const bytes = new Uint8Array(buffer);
      const isPdfMagic =
        bytes.length >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46;

      let parsed: ParsedDocument;
      if (lower.endsWith('.pdf') || isPdfMagic) {
        parsed = await parsePdfBuffer(buffer, fileName, (p) => setProgress(p));
        if (buffer.byteLength <= 12 * 1024 * 1024) {
          setPdfBase64(arrayBufferToBase64(buffer));
        }
      } else if (lower.endsWith('.doc') && !lower.endsWith('.docx')) {
        parsed = await parseDocBuffer(buffer, fileName, (p) => setProgress(p));
      } else {
        parsed = await parseDocxBuffer(buffer, fileName, (p) => setProgress(p));
      }

      setDoc(parsed);
      if (parsed.formulas.length > 0) {
        setSelectedFormulaId(parsed.formulas[0].id);
      }
    } catch (err) {
      setDoc(null);
      setPdfBase64(null);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Terjadi kesalahan yang tidak terduga saat membaca dokumen.'
      );
    } finally {
      setParsing(false);
    }
  }, []);

  const handleFileSelected = useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.docx') && !lower.endsWith('.doc') && !lower.endsWith('.pdf')) {
        setErrorMsg(
          `Format file "${file.name}" tidak didukung. Silakan pilih file Word (.docx, .doc) atau dokumen PDF (.pdf).`
        );
        return;
      }
      const buffer = await file.arrayBuffer();
      await processBuffer(buffer, file.name);
    },
    [processBuffer]
  );

  const handleLoadSample = async () => {
    setErrorMsg(null);
    setParsing(true);
    setProgress({ percent: 10, stage: 'Menyiapkan dokumen contoh .docx...' });
    try {
      const { buffer, fileName } = await buildSampleDocxBuffer();
      await processBuffer(buffer, fileName);
    } catch (err) {
      setParsing(false);
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat dokumen contoh.');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    void handleFileSelected(file);
  };

  const handleSelectFormula = (formulaId: string) => {
    setSelectedFormulaId(formulaId);
    setMobileTab('formulas');
    setTimeout(() => {
      formulaCardRefs.current[formulaId]?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }, 60);
  };

  const handleCopyLatex = async (id: string, latex: string) => {
    await navigator.clipboard.writeText(latex);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const handleUpdateFormulaLatex = (formulaId: string, newLatex: string) => {
    setDoc((prev) => {
      if (!prev) return prev;

      const updateRuns = (runs: InlineRun[]): InlineRun[] =>
        runs.map((r) => (r.type === 'math' && r.id === formulaId ? { ...r, latex: newLatex } : r));

      const updateBlock = (b: DocumentBlock): DocumentBlock => {
        if (b.type === 'mathBlock' && b.formulaId === formulaId) {
          return { ...b, latex: newLatex };
        }
        if (b.type === 'paragraph' || b.type === 'heading' || b.type === 'listItem') {
          return { ...b, runs: updateRuns(b.runs) };
        }
        if (b.type === 'table') {
          return {
            ...b,
            rows: b.rows.map((row) =>
              row.map((cell) => ({
                ...cell,
                blocks: cell.blocks.map(updateBlock),
              }))
            ),
          };
        }
        return b;
      };

      return {
        ...prev,
        blocks: prev.blocks.map(updateBlock),
        formulas: prev.formulas.map((f) =>
          f.id === formulaId
            ? { ...f, latex: newLatex, isEdited: newLatex !== f.originalLatex }
            : f
        ),
      };
    });
  };

  const handleAddTranscribedFormula = (latex: string, sourceLabel: string) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const nextIdx = prev.formulas.length + 1;
      const newId = `formula-ai-${Date.now()}`;
      const nextFormulas = [
        ...prev.formulas,
        {
          id: newId,
          index: nextIdx,
          latex,
          originalLatex: latex,
          originalOmml: '',
          displayMode: true,
          contextText: sourceLabel,
          sourceLocation: sourceLabel,
          isEdited: false,
        },
      ];
      return {
        ...prev,
        formulas: nextFormulas,
        stats: {
          ...prev.stats,
          formulas: nextFormulas.length,
        },
      };
    });
  };

  const handleExport = async (kind: 'md' | 'html' | 'json', mode: 'download' | 'copy') => {
    if (!doc) return;
    const baseName = doc.fileName.replace(/\.(docx?|pdf)$/i, '') || 'dokumen';
    let content = '';
    let ext = '';
    let mime = '';

    if (kind === 'md') {
      content = exportToMarkdown(doc);
      ext = 'md';
      mime = 'text/markdown';
    } else if (kind === 'html') {
      content = exportToHtml(doc);
      ext = 'html';
      mime = 'text/html';
    } else {
      content = exportToJson(doc);
      ext = 'json';
      mime = 'application/json';
    }

    if (mode === 'download') {
      triggerFileDownload(content, `${baseName}.${ext}`, mime);
    } else {
      await navigator.clipboard.writeText(content);
      setCopiedExport(kind);
      setTimeout(() => setCopiedExport(null), 1800);
    }
  };

  const renderTextRun = (run: TextRun, key: string) => {
    let content: React.ReactNode = run.text;
    if (run.superscript) content = <sup>{content}</sup>;
    if (run.subscript) content = <sub>{content}</sub>;
    if (run.strike) content = <s className="text-slate-500">{content}</s>;
    if (run.underline) content = <span className="underline decoration-slate-400 underline-offset-2">{content}</span>;
    if (run.italic) content = <em>{content}</em>;
    if (run.bold) content = <strong className="font-semibold text-slate-950">{content}</strong>;

    return (
      <span key={key} className={run.isSymbol ? 'font-sans' : undefined}>
        {content}
      </span>
    );
  };

  const renderImageRun = (run: ImageRun, key: string, contextText: string) => {
    const styleDims: React.CSSProperties = {};
    if (run.widthPx) styleDims.width = `${Math.min(run.widthPx, 680)}px`;
    if (run.heightPx && !run.widthPx) styleDims.height = `${run.heightPx}px`;

    return (
      <span key={key} className="my-2 inline-flex max-w-full flex-col gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 align-middle font-sans">
        {run.src ? (
          <img
            src={run.src}
            alt={run.alt}
            style={styleDims}
            className="h-auto max-w-full rounded border border-slate-200/80 bg-white object-contain"
          />
        ) : (
          <span className="flex items-center gap-2.5 rounded border border-dashed border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
            <ImageIcon className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>{run.fileName}</strong> — {run.fallbackReason || 'Pratinjau vektor tidak tersedia.'}
            </span>
          </span>
        )}
        <span className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="truncate">
            {run.isOleEquation
              ? `Objek Equation (${run.oleProgId || 'OLE'})`
              : run.isLegacyVector
                ? `Gambar ${run.vectorFormat?.toUpperCase() || 'Vektor'}`
                : run.alt || run.fileName}
            {run.widthPx && run.heightPx ? ` · ${run.widthPx}×${run.heightPx} px` : ''}
          </span>
          <button
            type="button"
            onClick={() =>
              setAiTarget({
                kind: 'image',
                imageId: run.id,
                fileName: run.fileName,
                src: run.src,
                mimeType: run.mimeType,
                alt: run.alt,
                isOleEquation: run.isOleEquation,
                isLegacyVector: run.isLegacyVector,
                vectorFormat: run.vectorFormat,
                contextText,
              })
            }
            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-medium text-blue-700 transition hover:bg-blue-100"
          >
            <Sparkles className="h-3 w-3" />
            Analisis dengan AI
          </button>
        </span>
      </span>
    );
  };

  const renderInlineRuns = (runs: InlineRun[], blockKey: string) => {
    const contextText = runs
      .map((r) => (r.type === 'text' ? r.text : r.type === 'math' ? r.latex : ''))
      .join(' ')
      .slice(0, 180);

    return runs.map((run, idx) => {
      const k = `${blockKey}-r-${idx}`;
      if (run.type === 'lineBreak') return <br key={k} />;
      if (run.type === 'text') return renderTextRun(run, k);
      if (run.type === 'image') return renderImageRun(run, k, contextText);
      if (run.type === 'math') {
        const liveLatex = formulaMap.get(run.id)?.latex ?? run.latex;
        const isSelected = selectedFormulaId === run.id;
        return (
          <span
            key={k}
            className={`group relative mx-0.5 inline-flex items-center gap-1 rounded px-1 py-0.5 transition ${
              isSelected
                ? 'bg-blue-50 ring-1 ring-blue-400'
                : 'hover:bg-slate-100'
            }`}
          >
            <button
              type="button"
              onClick={() => handleSelectFormula(run.id)}
              className="cursor-pointer text-left"
              title="Klik untuk edit / analisis rumus ini"
            >
              <KatexMath latex={liveLatex} displayMode={false} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleCopyLatex(run.id, liveLatex);
              }}
              className="hidden rounded border border-slate-200 bg-white px-1 py-0.5 font-sans text-[10px] font-medium text-slate-600 shadow-xs hover:text-blue-700 group-hover:inline-flex"
              title="Salin LaTeX"
            >
              {copiedId === run.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            </button>
          </span>
        );
      }
      return null;
    });
  };

  const renderBlock = (block: DocumentBlock): React.ReactNode => {
    if (block.type === 'heading') {
      const alignClass =
        block.align === 'center'
          ? 'text-center'
          : block.align === 'right'
            ? 'text-right'
            : 'text-left';
      const level = block.level || 1;
      const sizeClass =
        level === 1
          ? 'mt-2 mb-4 text-2xl font-bold tracking-tight text-slate-950 font-sans border-b border-slate-200 pb-2.5'
          : level === 2
            ? 'mt-6 mb-2.5 text-lg font-semibold text-slate-900 font-sans'
            : level === 3
              ? 'mt-4 mb-2 text-base font-semibold text-slate-800 font-sans'
              : 'mt-3 mb-1.5 text-sm font-semibold text-slate-800 font-sans';

      return (
        <div key={block.id} className={`${sizeClass} ${alignClass}`}>
          {renderInlineRuns(block.runs, block.id)}
        </div>
      );
    }

    if (block.type === 'paragraph') {
      if (block.runs.length === 0) {
        return <div key={block.id} className="h-3" />;
      }
      const alignClass =
        block.align === 'center'
          ? 'text-center'
          : block.align === 'right'
            ? 'text-right'
            : block.align === 'justify'
              ? 'text-justify'
              : 'text-left';
      return (
        <p key={block.id} className={`my-2.5 text-[15.5px] leading-[1.75] text-slate-800 ${alignClass}`}>
          {renderInlineRuns(block.runs, block.id)}
        </p>
      );
    }

    if (block.type === 'listItem') {
      return (
        <div
          key={block.id}
          style={{ paddingLeft: `${(block.level || 0) * 20}px` }}
          className="my-1.5 flex items-baseline gap-2.5 text-[15.5px] leading-[1.7] text-slate-800"
        >
          <span className="min-w-[1.25rem] shrink-0 font-sans text-sm font-semibold text-slate-600">
            {block.marker}
          </span>
          <div className="min-w-0 flex-1">{renderInlineRuns(block.runs, block.id)}</div>
        </div>
      );
    }

    if (block.type === 'mathBlock') {
      const liveLatex = formulaMap.get(block.formulaId)?.latex ?? block.latex;
      const formulaIdx = formulaMap.get(block.formulaId)?.index ?? 0;
      const isSelected = selectedFormulaId === block.formulaId;

      return (
        <div
          key={block.id}
          onClick={() => handleSelectFormula(block.formulaId)}
          className={`group relative my-3.5 cursor-pointer rounded-lg border px-4 py-3 transition ${
            isSelected
              ? 'border-blue-400 bg-blue-50/40'
              : 'border-transparent hover:border-slate-200 hover:bg-slate-50/70'
          }`}
        >
          <KatexMath latex={liveLatex} displayMode={true} />
          <div className="mt-2 flex items-center justify-end gap-2 font-sans opacity-85 transition sm:opacity-0 sm:group-hover:opacity-100">
            <span className="font-mono text-[11px] text-slate-400">#{formulaIdx}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleCopyLatex(block.formulaId, liveLatex);
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
            >
              {copiedId === block.formulaId ? (
                <Check className="h-3 w-3 text-emerald-600" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {copiedId === block.formulaId ? 'Tersalin' : 'Salin LaTeX'}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setAiTarget({
                  kind: 'formula',
                  formulaId: block.formulaId,
                  formulaIndex: formulaIdx,
                  latex: liveLatex,
                  displayMode: true,
                  contextText: 'Rumus tampilan dokumen',
                });
              }}
              className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
            >
              <Sparkles className="h-3 w-3" />
              Analisis AI
            </button>
          </div>
        </div>
      );
    }

    if (block.type === 'table') {
      return (
        <div key={block.id} className="my-4 overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full border-collapse text-left text-sm">
            <tbody>
              {block.rows.map((row, rIdx) => {
                const isHeader = rIdx === 0 && block.hasHeaderRow;
                return (
                  <tr
                    key={`${block.id}-row-${rIdx}`}
                    className={isHeader ? 'bg-slate-50 font-semibold text-slate-900' : 'border-t border-slate-200'}
                  >
                    {row.map((cell, cIdx) => {
                      const Tag = isHeader ? 'th' : 'td';
                      return (
                        <Tag
                          key={`${block.id}-cell-${rIdx}-${cIdx}`}
                          colSpan={cell.colSpan}
                          className="border-r border-slate-200 px-3 py-2 align-top last:border-r-0"
                        >
                          {cell.blocks.map((cb) => renderBlock(cb))}
                        </Tag>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    return null;
  };

  return (
    <div
      className="flex min-h-screen flex-col bg-[#F4F5F7] text-slate-900"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Top Bar — Elite Modern 3-Zone Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-6 sm:px-10">
          <div className="flex items-center gap-3 shrink-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shadow-xs">
              <span className="font-serif text-lg font-bold italic">∑</span>
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-slate-900">
                SMART DOC
              </span>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            <span className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">Parser OMML</span>
            <span className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">KaTeX Math</span>
            <span className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">AI Vision</span>
            <span className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">Google Apps Script</span>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".docx,.doc,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword,application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                void handleFileSelected(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={handleLoadSample}
              disabled={parsing}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <FlaskConical className="h-3.5 w-3.5 text-blue-600" />
              Dokumen Contoh
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={parsing}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
            >
              <FileUp className="h-3.5 w-3.5" />
              Pilih File
            </button>
          </div>
        </div>
      </header>

      {/* Progress Bar */}
      {parsing && (
        <div className="border-b border-blue-200 bg-blue-50/90 px-4 py-2.5 sm:px-6">
          <div className="mx-auto flex max-w-[1440px] flex-col gap-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-blue-900">
              <span>{progress.stage || 'Memproses dokumen...'}</span>
              <span className="font-mono tabular-nums">{progress.percent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-200">
              <div
                className="h-full bg-blue-600 transition-all duration-200"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Error Alert */}
      {errorMsg && (
        <div className="mx-auto mt-4 w-full max-w-[1440px] px-4 sm:px-6">
          <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
            <div className="flex-1">
              <p className="font-semibold">Gagal Membaca Dokumen</p>
              <p className="mt-0.5 text-xs leading-relaxed text-red-800">{errorMsg}</p>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-4 py-5 sm:px-6">
        {!doc ? (
          /* Empty State & Dropzone */
          <div className="flex flex-1 items-center justify-center py-12">
            <div
              onClick={() => fileInputRef.current?.click()}
              className={`flex w-full max-w-2xl cursor-pointer flex-col items-center rounded-2xl border border-slate-200/90 bg-white px-8 py-16 text-center shadow-xs transition hover:border-slate-300 hover:shadow-md ${
                isDragging ? 'border-blue-500 bg-blue-50/30' : ''
              }`}
            >
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-900 text-white shadow-sm">
                <UploadCloud className="h-8 w-8" />
              </div>
              <h2 className="mt-6 text-xl font-bold tracking-tight text-slate-900">
                Unggah Dokumen Word (.docx, .doc) atau PDF
              </h2>
              <p className="mt-2.5 max-w-md text-sm leading-relaxed text-slate-600">
                Sistem membaca rumus OMML, simbol, tabel, serta mengekstrak gambar utama soal secara otomatis untuk dikonversi menjadi kuis Google Apps Script siap pakai.
              </p>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-xs transition hover:bg-slate-800"
                >
                  <FileUp className="h-4 w-4" />
                  Pilih File Dokumen
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleLoadSample();
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <FlaskConical className="h-4 w-4 text-blue-600" />
                  Muat Dokumen Contoh
                </button>
              </div>

              <div className="mt-10 grid w-full grid-cols-2 gap-4 border-t border-slate-100 pt-8 text-left text-xs text-slate-500 sm:grid-cols-4">
                <div>
                  <span className="block font-semibold text-slate-800 mb-0.5">Rumus OMML</span>
                  Konversi KaTeX presisi tinggi.
                </div>
                <div>
                  <span className="block font-semibold text-slate-800 mb-0.5">Simbol &amp; Tabel</span>
                  Dukungan font khusus &amp; matriks.
                </div>
                <div>
                  <span className="block font-semibold text-slate-800 mb-0.5">Gambar Otomatis</span>
                  Deteksi &amp; crop gambar utama.
                </div>
                <div>
                  <span className="block font-semibold text-slate-800 mb-0.5">Apps Script</span>
                  Salin &amp; jalankan di Google Forms.
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Workspace Two-Panel Layout */
          <div className="flex flex-1 flex-col gap-4">
            {/* Document Summary & Export Bar */}
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 lg:flex-row lg:items-center">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-blue-600" />
                  <span className="truncate text-sm font-semibold text-slate-900">
                    {doc.fileName}
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    ({formatBytes(doc.fileSize)})
                  </span>
                </div>
                <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                  {doc.stats.formulas} Rumus · {doc.stats.symbols} Simbol · {doc.stats.images} Gambar · {doc.stats.tables} Tabel
                  {doc.stats.legacyVectors > 0 ? ` · ${doc.stats.legacyVectors} Vektor WMF/EMF` : ''}
                </p>
              </div>

              {/* Export & Quiz Actions */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setWorkspaceView('quiz');
                    if (!generatedQuiz) {
                      setQuizTriggerCount((c) => c + 1);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    workspaceView === 'quiz'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  <ListChecks className="h-3.5 w-3.5" />
                  {generatedQuiz ? 'Buka Kuis & Kode Script' : 'Jadikan Kuis Soal'}
                </button>
                <span className="mx-1 hidden h-4 w-px bg-slate-200 sm:inline-block" />
                <span className="mr-0.5 text-xs font-medium text-slate-500">Ekspor:</span>
                <button
                  type="button"
                  onClick={() => void handleExport('md', 'download')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                  title="Unduh Markdown dengan $...$ dan $$...$$"
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" />
                  Markdown (.md)
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('md', 'copy')}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                  title="Salin Markdown ke Clipboard"
                >
                  {copiedExport === 'md' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-slate-400" />
                  )}
                  Salin MD
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('html', 'download')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                  title="Unduh HTML mandiri dengan KaTeX"
                >
                  <FileCode2 className="h-3.5 w-3.5 text-slate-500" />
                  HTML
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport('json', 'download')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                  title="Unduh JSON terstruktur"
                >
                  <FileJson className="h-3.5 w-3.5 text-slate-500" />
                  JSON
                </button>
              </div>
            </div>

            {workspaceView === 'quiz' ? (
              <QuizBuilderPanel
                doc={doc}
                pdfBase64={pdfBase64}
                quiz={generatedQuiz}
                onQuizChange={setGeneratedQuiz}
                autoTriggerCount={quizTriggerCount}
                onBackToReader={() => setWorkspaceView('reader')}
              />
            ) : (
              <>
                {/* Mobile Tab Switcher */}
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-white p-1 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileTab('preview')}
                className={`rounded-md py-1.5 text-xs font-semibold transition ${
                  mobileTab === 'preview'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Pratinjau Dokumen
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('formulas')}
                className={`rounded-md py-1.5 text-xs font-semibold transition ${
                  mobileTab === 'formulas'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                Daftar Rumus ({doc.formulas.length})
              </button>
            </div>

            {/* Two-Panel Workspace */}
            <div className="grid flex-1 grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Panel Kiri: Pratinjau Dokumen */}
              <section
                className={`${
                  mobileTab === 'preview' ? 'block' : 'hidden'
                } lg:col-span-7 lg:block`}
              >
                <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
                  <div className="flex items-center justify-between border-b border-slate-100 px-5 py-2.5">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Pratinjau Dokumen
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Klik rumus untuk menyunting di panel kanan
                    </span>
                  </div>
                  <article className="doc-paper thin-scrollbar max-h-[calc(100vh-250px)] overflow-y-auto px-6 py-7 sm:px-10">
                    {doc.blocks.length === 0 ? (
                      <p className="text-sm text-slate-500">Dokumen tidak memiliki konten teks atau rumus.</p>
                    ) : (
                      doc.blocks.map((block) => renderBlock(block))
                    )}
                  </article>
                </div>
              </section>

              {/* Panel Kanan: Daftar Semua Rumus */}
              <aside
                className={`${
                  mobileTab === 'formulas' ? 'flex' : 'hidden'
                } flex-col rounded-xl border border-slate-200 bg-white lg:col-span-5 lg:flex`}
              >
                <div className="border-b border-slate-200 p-3.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                      Daftar Rumus ({filteredFormulas.length})
                    </h2>
                    <div className="flex items-center gap-1 text-[11px]">
                      {(
                        [
                          { id: 'all', label: 'Semua' },
                          { id: 'display', label: 'Blok' },
                          { id: 'inline', label: 'Sebaris' },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setFormulaFilter(tab.id)}
                          className={`rounded px-2 py-1 font-medium transition ${
                            formulaFilter === tab.id
                              ? 'bg-blue-50 text-blue-700'
                              : 'text-slate-500 hover:bg-slate-100'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative mt-2.5">
                    <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari LaTeX, lokasi, atau teks sekitar..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="thin-scrollbar flex max-h-[calc(100vh-330px)] flex-1 flex-col divide-y divide-slate-200 overflow-y-auto">
                  {filteredFormulas.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      {doc.formulas.length === 0
                        ? 'Tidak ada rumus OMML yang ditemukan pada dokumen ini. Jika dokumen memakai gambar rumus atau Equation 3.0 lama, klik "Analisis dengan AI" pada gambarnya di pratinjau kiri.'
                        : 'Tidak ada rumus yang cocok dengan pencarian Anda.'}
                    </div>
                  ) : (
                    filteredFormulas.map((formula) => {
                      const isSelected = selectedFormulaId === formula.id;
                      return (
                        <div
                          key={formula.id}
                          ref={(el) => {
                            formulaCardRefs.current[formula.id] = el;
                          }}
                          onClick={() => setSelectedFormulaId(formula.id)}
                          className={`p-3.5 transition ${
                            isSelected ? 'bg-blue-50/40' : 'hover:bg-slate-50/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono font-semibold text-blue-700">
                                #{formula.index}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="font-medium text-slate-700">
                                {formula.displayMode ? 'Tampilan ($$)' : 'Sebaris ($)'}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="truncate text-slate-500">
                                {formula.sourceLocation}
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {formula.isEdited && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleUpdateFormulaLatex(formula.id, formula.originalLatex);
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50"
                                  title="Kembalikan ke hasil parsing asli"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Reset
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleCopyLatex(formula.id, formula.latex);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {copiedId === formula.id ? (
                                  <Check className="h-3 w-3 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                {copiedId === formula.id ? 'Tersalin' : 'Salin LaTeX'}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAiTarget({
                                    kind: 'formula',
                                    formulaId: formula.id,
                                    formulaIndex: formula.index,
                                    latex: formula.latex,
                                    displayMode: formula.displayMode,
                                    contextText: formula.contextText,
                                  });
                                }}
                                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
                              >
                                <Sparkles className="h-3 w-3" />
                                AI
                              </button>
                            </div>
                          </div>

                          {/* Pratinjau KaTeX langsung */}
                          <div className="mt-2.5 overflow-x-auto rounded-md border border-slate-200 bg-white px-3 py-2.5">
                            <KatexMath latex={formula.latex} displayMode={true} />
                          </div>

                          {/* Input LaTeX yang bisa diedit */}
                          <textarea
                            value={formula.latex}
                            onChange={(e) => handleUpdateFormulaLatex(formula.id, e.target.value)}
                            rows={2}
                            aria-label={`Edit LaTeX Rumus ${formula.index}`}
                            className="mt-2 w-full rounded-md border border-slate-200 bg-slate-50 p-2 font-mono text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
                          />
                        </div>
                      );
                    })
                  )}
                </div>
              </aside>
            </div>
              </>
            )}
          </div>
        )}
      </main>

      <AiAnalysisModal
        target={aiTarget}
        onClose={() => setAiTarget(null)}
        onApplyLatexToFormula={handleUpdateFormulaLatex}
        onAddTranscribedFormula={handleAddTranscribedFormula}
      />
    </div>
  );
}

export default App;
