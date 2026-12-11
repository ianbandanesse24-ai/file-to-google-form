import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Calculator,
  Check,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FileUp,
  FlaskConical,
  FolderOpen,
  Home,
  Image as ImageIcon,
  Layers,
  ListChecks,
  MapPin,
  MessageSquare,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Table,
  UploadCloud,
  User,
  Zap,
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
  const [aiTarget, setAiTarget] = useState<AiModalTarget | null>(null);
  const [activeNav, setActiveNav] = useState<'dashboard' | 'reader' | 'quiz' | 'formulas' | 'utility'>('dashboard');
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
    setActiveNav('reader');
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
    setActiveNav('formulas');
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
    if (run.strike) content = <s className="text-slate-400">{content}</s>;
    if (run.underline) content = <span className="underline decoration-blue-500 underline-offset-2">{content}</span>;
    if (run.italic) content = <em>{content}</em>;
    if (run.bold) content = <strong className="font-semibold text-slate-900">{content}</strong>;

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
      <span key={key} className="my-3 inline-flex max-w-full flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-2xs align-middle font-sans">
        {run.src ? (
          <img
            src={run.src}
            alt={run.alt}
            style={styleDims}
            className="h-auto max-w-full rounded border border-slate-100 bg-slate-50 object-contain mx-auto"
          />
        ) : (
          <span className="flex items-center gap-2.5 rounded border border-dashed border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
            <ImageIcon className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>{run.fileName}</strong> — {run.fallbackReason || 'Pratinjau vektor tidak tersedia.'}
            </span>
          </span>
        )}
        <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-1 border-t border-slate-100">
          <span className="truncate font-medium text-slate-700">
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
            className="inline-flex items-center gap-1.5 rounded bg-blue-50 px-2.5 py-1 font-semibold text-blue-700 transition hover:bg-blue-100"
          >
            <Sparkles className="h-3.5 w-3.5 text-blue-600" />
            Analisis AI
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
            className={`group relative mx-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition ${
              isSelected
                ? 'bg-blue-50 ring-2 ring-blue-500'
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
              className="hidden rounded border border-slate-200 bg-white px-1.5 py-0.5 font-sans text-[11px] font-medium text-slate-600 shadow-xs hover:text-blue-600 group-hover:inline-flex"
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
          ? 'mt-4 mb-4 text-2xl font-bold tracking-tight text-slate-900 font-sans border-b border-slate-200 pb-2.5'
          : level === 2
            ? 'mt-6 mb-3 text-lg font-semibold text-slate-900 font-sans'
            : level === 3
              ? 'mt-5 mb-2 text-base font-semibold text-slate-800 font-sans'
              : 'mt-4 mb-2 text-sm font-semibold text-slate-800 font-sans';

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
        <p key={block.id} className={`my-3 text-[15.5px] leading-[1.75] text-slate-700 ${alignClass}`}>
          {renderInlineRuns(block.runs, block.id)}
        </p>
      );
    }

    if (block.type === 'listItem') {
      return (
        <div
          key={block.id}
          style={{ paddingLeft: `${(block.level || 0) * 20}px` }}
          className="my-2 flex items-baseline gap-2.5 text-[15.5px] leading-[1.7] text-slate-700"
        >
          <span className="min-w-[1.25rem] shrink-0 font-sans font-bold text-blue-600">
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
          className={`group relative my-4 cursor-pointer rounded-xl border px-4 py-3 transition ${
            isSelected
              ? 'border-blue-500 bg-blue-50/50 shadow-xs'
              : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm'
          }`}
        >
          <KatexMath latex={liveLatex} displayMode={true} />
          <div className="mt-2.5 flex items-center justify-end gap-2 font-sans opacity-85 transition sm:opacity-0 sm:group-hover:opacity-100">
            <span className="font-mono text-xs text-slate-400">#{formulaIdx}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleCopyLatex(block.formulaId, liveLatex);
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-2xs"
            >
              {copiedId === block.formulaId ? (
                <Check className="h-3 w-3 text-emerald-600" />
              ) : (
                <Copy className="h-3 w-3 text-slate-400" />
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
              className="inline-flex items-center gap-1 rounded bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 shadow-2xs"
            >
              <Sparkles className="h-3 w-3 text-blue-600" />
              Analisis AI
            </button>
          </div>
        </div>
      );
    }

    if (block.type === 'table') {
      return (
        <div key={block.id} className="my-4 overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
          <table className="w-full border-collapse text-left text-sm">
            <tbody>
              {block.rows.map((row, rIdx) => {
                const isHeader = rIdx === 0 && block.hasHeaderRow;
                return (
                  <tr
                    key={`${block.id}-row-${rIdx}`}
                    className={isHeader ? 'bg-slate-100 font-semibold text-slate-900' : 'border-t border-slate-200'}
                  >
                    {row.map((cell, cIdx) => {
                      const Tag = isHeader ? 'th' : 'td';
                      return (
                        <Tag
                          key={`${block.id}-cell-${rIdx}-${cIdx}`}
                          colSpan={cell.colSpan}
                          className="border-r border-slate-200 px-3 py-2.5 align-top last:border-r-0"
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
      className="flex min-h-screen flex-col lg:flex-row bg-[#ECF0F1] text-slate-900 font-sans"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Left Dark Blue Sidebar (Cascade Admin Template Style) */}
      <aside className="w-full lg:w-60 bg-[#2C3E50] text-[#BDC3C7] flex lg:flex-col justify-between shrink-0 z-40 shadow-lg">
        <div className="flex flex-col w-full">
          <div className="flex items-center gap-3 px-6 py-5 bg-[#1A252F] text-white">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500 font-serif font-bold text-white shadow">
              ∑
            </div>
            <span className="text-lg font-bold tracking-wider uppercase">Cascade</span>
          </div>

          <nav className="hidden lg:flex flex-col py-2 divide-y divide-white/5 text-sm font-medium">
            {[
              { id: 'dashboard', label: 'Dashboard', icon: Home, count: null },
              { id: 'reader', label: 'Front End Reader', icon: BookOpen, count: null },
              { id: 'quiz', label: 'Quiz Forms', icon: ListChecks, count: '100 pts' },
              { id: 'formulas', label: 'UI Elements', icon: Layers, count: doc ? doc.formulas.length : 0 },
              { id: 'utility', label: 'Tables & Export', icon: Table, count: null },
            ].map((nav) => {
              const Icon = nav.icon;
              const isActive = activeNav === nav.id;
              return (
                <button
                  key={nav.id}
                  type="button"
                  onClick={() => setActiveNav(nav.id as any)}
                  className={`flex items-center justify-between px-6 py-3.5 transition ${
                    isActive
                      ? 'bg-[#1ABC9C] text-white font-semibold'
                      : 'hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Icon className="h-4 w-4" />
                    <span>{nav.label}</span>
                  </div>
                  {nav.count !== null && (
                    <span className="rounded bg-black/20 px-2 py-0.5 text-xs font-mono">{nav.count}</span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block p-4 bg-[#1A252F] text-xs text-slate-400 text-center">
          SMART DOC v3.5 · Ready
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0">
        {/* Top Navbar Header */}
        <header className="sticky top-0 z-30 bg-[#2C3E50] text-white shadow-md">
          <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-6 px-6 sm:px-8">
            <div className="flex items-center gap-3 text-xs text-[#BDC3C7]">
              <span>Dashboard</span>
              <span>/</span>
              <span>Template</span>
              <span>/</span>
              <span className="text-white font-semibold">Document Studio</span>
            </div>

            <div className="hidden md:flex items-center flex-1 max-w-sm mx-6">
              <div className="relative w-full">
                <Search className="absolute top-2.5 left-3.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search through site..."
                  className="w-full rounded bg-[#1A252F] py-2 pr-4 pl-10 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
                />
              </div>
            </div>

            <div className="flex items-center gap-4 shrink-0">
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
                className="inline-flex items-center gap-1.5 rounded bg-[#1ABC9C] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#16A085] disabled:opacity-50"
              >
                <FlaskConical className="h-3.5 w-3.5" />
                Contoh
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsing}
                className="inline-flex items-center gap-1.5 rounded bg-[#3498DB] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#2980B9] disabled:opacity-50"
              >
                <FileUp className="h-3.5 w-3.5" />
                Unggah File
              </button>

              <div className="flex items-center gap-2 border-l border-white/10 pl-4 text-xs font-medium">
                <div className="h-8 w-8 rounded-full bg-slate-600 overflow-hidden flex items-center justify-center text-white">
                  <User className="h-4 w-4" />
                </div>
                <span className="hidden sm:inline">Vijay Kumar</span>
              </div>
            </div>
          </div>
        </header>

        {/* Progress Bar */}
        {parsing && (
          <div className="border-b border-blue-200 bg-blue-50/90 px-6 py-3">
            <div className="mx-auto flex max-w-[1600px] flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                <span>{progress.stage || 'Memproses dokumen...'}</span>
                <span className="font-mono tabular-nums">{progress.percent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-blue-200">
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
          <div className="mx-auto mt-6 w-full max-w-[1600px] px-6">
            <div className="flex items-start gap-3 rounded border border-red-200 bg-red-50 p-4 text-sm text-red-900 shadow-xs">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
              <div className="flex-1">
                <p className="font-semibold">Gagal Membaca Dokumen</p>
                <p className="mt-0.5 text-xs leading-relaxed text-red-800">{errorMsg}</p>
              </div>
            </div>
          </div>
        )}

        {/* Main Workspace Body */}
        <main className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-6 py-6 sm:px-8">
          {!doc ? (
            /* Dashboard Home View (Inspired by Cascade Admin Template) */
            <div className="flex flex-1 flex-col gap-6">
              <div className="flex items-center justify-between border-b border-slate-300 pb-3">
                <h2 className="text-xl font-bold text-slate-800">Dashboard Overview</h2>
                <span className="text-xs text-slate-500 font-mono">SMART DOC v3.5 Pro</span>
              </div>

              {/* Top Colorful Metric Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                <div className="rounded bg-[#3498DB] p-5 text-white shadow flex items-center justify-between">
                  <div>
                    <span className="text-3xl font-extrabold">233</span>
                    <p className="mt-1 text-xs uppercase tracking-wide font-semibold opacity-90">Form Sales / Quiz</p>
                  </div>
                  <div className="p-3 bg-white/20 rounded">
                    <ListChecks className="h-8 w-8" />
                  </div>
                </div>

                <div className="rounded bg-[#2ECC71] p-5 text-white shadow flex items-center justify-between">
                  <div>
                    <span className="text-3xl font-extrabold">100</span>
                    <p className="mt-1 text-xs uppercase tracking-wide font-semibold opacity-90">Total Poin Tepat</p>
                  </div>
                  <div className="p-3 bg-white/20 rounded">
                    <Calculator className="h-8 w-8" />
                  </div>
                </div>

                <div className="rounded bg-[#E67E22] p-5 text-white shadow flex items-center justify-between">
                  <div>
                    <span className="text-3xl font-extrabold">2,987</span>
                    <p className="mt-1 text-xs uppercase tracking-wide font-semibold opacity-90">KaTeX Formulas</p>
                  </div>
                  <div className="p-3 bg-white/20 rounded">
                    <Layers className="h-8 w-8" />
                  </div>
                </div>
              </div>

              {/* Big Action / Dropzone Card */}
              <div
                onClick={() => fileInputRef.current?.click()}
                className={`flex flex-col items-center justify-center rounded border-2 border-dashed border-slate-300 bg-white px-8 py-16 text-center shadow-xs transition hover:border-blue-500 cursor-pointer ${
                  isDragging ? 'border-blue-600 bg-blue-50' : ''
                }`}
              >
                <div className="flex h-16 w-16 items-center justify-center rounded bg-[#3498DB] text-white shadow">
                  <UploadCloud className="h-8 w-8" />
                </div>
                <h3 className="mt-6 text-xl font-bold tracking-tight text-slate-800">
                  Upload Word Document (.docx, .doc) or PDF
                </h3>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-500">
                  Supports instant OMML formula rendering, KaTeX math parsing, and automatic question figure detection.
                </p>
                <div className="mt-6 flex gap-3">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    className="rounded bg-[#3498DB] px-5 py-2.5 text-xs font-semibold text-white shadow hover:bg-[#2980B9]"
                  >
                    Browse File
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleLoadSample();
                    }}
                    className="rounded bg-[#2ECC71] px-5 py-2.5 text-xs font-semibold text-white shadow hover:bg-[#27AE60]"
                  >
                    Load Sample Document
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Document Loaded Workspace */
            <div className="flex flex-1 flex-col gap-6">
              {/* Top Summary & Mode Bar */}
              <div className="flex flex-col justify-between gap-4 rounded border border-slate-300 bg-white p-5 shadow-xs lg:flex-row lg:items-center">
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded bg-blue-50 text-blue-600">
                      <FileText className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-slate-900">{doc.fileName}</h2>
                      <p className="text-xs text-slate-500 font-mono">
                        {formatBytes(doc.fileSize)} · {doc.stats.formulas} Rumus · {doc.stats.images} Gambar · {doc.stats.tables} Tabel
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveNav(activeNav === 'quiz' ? 'reader' : 'quiz')}
                    className={`inline-flex items-center gap-2 rounded px-4 py-2 text-xs font-semibold transition shadow-xs ${
                      activeNav === 'quiz'
                        ? 'bg-slate-800 text-white'
                        : 'bg-[#2ECC71] text-white hover:bg-[#27AE60]'
                    }`}
                  >
                    <ListChecks className="h-4 w-4" />
                    {activeNav === 'quiz' ? 'Kembali ke Dokumen' : 'Konversi ke Kuis Google Form'}
                  </button>

                  <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded border border-slate-200">
                    <button
                      type="button"
                      onClick={() => void handleExport('md', 'download')}
                      className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white transition"
                    >
                      <Download className="h-3.5 w-3.5 text-blue-600" /> Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExport('html', 'download')}
                      className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white transition"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-blue-600" /> HTML
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExport('json', 'download')}
                      className="inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white transition"
                    >
                      <FileJson className="h-3.5 w-3.5 text-blue-600" /> JSON
                    </button>
                  </div>
                </div>
              </div>

              {activeNav === 'quiz' ? (
                <QuizBuilderPanel
                  doc={doc}
                  pdfBase64={pdfBase64}
                  quiz={generatedQuiz}
                  onQuizChange={setGeneratedQuiz}
                  autoTriggerCount={quizTriggerCount}
                  onBackToReader={() => setActiveNav('reader')}
                />
              ) : (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  {/* Left Panel: Document Reader Preview */}
                  <div className="lg:col-span-7 flex flex-col">
                    <div className="rounded border border-slate-300 bg-white shadow-xs overflow-hidden flex flex-col h-[750px]">
                      <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3.5 bg-slate-100">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                          Pratinjau Dokumen &amp; Rumus KaTeX
                        </span>
                        <span className="text-xs text-blue-600 font-medium">
                          {doc.blocks.length} Blok Konten
                        </span>
                      </div>
                      <article className="doc-paper thin-scrollbar flex-1 overflow-y-auto px-8 py-8">
                        {doc.blocks.length === 0 ? (
                          <p className="text-sm text-slate-500">Dokumen tidak memiliki konten teks.</p>
                        ) : (
                          doc.blocks.map((block) => renderBlock(block))
                        )}
                      </article>
                    </div>
                  </div>

                  {/* Right Panel: Formula Inspector & Editor */}
                  <div className="lg:col-span-5 flex flex-col">
                    <div className="rounded border border-slate-300 bg-white shadow-xs overflow-hidden flex flex-col h-[750px]">
                      <div className="border-b border-slate-200 p-4 bg-slate-100">
                        <div className="flex items-center justify-between">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                            Daftar Rumus ({filteredFormulas.length})
                          </h3>
                          <div className="flex items-center gap-1 text-xs">
                            {(['all', 'display', 'inline'] as const).map((tab) => (
                              <button
                                key={tab}
                                type="button"
                                onClick={() => setFormulaFilter(tab)}
                                className={`rounded px-2.5 py-1 font-semibold transition ${
                                  formulaFilter === tab
                                    ? 'bg-[#3498DB] text-white shadow-xs'
                                    : 'text-slate-600 hover:bg-slate-200'
                                }`}
                              >
                                {tab === 'all' ? 'Semua' : tab === 'display' ? 'Blok' : 'Sebaris'}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="relative mt-3">
                          <Search className="absolute top-2.5 left-3.5 h-4 w-4 text-slate-400" />
                          <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Cari LaTeX atau lokasi..."
                            className="w-full rounded border border-slate-300 bg-white py-1.5 pr-4 pl-10 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="thin-scrollbar flex-1 overflow-y-auto divide-y divide-slate-200 p-4 space-y-3">
                        {filteredFormulas.length === 0 ? (
                          <div className="p-8 text-center text-xs text-slate-500">
                            Tidak ada rumus yang cocok dengan pencarian Anda.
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
                                className={`p-4 rounded border transition ${
                                  isSelected ? 'border-blue-500 bg-blue-50/50' : 'border-slate-200 bg-slate-50 hover:border-slate-300'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 text-xs">
                                    <span className="font-mono font-bold text-blue-600">#{formula.index}</span>
                                    <span className="text-slate-300">·</span>
                                    <span className="text-slate-600 font-medium">
                                      {formula.displayMode ? 'Tampilan' : 'Sebaris'}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {formula.isEdited && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleUpdateFormulaLatex(formula.id, formula.originalLatex);
                                        }}
                                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-50"
                                        title="Reset"
                                      >
                                        <RotateCcw className="h-3 w-3" /> Reset
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleCopyLatex(formula.id, formula.latex);
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                    >
                                      {copiedId === formula.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                                      {copiedId === formula.id ? 'Tersalin' : 'Salin'}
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
                                      className="inline-flex items-center gap-1 rounded bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
                                    >
                                      <Sparkles className="h-3 w-3" /> AI
                                    </button>
                                  </div>
                                </div>

                                <div className="mt-3 overflow-x-auto rounded border border-slate-200 bg-white px-4 py-3">
                                  <KatexMath latex={formula.latex} displayMode={true} />
                                </div>

                                <textarea
                                  value={formula.latex}
                                  onChange={(e) => handleUpdateFormulaLatex(formula.id, e.target.value)}
                                  rows={2}
                                  className="mt-3 w-full rounded border border-slate-300 bg-white p-2 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                                />
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                </div>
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
    </div>
  );
}

export default App;
