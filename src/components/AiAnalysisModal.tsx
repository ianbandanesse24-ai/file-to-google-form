import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Loader2,
  Sparkles,
  X,
  AlertTriangle,
  CheckCircle2,
  Image as ImageIcon,
  Wand2,
  Upload,
} from 'lucide-react';
import { KatexMath } from './KatexMath';

export type AiModalTarget =
  | {
      kind: 'formula';
      formulaId: string;
      formulaIndex: number;
      latex: string;
      displayMode: boolean;
      contextText: string;
    }
  | {
      kind: 'image';
      imageId: string;
      fileName: string;
      src: string | null;
      mimeType: string;
      alt: string;
      isOleEquation?: boolean;
      isLegacyVector?: boolean;
      vectorFormat?: 'wmf' | 'emf';
      contextText?: string;
    };

interface AiAnalysisModalProps {
  target: AiModalTarget | null;
  onClose: () => void;
  onApplyLatexToFormula?: (formulaId: string, newLatex: string) => void;
  onAddTranscribedFormula?: (latex: string, sourceLabel: string) => void;
}

export const AiAnalysisModal: React.FC<AiAnalysisModalProps> = ({
  target,
  onClose,
  onApplyLatexToFormula,
  onAddTranscribedFormula,
}) => {
  const [imageTask, setImageTask] = useState<'transcribe_formula' | 'describe_diagram'>('transcribe_formula');
  const [formulaTask, setFormulaTask] = useState<'explain' | 'verify' | 'fix'>('explain');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysisText, setAnalysisText] = useState<string>('');
  const [isValid, setIsValid] = useState<boolean | null>(null);
  const [equationsOrData, setEquationsOrData] = useState<string[]>([]);
  const [editableLatex, setEditableLatex] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [applied, setApplied] = useState(false);
  const [fallbackImageSrc, setFallbackImageSrc] = useState<string | null>(null);
  const [fallbackImageMime, setFallbackImageMime] = useState<string>('image/png');

  useEffect(() => {
    if (!target) return;
    setError(null);
    setAnalysisText('');
    setIsValid(null);
    setEquationsOrData([]);
    setCopied(false);
    setApplied(false);
    setFallbackImageSrc(null);

    if (target.kind === 'formula') {
      setEditableLatex(target.latex);
      setFormulaTask('explain');
    } else {
      setEditableLatex('');
      setImageTask(target.isOleEquation || target.isLegacyVector ? 'transcribe_formula' : 'describe_diagram');
    }
  }, [target]);

  if (!target) return null;

  const activeImgSrc = target.kind === 'image' ? target.src || fallbackImageSrc : null;
  const activeImgMime =
    target.kind === 'image'
      ? target.src
        ? target.mimeType
        : fallbackImageMime
      : 'image/png';

  const canSendImageToGemini =
    Boolean(activeImgSrc) &&
    ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(
      activeImgMime.toLowerCase()
    );

  const runAnalysis = async () => {
    setLoading(true);
    setError(null);
    setApplied(false);

    try {
      const payload =
        target.kind === 'formula'
          ? {
              mode: 'analyze_latex',
              task: formulaTask,
              latex: editableLatex || target.latex,
              context: target.contextText,
            }
          : {
              mode: imageTask,
              imageData: activeImgSrc,
              mimeType: activeImgMime,
              context: target.contextText || target.alt,
            };

      const res = await fetch('/api/analyze-math', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const rawText = await res.text();
      let data: any = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        // Respon bukan format JSON
      }

      if (!res.ok) {
        throw new Error(
          data?.error ||
            `Permintaan Analisis AI gagal (HTTP ${res.status}): ${rawText.slice(0, 160) || 'Koneksi ke server terputus.'}`
        );
      }

      if (!data) {
        throw new Error('Respon server kosong atau tidak terbaca sebagai JSON.');
      }

      if (target.kind === 'formula') {
        setAnalysisText(data.analysis || '');
        setIsValid(typeof data.isValid === 'boolean' ? data.isValid : null);
        if (data.suggestedLatex) {
          setEditableLatex(data.suggestedLatex);
        }
      } else if (imageTask === 'transcribe_formula') {
        setEditableLatex(data.latex || '');
        setAnalysisText(data.analysis || 'Transkripsi selesai.');
      } else {
        setAnalysisText(data.analysis || '');
        setEquationsOrData(Array.isArray(data.equationsOrData) ? data.equationsOrData : []);
        if (data.suggestedLatex) {
          setEditableLatex(data.suggestedLatex);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Terjadi kesalahan saat menghubungi Gemini AI.');
    } finally {
      setLoading(false);
    }
  };

  const handleUploadFallbackImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFallbackImageSrc(reader.result);
        setFallbackImageMime(file.type || 'image/png');
        setError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCopyLatex = async () => {
    if (!editableLatex.trim()) return;
    await navigator.clipboard.writeText(editableLatex);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleApply = () => {
    if (!editableLatex.trim()) return;
    if (target.kind === 'formula' && onApplyLatexToFormula) {
      onApplyLatexToFormula(target.formulaId, editableLatex);
      setApplied(true);
    } else if (target.kind === 'image' && onAddTranscribedFormula) {
      onAddTranscribedFormula(editableLatex, `Transkripsi AI (${target.fileName})`);
      setApplied(true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 id="ai-modal-title" className="text-sm font-semibold text-slate-900">
                {target.kind === 'formula'
                  ? `Analisis AI — Rumus #${target.formulaIndex}`
                  : `Analisis AI — ${target.fileName}`}
              </h2>
              <p className="text-xs text-slate-500">
                Verifikasi &amp; sunting hasil AI berdampingan dengan sumber aslinya
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-800"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="thin-scrollbar grid flex-1 grid-cols-1 gap-5 overflow-y-auto p-5 md:grid-cols-2">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Sumber Asli Dokumen
              </span>
              {target.kind === 'image' && target.isOleEquation && (
                <span className="font-mono text-[11px] font-medium text-amber-700">
                  Objek OLE / Equation
                </span>
              )}
            </div>

            {target.kind === 'formula' ? (
              <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                <div className="rounded-md border border-slate-200 bg-white p-4">
                  <KatexMath latex={target.latex} displayMode={true} />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-medium text-slate-500">
                    LaTeX Awal
                  </span>
                  <pre className="overflow-x-auto rounded border border-slate-200 bg-white p-2.5 font-mono text-xs text-slate-700">
                    {target.latex}
                  </pre>
                </div>
                {target.contextText && (
                  <p className="text-xs leading-relaxed text-slate-500">
                    Konteks: <span className="text-slate-700">{target.contextText}</span>
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                {activeImgSrc ? (
                  <div className="flex min-h-[180px] items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-white p-3">
                    <img
                      src={activeImgSrc}
                      alt={target.alt}
                      className="max-h-72 max-w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 rounded-md border border-dashed border-amber-300 bg-amber-50/60 p-6 text-center">
                    <ImageIcon className="h-8 w-8 text-amber-600" />
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-amber-900">
                        Format {target.vectorFormat?.toUpperCase() || 'vektor lama'} tanpa pratinjau raster
                      </p>
                      <p className="text-xs text-amber-800">
                        Browser tidak merender WMF/EMF murni secara native. Anda dapat mengunggah tangkapan layar PNG/JPG rumus ini agar ditranskripsikan ke LaTeX oleh Gemini AI.
                      </p>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-900 transition hover:bg-amber-50">
                      <Upload className="h-3.5 w-3.5" />
                      Unggah PNG/JPG Pratinjau
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleUploadFallbackImage}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}

                {target.alt && (
                  <p className="text-xs text-slate-500">
                    Keterangan: <span className="text-slate-700">{target.alt}</span>
                  </p>
                )}
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-white p-3.5">
              <span className="mb-2 block text-xs font-semibold text-slate-700">
                Mode Analisis Gemini AI
              </span>

              {target.kind === 'formula' ? (
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'explain', label: 'Jelaskan' },
                    { id: 'verify', label: 'Periksa Benar' },
                    { id: 'fix', label: 'Perbaiki LaTeX' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setFormulaTask(opt.id as 'explain' | 'verify' | 'fix')}
                      className={`rounded-lg border px-2.5 py-2 text-xs font-medium transition ${
                        formulaTask === opt.id
                          ? 'border-blue-600 bg-blue-50 text-blue-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setImageTask('transcribe_formula')}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      imageTask === 'transcribe_formula'
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Transkripsi Rumus → LaTeX
                  </button>
                  <button
                    type="button"
                    onClick={() => setImageTask('describe_diagram')}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      imageTask === 'describe_diagram'
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Jelaskan Diagram / Grafik
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={loading || (target.kind === 'image' && !canSendImageToGemini)}
                onClick={runAnalysis}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Memproses dengan Gemini AI...
                  </>
                ) : (
                  <>
                    <Wand2 className="h-4 w-4" />
                    Jalankan Analisis AI
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Hasil &amp; Verifikasi Pengguna
              </span>
              {isValid !== null && (
                <span
                  className={`inline-flex items-center gap-1 text-xs font-semibold ${
                    isValid ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {isValid ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      VALID
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" />
                      PERLU PERBAIKAN
                    </>
                  )}
                </span>
              )}
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{error}</span>
              </div>
            )}

            {analysisText ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs leading-relaxed text-slate-800">
                <p className="whitespace-pre-line">{analysisText}</p>
                {equationsOrData.length > 0 && (
                  <div className="mt-2.5 border-t border-slate-200 pt-2">
                    <span className="mb-1 block font-semibold text-slate-700">
                      Data / Persamaan Terbaca:
                    </span>
                    <ul className="list-disc space-y-1 pl-4 text-slate-700">
                      {equationsOrData.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/40 p-4 text-xs text-slate-500">
                Klik tombol &ldquo;Jalankan Analisis AI&rdquo; untuk mendapatkan transkripsi LaTeX, penjelasan rumus, atau deskripsi diagram secara langsung.
              </div>
            )}

            <div className="flex flex-1 flex-col gap-2.5 rounded-lg border border-slate-200 bg-white p-3.5">
              <div className="flex items-center justify-between">
                <label htmlFor="ai-latex-editor" className="text-xs font-semibold text-slate-700">
                  Kode LaTeX (Dapat Disunting)
                </label>
                <button
                  type="button"
                  onClick={handleCopyLatex}
                  disabled={!editableLatex.trim()}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"
                >
                  {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  {copied ? 'Tersalin' : 'Salin LaTeX'}
                </button>
              </div>

              <textarea
                id="ai-latex-editor"
                value={editableLatex}
                onChange={(e) => {
                  setEditableLatex(e.target.value);
                  setApplied(false);
                }}
                rows={4}
                placeholder="Kode LaTeX hasil transkripsi atau perbaikan akan muncul di sini..."
                className="w-full rounded-md border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              />

              <div>
                <span className="mb-1 block text-[11px] font-medium text-slate-500">
                  Pratinjau KaTeX Langsung
                </span>
                <div className="flex min-h-[76px] items-center justify-center rounded-md border border-slate-200 bg-slate-50/50 p-3">
                  {editableLatex.trim() ? (
                    <KatexMath latex={editableLatex} displayMode={true} />
                  ) : (
                    <span className="text-xs text-slate-400">Belum ada kode LaTeX</span>
                  )}
                </div>
              </div>

              {editableLatex.trim() && (
                <div className="mt-1 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleApply}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                  >
                    {applied ? <Check className="h-3.5 w-3.5" /> : null}
                    {target.kind === 'formula'
                      ? applied
                        ? 'Diterapkan ke Dokumen'
                        : 'Terapkan ke Rumus Dokumen'
                      : applied
                        ? 'Ditambahkan ke Daftar Rumus'
                        : 'Simpan ke Daftar Rumus'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
