import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calculator,
  Check,
  Code2,
  Copy,
  Download,
  Loader2,
  Plus,
  ScanSearch,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ImageRun, ParsedDocument } from '../types/document';
import { GeneratedQuiz, QuizQuestion, QuizQuestionType } from '../types/quiz';
import {
  autoLinkDocumentImagesToQuestions,
  collectImagesFromDocument,
  generateAppsScriptCode,
  hasVisualFigureCue,
  serializeDocumentForQuiz,
} from '../lib/appsScriptGenerator';
import { cropPdfRegionToPng } from '../lib/pdfParser';
import { distribute100Points } from '../lib/pointDistributor';

interface QuizBuilderPanelProps {
  doc: ParsedDocument;
  pdfBase64?: string | null;
  quiz: GeneratedQuiz | null;
  onQuizChange: (quiz: GeneratedQuiz | null) => void;
  autoTriggerCount: number;
  onBackToReader: () => void;
}

const QUESTION_TYPE_LABELS: Record<QuizQuestionType, string> = {
  multiple_choice: 'Pilihan Ganda',
  short_answer: 'Isian Singkat',
  matching: 'Menjodohkan',
  essay: 'Esai / Uraian',
  true_false: 'Benar / Salah',
};

export const QuizBuilderPanel: React.FC<QuizBuilderPanelProps> = ({
  doc,
  pdfBase64,
  quiz,
  onQuizChange,
  autoTriggerCount,
  onBackToReader,
}) => {
  const [quizMode, setQuizMode] = useState<'auto' | 'extract' | 'generate'>('auto');
  const [questionCount, setQuestionCount] = useState<number>(5);
  const [selectedTypes, setSelectedTypes] = useState<QuizQuestionType[]>([
    'multiple_choice',
    'short_answer',
    'matching',
    'essay',
  ]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [includeImages, setIncludeImages] = useState(true);
  const [autoDetectImages, setAutoDetectImages] = useState(true);
  const [autoDetectStatus, setAutoDetectStatus] = useState<string | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [croppedImages, setCroppedImages] = useState<Record<string, ImageRun>>({});
  const [detectingFigureId, setDetectingFigureId] = useState<string | null>(null);
  const [figureNotices, setFigureNotices] = useState<Record<string, string>>({});

  const docImages = useMemo(() => collectImagesFromDocument(doc), [doc]);

  const allImages = useMemo(() => {
    const merged = new Map<string, ImageRun>(docImages);
    for (const [k, v] of Object.entries(croppedImages)) {
      merged.set(k, v);
    }
    return merged;
  }, [docImages, croppedImages]);

  const scriptCode = useMemo(() => {
    if (!quiz) return '';
    return generateAppsScriptCode(quiz, allImages, { includeImages });
  }, [quiz, allImages, includeImages]);

  const totalPoints = useMemo(() => {
    if (!quiz) return 0;
    return quiz.questions.reduce((acc, q) => acc + (Number(q.points) || 0), 0);
  }, [quiz]);

  const handleGenerateQuiz = async () => {
    setLoading(true);
    setError(null);
    setAutoDetectStatus(null);
    setFigureNotices({});
    try {
      const { text } = serializeDocumentForQuiz(doc);
      if (!text.trim() && !pdfBase64) {
        throw new Error('Dokumen tidak memiliki teks atau konten yang cukup untuk dijadikan soal kuis.');
      }

      const res = await fetch('/api/generate-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentText: text,
          pdfBase64: pdfBase64 || undefined,
          fileName: doc.fileName,
          quizMode,
          questionCount,
          allowedTypes: selectedTypes,
        }),
      });

      const rawText = await res.text();
      let data: (GeneratedQuiz & { error?: string }) | null = null;
      try {
        data = rawText ? (JSON.parse(rawText) as GeneratedQuiz & { error?: string }) : null;
      } catch {
        // Respon bukan format JSON
      }

      if (!res.ok) {
        throw new Error(
          data?.error ||
            `Gagal membuat kuis (HTTP ${res.status}): ${rawText.slice(0, 160) || 'Koneksi ke server terputus.'}`
        );
      }

      if (!data) {
        throw new Error('Respon server kosong atau tidak terbaca sebagai JSON.');
      }

      let processedQuestions = Array.isArray(data.questions) ? [...data.questions] : [];

      if (autoDetectImages) {
        processedQuestions = autoLinkDocumentImagesToQuestions(processedQuestions, text, docImages);
      }

      const nextCropped: Record<string, ImageRun> = {};
      if (pdfBase64 && processedQuestions.length > 0) {
        for (const q of processedQuestions) {
          const hasEmbeddedRef = q.image_ref && docImages.has(q.image_ref);
          if (!hasEmbeddedRef && q.image_page && Array.isArray(q.image_box) && q.image_box.length === 4) {
            const cropped = await cropPdfRegionToPng(
              pdfBase64,
              q.image_page,
              q.image_box as [number, number, number, number]
            );
            if (cropped) {
              const cropId = `crop-${q.id}`;
              nextCropped[cropId] = {
                type: 'image',
                id: cropId,
                src: cropped.dataUrl,
                mimeType: 'image/png',
                fileName: `Gambar_Soal_${q.number}.png`,
                widthPx: cropped.widthPx,
                heightPx: cropped.heightPx,
                alt: q.image_note || `Gambar utama Soal #${q.number}`,
                isLegacyVector: false,
              };
              q.image_ref = cropId;
            }
          }
        }
        // Deteksi gambar otomatis dibatasi HANYA pada file asli (tanpa pembuatan gambar fiktif untuk soal tanpa gambar)
      }

      // Terapkan aturan: total seluruh poin soal WAJIB 100, berupa bilangan bulat (tanpa desimal), poin lebih tinggi untuk soal lebih sulit
      const normalizedWith100Points = distribute100Points(processedQuestions);

      data.questions = normalizedWith100Points;
      setCroppedImages(nextCropped);
      onQuizChange(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Terjadi kesalahan saat membuat kuis dari dokumen.'
      );
    } finally {
      setAutoDetectStatus(null);
      setLoading(false);
    }
  };

  useEffect(() => {
    if (autoTriggerCount > 0 && !quiz && !loading) {
      void handleGenerateQuiz();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTriggerCount]);

  const handleDetectQuestionFigure = async (q: QuizQuestion) => {
    if (!pdfBase64 || detectingFigureId) return;
    setDetectingFigureId(q.id);
    setError(null);
    setFigureNotices((prev) => {
      const next = { ...prev };
      delete next[q.id];
      return next;
    });

    try {
      const res = await fetch('/api/analyze-math', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'detect_question_figure',
          pdfBase64,
          questionText: q.question_text,
          questionNumber: q.number,
        }),
      });

      const rawText = await res.text();
      let data: {
        found?: boolean;
        image_page?: number;
        image_box?: number[];
        image_note?: string;
        error?: string;
      } | null = null;
      try {
        data = rawText ? JSON.parse(rawText) : null;
      } catch {
        // Respon bukan format JSON
      }

      if (!res.ok) {
        const errorMsg =
          data?.error ||
          (res.status === 405
            ? 'Endpoint /api/analyze-math tidak mengizinkan metode POST pada host saat ini (HTTP 405). Pastikan server backend aktif.'
            : `Gagal mendeteksi gambar utama soal (HTTP ${res.status}): ${rawText.slice(0, 160) || 'Koneksi terputus.'}`);
        throw new Error(errorMsg);
      }

      if (!data) {
        throw new Error('Respon server kosong atau tidak terbaca sebagai JSON.');
      }

      if (!data.found || !data.image_page || !Array.isArray(data.image_box) || data.image_box.length !== 4) {
        setFigureNotices((prev) => ({
          ...prev,
          [q.id]: data.image_note || 'Tidak ditemukan gambar utama khusus untuk soal ini.',
        }));
        return;
      }

      const cropped = await cropPdfRegionToPng(
        pdfBase64,
        data.image_page,
        data.image_box as [number, number, number, number]
      );

      if (!cropped) {
        setFigureNotices((prev) => ({
          ...prev,
          [q.id]: 'Area gambar ditolak karena menyerupai halaman penuh atau terlalu kecil.',
        }));
        return;
      }

      const cropId = `crop-${q.id}-${Date.now()}`;
      setCroppedImages((prev) => ({
        ...prev,
        [cropId]: {
          type: 'image',
          id: cropId,
          src: cropped.dataUrl,
          mimeType: 'image/png',
          fileName: `Gambar_Utama_Soal_${q.number}.png`,
          widthPx: cropped.widthPx,
          heightPx: cropped.heightPx,
          alt: data.image_note || `Gambar utama Soal #${q.number}`,
          isLegacyVector: false,
        },
      }));

      updateQuestion(q.id, {
        image_ref: cropId,
        image_page: data.image_page,
        image_box: data.image_box,
        image_note: data.image_note,
      });
    } catch (err) {
      setFigureNotices((prev) => ({
        ...prev,
        [q.id]: err instanceof Error ? err.message : 'Gagal mendeteksi gambar utama soal.',
      }));
    } finally {
      setDetectingFigureId(null);
    }
  };

  const handleCopyScript = async () => {
    if (!scriptCode) return;
    await navigator.clipboard.writeText(scriptCode);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2200);
  };

  const handleDownloadScript = () => {
    if (!scriptCode) return;
    const baseName = doc.fileName.replace(/\.(docx?|pdf)$/i, '') || 'kuis';
    const blob = new Blob([scriptCode], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}_AppsScript.gs`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleAutoBalance100Points = () => {
    if (!quiz || quiz.questions.length === 0) return;
    const rebalanced = distribute100Points(quiz.questions);
    onQuizChange({
      ...quiz,
      questions: rebalanced,
    });
  };

  const updateQuestion = (qId: string, patch: Partial<QuizQuestion>) => {
    if (!quiz) return;
    const cleanPatch = { ...patch };
    if ('points' in cleanPatch && typeof cleanPatch.points === 'number') {
      cleanPatch.points = Math.max(1, Math.round(cleanPatch.points));
    }
    const updatedQuestions = quiz.questions.map((q) => (q.id === qId ? { ...q, ...cleanPatch } : q));
    const rebalanced = distribute100Points(updatedQuestions);
    onQuizChange({
      ...quiz,
      questions: rebalanced,
    });
  };

  const deleteQuestion = (qId: string) => {
    if (!quiz) return;
    const remaining = quiz.questions
      .filter((q) => q.id !== qId)
      .map((q, idx) => ({ ...q, number: idx + 1 }));
    const rebalanced = remaining.length > 0 ? distribute100Points(remaining) : remaining;
    onQuizChange({ ...quiz, questions: rebalanced });
  };

  const addBlankQuestion = () => {
    if (!quiz) return;
    const nextNum = quiz.questions.length + 1;
    const newQ: QuizQuestion = {
      id: `q-manual-${Date.now()}`,
      number: nextNum,
      type: 'multiple_choice',
      question_text: 'Tuliskan pertanyaan di sini...',
      options: ['A. Pilihan 1', 'B. Pilihan 2', 'C. Pilihan 3', 'D. Pilihan 4'],
      matching_rows: [],
      matching_columns: [],
      correct_answer: 'A',
      points: 10,
    };
    const rebalanced = distribute100Points([...quiz.questions, newQ]);
    onQuizChange({ ...quiz, questions: rebalanced });
  };

  const toggleTypeFilter = (t: QuizQuestionType) => {
    setSelectedTypes((prev) =>
      prev.includes(t)
        ? prev.length > 1
          ? prev.filter((item) => item !== t)
          : prev
        : [...prev, t]
    );
  };

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* Control Header */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onBackToReader}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Pembaca
            </button>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Konverter Kuis &amp; Google Apps Script
              </h2>
              <p className="text-xs text-slate-500">
                Sumber: {doc.fileName} · Rumus otomatis diubah ke simbol Unicode agar terbaca di Google Form
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleGenerateQuiz()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Membuat Kuis...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                {quiz ? 'Buat Ulang Kuis' : 'Buat Kuis dari Dokumen'}
              </>
            )}
          </button>
        </div>

        {/* Quiz Mode Options */}
        <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-600">Mode:</span>
            {(
              [
                { id: 'auto', label: 'Deteksi Cerdas' },
                { id: 'extract', label: 'Ekstrak Soal Dokumen' },
                { id: 'generate', label: 'Buat Soal dari Materi' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setQuizMode(m.id)}
                className={`rounded-md border px-2.5 py-1 font-medium transition ${
                  quizMode === m.id
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {quizMode !== 'extract' && (
            <div className="flex flex-wrap items-center gap-2 border-l border-slate-200 pl-3">
              <label className="flex items-center gap-1.5 text-slate-600">
                <span>Target Soal:</span>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={questionCount}
                  onChange={(e) => setQuestionCount(Math.max(2, Math.min(20, Number(e.target.value) || 5)))}
                  className="w-14 rounded border border-slate-200 px-2 py-0.5 font-mono text-xs text-slate-800"
                />
              </label>
              <div className="flex flex-wrap items-center gap-1">
                {(['multiple_choice', 'short_answer', 'matching', 'essay'] as QuizQuestionType[]).map(
                  (t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => toggleTypeFilter(t)}
                      className={`rounded border px-2 py-0.5 text-[11px] font-medium transition ${
                        selectedTypes.includes(t)
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-500'
                      }`}
                    >
                      {QUESTION_TYPE_LABELS[t]}
                    </button>
                  )
                )}
              </div>
            </div>
          )}

          <label className="inline-flex cursor-pointer items-center gap-1.5 border-l border-slate-200 pl-3 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={autoDetectImages}
              onChange={(e) => setAutoDetectImages(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            Deteksi gambar otomatis
          </label>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {autoDetectStatus && quiz && (
        <div className="flex items-center gap-2.5 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-900">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600" />
          <span>{autoDetectStatus}</span>
        </div>
      )}

      {loading && !quiz && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white py-16 text-center">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {autoDetectStatus || 'Menganalisis dokumen menjadi soal kuis...'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Memetakan nomor soal, tipe (Pilihan Ganda, Isian Singkat, Menjodohkan, Esai), deteksi gambar utama otomatis, dan kode Apps Script.
          </p>
        </div>
      )}

      {quiz && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Panel Kiri: Daftar & Editor Soal Kuis */}
          <section className="flex flex-col gap-3 lg:col-span-6">
            {/* Pengaturan Form */}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Pengaturan Kuis Google Form
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                      totalPoints === 100
                        ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border border-amber-300 bg-amber-50 text-amber-900'
                    }`}
                  >
                    {totalPoints === 100 ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        {quiz.questions.length} Soal · Total 100 Poin (Tepat)
                      </>
                    ) : (
                      <>
                        <AlertCircle className="h-3.5 w-3.5 text-amber-600" />
                        {quiz.questions.length} Soal · Total {totalPoints}/100 Poin
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={handleAutoBalance100Points}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-blue-400 hover:bg-blue-50/50 hover:text-blue-700"
                    title="Sesuaikan poin seluruh soal secara otomatis berdasarkan tingkat kesulitan soal agar total persis 100 poin integer"
                  >
                    <Calculator className="h-3.5 w-3.5 text-blue-600" />
                    Auto Poin 100
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5">
                <input
                  type="text"
                  value={quiz.settings.title}
                  onChange={(e) =>
                    onQuizChange({
                      ...quiz,
                      settings: { ...quiz.settings, title: e.target.value },
                    })
                  }
                  placeholder="Judul Kuis"
                  className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-900 focus:border-blue-500 focus:outline-none"
                />
                <textarea
                  value={quiz.settings.description}
                  onChange={(e) =>
                    onQuizChange({
                      ...quiz,
                      settings: { ...quiz.settings, description: e.target.value },
                    })
                  }
                  rows={2}
                  placeholder="Deskripsi kuis"
                  className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                />
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={quiz.settings.shuffle_questions}
                      onChange={(e) =>
                        onQuizChange({
                          ...quiz,
                          settings: { ...quiz.settings, shuffle_questions: e.target.checked },
                        })
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Acak urutan soal
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={quiz.settings.limit_one_response}
                      onChange={(e) =>
                        onQuizChange({
                          ...quiz,
                          settings: { ...quiz.settings, limit_one_response: e.target.checked },
                        })
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Batasi 1 tanggapan per akun
                  </label>
                </div>
              </div>
            </div>

            {/* Daftar Soal */}
            <div className="flex flex-col gap-3">
              {quiz.questions.map((q) => {
                const attachedImg = q.image_ref ? allImages.get(q.image_ref) : undefined;
                return (
                  <div
                    key={q.id}
                    className="rounded-xl border border-slate-200 bg-white p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-blue-700">
                          Soal #{q.number}
                        </span>
                        <select
                          value={q.type}
                          onChange={(e) => {
                            const nextType = e.target.value as QuizQuestionType;
                            const patch: Partial<QuizQuestion> = { type: nextType };
                            if (nextType === 'multiple_choice' && q.options.length === 0) {
                              patch.options = ['A. ', 'B. ', 'C. ', 'D. '];
                            } else if (nextType === 'true_false') {
                              patch.options = ['Benar', 'Salah'];
                            } else if (nextType === 'matching' && q.matching_rows.length === 0) {
                              patch.matching_rows = ['1. Pernyataan 1', '2. Pernyataan 2'];
                              patch.matching_columns = ['A. Pasangan A', 'B. Pasangan B'];
                            }
                            updateQuestion(q.id, patch);
                          }}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800"
                        >
                          {Object.entries(QUESTION_TYPE_LABELS).map(([val, label]) => (
                            <option key={val} value={val}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 text-xs text-slate-600">
                          <span title="Poin soal (bilangan bulat, tanpa desimal)">Poin:</span>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            step={1}
                            value={Math.round(q.points)}
                            onChange={(e) => {
                              const val = Math.max(1, Math.round(Number(e.target.value) || 1));
                              updateQuestion(q.id, { points: val });
                            }}
                            className="w-14 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => deleteQuestion(q.id)}
                          className="rounded p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                          title="Hapus soal"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {attachedImg?.src && (
                      <div className="mt-2.5 flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2">
                        <img
                          src={attachedImg.src}
                          alt={attachedImg.alt}
                          className="h-16 w-24 rounded border border-slate-200 bg-white object-contain"
                        />
                        <div className="min-w-0 flex-1 text-[11px] text-slate-600">
                          <span className="block font-semibold text-slate-800">
                            Gambar Utama Soal: {attachedImg.fileName}
                          </span>
                          <span className="block truncate">{attachedImg.alt}</span>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          {pdfBase64 && (
                            <button
                              type="button"
                              disabled={detectingFigureId !== null}
                              onClick={() => void handleDetectQuestionFigure(q)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline disabled:opacity-50"
                            >
                              {detectingFigureId === q.id ? (
                                <>
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  Mendeteksi...
                                </>
                              ) : (
                                <>
                                  <ScanSearch className="h-3 w-3" />
                                  Deteksi Ulang (AI)
                                </>
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => updateQuestion(q.id, { image_ref: undefined })}
                            className="text-[11px] font-medium text-red-600 hover:underline"
                          >
                            Lepas
                          </button>
                        </div>
                      </div>
                    )}

                    {!attachedImg?.src && pdfBase64 && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={detectingFigureId !== null}
                          onClick={() => void handleDetectQuestionFigure(q)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 disabled:opacity-50"
                        >
                          {detectingFigureId === q.id ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
                              Mencari gambar utama di PDF...
                            </>
                          ) : (
                            <>
                              <ScanSearch className="h-3.5 w-3.5 text-blue-600" />
                              Deteksi Gambar Utama Soal (AI)
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    {figureNotices[q.id] && (
                      <p className="mt-1.5 text-[11px] text-amber-700">
                        {figureNotices[q.id]}
                      </p>
                    )}

                    <textarea
                      value={q.question_text}
                      onChange={(e) => updateQuestion(q.id, { question_text: e.target.value })}
                      rows={2}
                      className="mt-2.5 w-full rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs leading-relaxed text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                    />

                    {(q.type === 'multiple_choice' || q.type === 'true_false') && (
                      <div className="mt-2.5 space-y-1.5">
                        <span className="block text-[11px] font-medium text-slate-500">
                          Opsi Pilihan Jawaban:
                        </span>
                        {q.options.map((opt, oIdx) => (
                          <div key={oIdx} className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={opt}
                              onChange={(e) => {
                                const nextOpts = [...q.options];
                                nextOpts[oIdx] = e.target.value;
                                updateQuestion(q.id, { options: nextOpts });
                              }}
                              className="flex-1 rounded border border-slate-200 px-2.5 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                            />
                            {q.type === 'multiple_choice' && q.options.length > 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateQuestion(q.id, {
                                    options: q.options.filter((_, idx) => idx !== oIdx),
                                  })
                                }
                                className="px-1 text-xs text-slate-400 hover:text-red-600"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        ))}
                        {q.type === 'multiple_choice' && (
                          <button
                            type="button"
                            onClick={() =>
                              updateQuestion(q.id, {
                                options: [...q.options, `${String.fromCharCode(65 + q.options.length)}. `],
                              })
                            }
                            className="text-[11px] font-medium text-blue-600 hover:underline"
                          >
                            + Tambah Opsi
                          </button>
                        )}
                      </div>
                    )}

                    {q.type === 'matching' && (
                      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <span className="mb-1 block text-[11px] font-medium text-slate-500">
                            Baris Pernyataan (1 per baris)
                          </span>
                          <textarea
                            value={q.matching_rows.join('\n')}
                            onChange={(e) =>
                              updateQuestion(q.id, {
                                matching_rows: e.target.value.split('\n'),
                              })
                            }
                            rows={3}
                            className="w-full rounded border border-slate-200 p-2 text-xs text-slate-800"
                          />
                        </div>
                        <div>
                          <span className="mb-1 block text-[11px] font-medium text-slate-500">
                            Kolom Pasangan (1 per baris)
                          </span>
                          <textarea
                            value={q.matching_columns.join('\n')}
                            onChange={(e) =>
                              updateQuestion(q.id, {
                                matching_columns: e.target.value.split('\n'),
                              })
                            }
                            rows={3}
                            className="w-full rounded border border-slate-200 p-2 text-xs text-slate-800"
                          />
                        </div>
                      </div>
                    )}

                    <div className="mt-2.5 flex items-center gap-2">
                      <span className="shrink-0 text-[11px] font-medium text-slate-500">
                        Kunci Jawaban:
                      </span>
                      <input
                        type="text"
                        value={q.correct_answer}
                        onChange={(e) => updateQuestion(q.id, { correct_answer: e.target.value })}
                        placeholder="Contoh: A atau nilai jawaban"
                        className="flex-1 rounded border border-slate-200 px-2.5 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={addBlankQuestion}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-white py-2.5 text-xs font-semibold text-slate-700 transition hover:border-blue-400 hover:bg-blue-50/40"
              >
                <Plus className="h-4 w-4 text-blue-600" />
                Tambah Soal Manual
              </button>
            </div>
          </section>

          {/* Panel Kanan: Kode Google Apps Script Siap Pakai */}
          <aside className="flex flex-col rounded-xl border border-slate-200 bg-white lg:col-span-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-blue-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  Kode Google Apps Script (Siap Pakai)
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadScript}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Unduh .gs
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyScript()}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white transition ${
                    copiedScript
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  {copiedScript ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Kode Script Tersalin!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Salin Kode Script
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-600">
              <span>
                1. Buka <strong>script.google.com</strong> → 2. Tempel kode → 3. Jalankan{' '}
                <code className="font-mono text-blue-700">buatKuisGoogleForm()</code>
              </span>
              {allImages.size > 0 && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={includeImages}
                    onChange={(e) => setIncludeImages(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Sertakan Gambar (Base64)
                </label>
              )}
            </div>

            <div className="thin-scrollbar max-h-[calc(100vh-310px)] flex-1 overflow-auto bg-[#0F172A] p-4">
              <pre className="font-mono text-xs leading-relaxed text-slate-100">
                <code>{scriptCode}</code>
              </pre>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
