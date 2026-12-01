/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { 
  Sparkles, Code, FileText, CheckCircle2, Copy, Download, 
  Settings, Plus, Trash2, Edit3, AlertCircle, BookOpen, 
  HelpCircle, Layers, Check, RefreshCw, FileCode, ChevronRight,
  HelpCircle as HelpIcon, Play, ExternalLink, FileUp, FileCheck
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

// Sample presets for instant testing
const SAMPLE_PRESETS = [
  {
    id: 'math-8',
    name: 'Ulangan Harian Matematika Kelas 8',
    category: 'Matematika',
    text: `Judul: Ulangan Harian Matematika Kelas 8 - Aljabar & Persamaan
Deskripsi: Kerjakan soal-soal berikut dengan teliti. Pilih satu jawaban yang paling tepat untuk pilihan ganda.

1. Bentuk sederhana dari 3(2x - 5) + 4(x + 2) adalah...
A. 10x - 7
B. 10x - 15
C. 6x - 7
D. 10x + 7
E. 6x + 7
Kunci: A
Poin: 2

2. Nilai x yang memenuhi persamaan 2(x + 3) = 3x - 4 adalah...
A. 6
B. 8
C. 10
D. 12
E. 14
Kunci: C
Poin: 2

3. [GAMBAR/TABEL: Grafik fungsi kuadrat y = x² − 4x + 3] Tentukan titik potong sumbu x dari fungsi tersebut!
A. (1,0) dan (3,0)
B. (-1,0) dan (-3,0)
C. (0,1) dan (0,3)
D. (2,0) dan (3,0)
E. (1,0) dan (-3,0)
Kunci: A
Poin: 3

4. Sebutkan rumus umum persamaan garis lurus dan jelaskan komponen gradiennya!
Jenis: uraian
Poin: 5

5. Hasil dari (2x − 3)(x + 4) adalah 2x² + 5x − 12. Apakah pernyataan ini Benar atau Salah?
A. Benar
B. Salah
Kunci: A
Poin: 2`
  },
  {
    id: 'bio-11',
    name: 'Ujian Biologi - Sistem Koordinasi & Ekskresi',
    category: 'Biologi',
    text: `Judul: Ujian Biologi Kelas 11 - Sistem Saraf dan Ginjal
Deskripsi: Pilihlah jawaban yang paling benar untuk setiap soal pilihan ganda di bawah ini.

1. Bagian neuron yang berfungsi membawa impuls saraf menjauhi badan sel adalah...
A. Dendrit
B. Akson / Neurit
C. Sinapsis
D. Sel Schwann
E. Nodus Ranvier
Kunci: B
Poin: 2

2. Hormon yang berfungsi mengatur kadar gula darah dengan cara mengubah glukosa menjadi glikogen adalah...
A. Adrenalin
B. Insulin
C. Tiroksin
D. Insulin dan Glukagon
E. Estrogen
Kunci: B
Poin: 2

3. [GAMBAR/TABEL: Skema Nefron Ginjal] Proses penyerapan kembali zat-zat yang masih berguna bagi tubuh (reabsorpsi) terjadi di bagian...
A. Glomerulus
B. Tubulus Kontortus Proksimal
C. Lengkung Henle
D. Tubulus Kolektivus
E. Kapsula Bowman
Kunci: B
Poin: 2

4. Tuliskan 3 fungsi utama hati sebagai alat ekskresi dalam metabolisme tubuh manusia!
Jenis: uraian
Poin: 5`
  },
  {
    id: 'history-nat',
    name: 'Kuis Sejarah - Perjuangan Kemerdekaan',
    category: 'Sejarah',
    text: `Judul: Kuis Sejarah Nasional - Detik-Detik Proklamasi
Deskripsi: Evaluasi pemahaman materi sejarah nasional Indonesia.

1. Peristiwa Rengasdengklok pada tanggal 16 Agustus 1945 dilatarbelakangi oleh...
A. Desakan golongan muda agar Soekarno-Hatta segera memproklamasikan kemerdekaan tanpa menunggu PPKI
B. Perintah tentara Jepang untuk menangkap para pemimpin bangsa
C. Perundingan rahasia antara sekutu dan tokoh pergerakan
D. Rencana pembentukan kabinet pertama Republik Indonesia
E. Pengunduran diri Jenderal Koiso dari pemerintahan Jepang
Kunci: A
Poin: 2

2. Naskah Proklamasi Kemerdekaan Indonesia diketik oleh...
A. Sayuti Melik
B. Ahmad Soebardjo
C. Sukarni
D. B.M. Diah
E. Fatmawati
Kunci: A
Poin: 2

3. Siapakah tokoh yang menjahit Bendera Pusaka Sang Saka Merah Putih?
A. Cut Nyak Dien
B. R.A. Kartini
C. Fatmawati Soekarno
D. SK Trimurti
E. Maria Ulfah
Kunci: C
Poin: 2`
  }
];

interface QuestionItem {
  number: number;
  type: 'multiple_choice' | 'short_answer' | 'essay' | 'true_false';
  question_text: string;
  options?: string[];
  correct_answer?: string;
  points: number;
  image_note?: string;
}

interface QuizData {
  title: string;
  description: string;
  shuffle_questions: boolean;
  limit_one_response: boolean;
  show_score: boolean;
  default_points: number;
  questions: QuestionItem[];
  ambiguous_questions: number[];
}

export default function App() {
  const [rawText, setRawText] = useState(SAMPLE_PRESETS[0].text);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedFilePayload, setUploadedFilePayload] = useState<{
    fileData: string;
    mimeType: string;
    fileName: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'editor' | 'preview' | 'script'>('script');
  const [copied, setCopied] = useState(false);

  // Quiz state
  const [quizData, setQuizData] = useState<QuizData>({
    title: 'Ulangan Harian Matematika Kelas 8 - Aljabar & Persamaan',
    description: 'Kerjakan soal-soal berikut dengan teliti. Pilih satu jawaban yang paling tepat untuk pilihan ganda.',
    shuffle_questions: true,
    limit_one_response: true,
    show_score: true,
    default_points: 2,
    questions: [
      {
        number: 1,
        type: 'multiple_choice',
        question_text: 'Bentuk sederhana dari 3(2x - 5) + 4(x + 2) adalah...',
        options: ['A. 10x - 7', 'B. 10x - 15', 'C. 6x - 7', 'D. 10x + 7', 'E. 6x + 7'],
        correct_answer: 'A',
        points: 2
      },
      {
        number: 2,
        type: 'multiple_choice',
        question_text: 'Nilai x yang memenuhi persamaan 2(x + 3) = 3x - 4 adalah...',
        options: ['A. 6', 'B. 8', 'C. 10', 'D. 12', 'E. 14'],
        correct_answer: 'C',
        points: 2
      },
      {
        number: 3,
        type: 'multiple_choice',
        question_text: '[GAMBAR/TABEL: Grafik fungsi kuadrat y = x² − 4x + 3] Tentukan titik potong sumbu x dari fungsi tersebut!',
        options: ['A. (1,0) dan (3,0)', 'B. (-1,0) dan (-3,0)', 'C. (0,1) dan (0,3)', 'D. (2,0) dan (3,0)', 'E. (1,0) dan (-3,0)'],
        correct_answer: 'A',
        points: 3,
        image_note: 'Grafik fungsi kuadrat y = x² − 4x + 3'
      },
      {
        number: 4,
        type: 'essay',
        question_text: 'Sebutkan rumus umum persamaan garis lurus dan jelaskan komponen gradiennya!',
        points: 5
      },
      {
        number: 5,
        type: 'multiple_choice',
        question_text: 'Hasil dari (2x − 3)(x + 4) adalah 2x² + 5x − 12. Apakah pernyataan ini Benar atau Salah?',
        options: ['A. Benar', 'B. Salah'],
        correct_answer: 'A',
        points: 2
      }
    ],
    ambiguous_questions: []
  });

  // Client-side parser (used for presets and HTTP 405 static-preview fallback)
  const parseLocally = (text: string) => {
    try {
      const rawLines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      let title = 'Kuis Google Form';
      let description = 'Silakan kerjakan soal berikut dengan teliti.';

      // Check for a separate "KUNCI JAWABAN" section at the bottom
      const answerKeyMap: Record<number, string> = {};
      let contentLines = rawLines;
      const keyHeaderIdx = rawLines.findIndex(l =>
        /^(kunci\s*jawaban|pembahasan\s*&\s*kunci|kunci\s*:?$)/i.test(l.replace(/[:\-=]/g, ' ').trim())
      );

      if (keyHeaderIdx !== -1) {
        const keyLines = rawLines.slice(keyHeaderIdx + 1);
        contentLines = rawLines.slice(0, keyHeaderIdx);
        for (const kl of keyLines) {
          const matches = kl.matchAll(/(\d+)\s*[\.\):\-]\s*([A-Ea-e])\b/g);
          for (const m of matches) {
            const qNo = parseInt(m[1], 10);
            if (!isNaN(qNo)) {
              answerKeyMap[qNo] = m[2].toUpperCase();
            }
          }
        }
      }

      // Expand lines that have multiple options on one line (e.g. "A. Satu   B. Dua")
      const expandedLines: string[] = [];
      for (const line of contentLines) {
        if (/^[A-Ea-e][\.\)]\s+/.test(line) && /\s{2,}[B-Eb-e][\.\)]\s+/.test(line)) {
          const parts = line.split(/\s{2,}(?=[A-Ea-e][\.\)]\s+)/);
          expandedLines.push(...parts.map(p => p.trim()).filter(Boolean));
        } else {
          expandedLines.push(line);
        }
      }

      const questions: QuestionItem[] = [];
      let currentQ: Partial<QuestionItem> | null = null;
      let currentOptions: string[] = [];
      let sectionType: 'multiple_choice' | 'short_answer' | 'essay' | null = null;

      for (let i = 0; i < expandedLines.length; i++) {
        const line = expandedLines[i];
        if (line.toLowerCase().startsWith('judul:')) {
          title = line.substring(6).trim();
          continue;
        }
        if (line.toLowerCase().startsWith('deskripsi:') || line.toLowerCase().startsWith('petunjuk:')) {
          description = line.replace(/^(deskripsi|petunjuk):\s*/i, '').trim();
          continue;
        }

        // Detect title from early uppercase header lines before first question
        if (questions.length === 0 && !currentQ && i < 3 && !/^\d+[\.\)]\s*/.test(line)) {
          if (title === 'Kuis Google Form' && line.length > 5 && line.length < 120) {
            title = line;
            continue;
          }
        }

        // Detect section type headers
        if (/^(I+|A|B|C|\d+)?\.?\s*(soal\s+)?(uraian|esai|essay)\b/i.test(line)) {
          sectionType = 'essay';
          continue;
        }
        if (/^(I+|A|B|C|\d+)?\.?\s*(soal\s+)?(isian\s+singkat|isian)\b/i.test(line)) {
          sectionType = 'short_answer';
          continue;
        }
        if (/^(I+|A|B|C|\d+)?\.?\s*(soal\s+)?pilihan\s+ganda\b/i.test(line)) {
          sectionType = 'multiple_choice';
          continue;
        }

        // Match question number like "1.", "2.", "1)"
        const qMatch = line.match(/^(\d+)[\.\)]\s*(.*)$/);
        if (qMatch) {
          if (currentQ && currentQ.question_text) {
            if (currentOptions.length > 0) {
              currentQ.options = [...currentOptions];
              currentQ.type = 'multiple_choice';
            } else if (!currentQ.type) {
              currentQ.type = sectionType === 'essay' ? 'essay' : 'short_answer';
            }
            if (!currentQ.correct_answer && currentQ.number && answerKeyMap[currentQ.number]) {
              currentQ.correct_answer = answerKeyMap[currentQ.number];
            }
            questions.push(currentQ as QuestionItem);
          }

          const parsedNum = parseInt(qMatch[1], 10);
          const qText = qMatch[2].trim();
          currentQ = {
            number: !isNaN(parsedNum) ? parsedNum : questions.length + 1,
            question_text: qText,
            points: sectionType === 'essay' ? 0 : 2,
          };
          if (sectionType === 'essay') currentQ.type = 'essay';
          currentOptions = [];
          continue;
        }

        // Match option like A., B., C., D., E.
        const optMatch = line.match(/^([A-Ea-e][\.\)]\s*)/);
        if (optMatch && currentQ) {
          currentOptions.push(line);
          continue;
        }

        // Match kunci
        if (/^(kunci|jawaban)\s*:/i.test(line) && currentQ) {
          const ans = line.replace(/^(kunci|jawaban)\s*:\s*/i, '').trim().toUpperCase();
          currentQ.correct_answer = ans;
          continue;
        }

        // Match poin
        if (/^poin\s*:/i.test(line) && currentQ) {
          const p = parseInt(line.replace(/^poin\s*:\s*/i, '').trim(), 10);
          if (!isNaN(p)) currentQ.points = p;
          continue;
        }

        // Match jenis
        if (/^jenis\s*:/i.test(line) && currentQ) {
          const j = line.replace(/^jenis\s*:\s*/i, '').trim().toLowerCase();
          if (j.includes('uraian') || j.includes('essay')) {
            currentQ.type = 'essay';
          } else if (j.includes('isian') || j.includes('singkat')) {
            currentQ.type = 'short_answer';
          }
          continue;
        }

        // Continuation of question text or last option
        if (currentQ) {
          if (currentOptions.length > 0) {
            currentOptions[currentOptions.length - 1] += ' ' + line;
          } else {
            currentQ.question_text = currentQ.question_text
              ? `${currentQ.question_text} ${line}`
              : line;
          }
        }
      }

      if (currentQ && currentQ.question_text) {
        if (currentOptions.length > 0) {
          currentQ.options = [...currentOptions];
          currentQ.type = 'multiple_choice';
        } else if (!currentQ.type) {
          currentQ.type = sectionType === 'essay' ? 'essay' : 'short_answer';
        }
        if (!currentQ.correct_answer && currentQ.number && answerKeyMap[currentQ.number]) {
          currentQ.correct_answer = answerKeyMap[currentQ.number];
        }
        questions.push(currentQ as QuestionItem);
      }

      if (questions.length === 0) {
        questions.push({
          number: 1,
          type: 'multiple_choice',
          question_text: text.substring(0, 200) || 'Pertanyaan contoh',
          options: ['A. Pilihan A', 'B. Pilihan B', 'C. Pilihan C', 'D. Pilihan D'],
          correct_answer: '',
          points: 2,
        });
      }

      setQuizData({
        title,
        description,
        shuffle_questions: true,
        limit_one_response: true,
        show_score: true,
        default_points: 2,
        questions,
        ambiguous_questions: [],
      });
    } catch (err) {
      console.error('Local parse error:', err);
    }
  };

  const base64ToArrayBuffer = (dataUrl: string): ArrayBuffer => {
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  };

  const extractTextFromPdfBuffer = async (arrayBuffer: ArrayBuffer): Promise<string> => {
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    const pdf = await loadingTask.promise;
    const pageTexts: string[] = [];

    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | null = null;

      for (const item of content.items as any[]) {
        if (!('str' in item)) continue;
        const y = item.transform ? Math.round(item.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = item.str;
        } else {
          const needsSpace =
            currentLine &&
            item.str &&
            !currentLine.endsWith(' ') &&
            !item.str.startsWith(' ');
          currentLine += (needsSpace ? ' ' : '') + item.str;
        }
        if (item.hasEOL) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = '';
          lastY = null;
        } else {
          lastY = y;
        }
      }
      if (currentLine.trim()) lines.push(currentLine.trim());
      pageTexts.push(lines.join('\n'));
    }

    return pageTexts.join('\n\n').trim();
  };

  const parseWithServer = async (payload: {
    rawText?: string;
    fileData?: string;
    mimeType?: string;
    fileName?: string;
  }) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/parse-quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.status === 405 || res.status === 404 || res.status === 501) {
        // Static/Cloudflare host without active AI backend — handle in-browser!
        const lowerName = (payload.fileName || '').toLowerCase();
        const isDocx =
          lowerName.endsWith('.docx') ||
          (payload.mimeType || '').includes('wordprocessingml');
        const isDoc =
          !isDocx &&
          (lowerName.endsWith('.doc') || (payload.mimeType || '').includes('msword'));
        const isPdf =
          lowerName.endsWith('.pdf') || (payload.mimeType || '').includes('pdf');

        if (payload.rawText) {
          parseLocally(payload.rawText);
          setActiveTab('editor');
          setError(
            res.status === 501
              ? 'Mode Lokal: GEMINI_API_KEY belum diatur di Cloudflare Pages, sehingga soal diproses langsung di browser.'
              : 'Mode Lokal: Soal berhasil diproses otomatis langsung di browser. Periksa hasil pada tab Editor Soal.'
          );
          return;
        }

        if (payload.fileData && isDocx) {
          const arrayBuffer = base64ToArrayBuffer(payload.fileData);
          const result = await mammoth.extractRawText({ arrayBuffer });
          const extracted = (result.value || '').trim();
          if (!extracted) {
            throw new Error(
              'File .docx kosong atau teks tidak terbaca. Silakan salin isi soal langsung ke kotak teks.'
            );
          }
          setRawText(extracted);
          parseLocally(extracted);
          setActiveTab('editor');
          setError(
            'Mode Lokal: Dokumen Word (.docx) berhasil diekstrak dan diproses langsung di browser.'
          );
          return;
        }

        if (payload.fileData && isPdf) {
          const arrayBuffer = base64ToArrayBuffer(payload.fileData);
          const extracted = await extractTextFromPdfBuffer(arrayBuffer);
          if (!extracted) {
            throw new Error(
              'PDF ini tampak berupa hasil scan gambar tanpa teks. Aktifkan GEMINI_API_KEY di server/Cloudflare Pages untuk membaca PDF scan, atau salin teks soal ke kotak teks.'
            );
          }
          setRawText(extracted);
          parseLocally(extracted);
          setActiveTab('editor');
          setError(
            'Mode Lokal: Dokumen PDF berhasil diekstrak dan diproses langsung di browser.'
          );
          return;
        }

        if (payload.fileData && isDoc) {
          const arrayBuffer = base64ToArrayBuffer(payload.fileData);
          const decoder = new TextDecoder('latin1');
          const extracted = decoder
            .decode(arrayBuffer)
            .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
            .replace(/\s{3,}/g, '\n')
            .trim();
          if (!extracted || extracted.length < 20) {
            throw new Error(
              'Format .doc lama tidak terbaca sempurna di browser. Simpan ulang sebagai .docx atau .pdf lalu unggah kembali.'
            );
          }
          setRawText(extracted);
          parseLocally(extracted);
          setActiveTab('editor');
          setError(
            'Mode Lokal: Dokumen .doc berhasil diekstrak di browser. Silakan periksa hasilnya di Editor Soal.'
          );
          return;
        }

        throw new Error(
          'Format file tidak didukung pada mode lokal. Gunakan file .pdf, .docx, .txt, atau tempel teks soal.'
        );
      }

      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json')
        ? await res.json()
        : { error: await res.text() };

      if (!res.ok) {
        throw new Error(data.error || `Gagal memproses paket soal (HTTP ${res.status}).`);
      }

      setQuizData({
        title: data.title || 'Kuis Google Form',
        description: data.description || '',
        shuffle_questions: Boolean(data.shuffle_questions),
        limit_one_response: data.limit_one_response !== undefined ? Boolean(data.limit_one_response) : true,
        show_score: data.show_score !== undefined ? Boolean(data.show_score) : true,
        default_points: data.default_points || 2,
        questions: Array.isArray(data.questions) ? data.questions : [],
        ambiguous_questions: Array.isArray(data.ambiguous_questions) ? data.ambiguous_questions : [],
      });

      if (data.extractedText) {
        setRawText(data.extractedText);
      }
      setActiveTab('editor');
    } catch (err: any) {
      console.error('AI Parse Error:', err);
      setError(err.message || 'Gagal memproses paket soal dengan AI. Silakan coba lagi.');
    } finally {
      setLoading(false);
    }
  };

  const handleParseAI = async () => {
    if (uploadedFilePayload) {
      await parseWithServer(uploadedFilePayload);
    } else {
      await parseWithServer({ rawText });
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Allow re-selecting the same file later
    e.target.value = '';

    setUploadedFileName(file.name);
    setError(null);
    const reader = new FileReader();
    const lowerName = file.name.toLowerCase();
    const isText = file.type === 'text/plain' || lowerName.endsWith('.txt') || lowerName.endsWith('.md');
    const isDocx =
      lowerName.endsWith('.docx') ||
      file.type.includes('wordprocessingml');

    if (isText) {
      setUploadedFilePayload(null);
      reader.onload = async (event) => {
        const content = event.target?.result as string;
        if (content) {
          setRawText(content);
          await parseWithServer({ rawText: content });
        }
      };
      reader.readAsText(file);
    } else if (isDocx) {
      setUploadedFilePayload(null);
      reader.onload = async (event) => {
        const arrayBuffer = event.target?.result as ArrayBuffer;
        if (arrayBuffer) {
          try {
            const result = await mammoth.extractRawText({ arrayBuffer });
            const extracted = (result.value || '').trim();
            if (!extracted) {
              setError('File .docx kosong atau tidak terbaca.');
              return;
            }
            setRawText(extracted);
            await parseWithServer({ rawText: extracted, fileName: file.name });
          } catch (err: any) {
            setError(err?.message || 'Gagal membaca file .docx.');
          }
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      reader.onload = async (event) => {
        const base64Data = event.target?.result as string;
        if (base64Data) {
          const detectedMime =
            file.type ||
            (lowerName.endsWith('.pdf')
              ? 'application/pdf'
              : 'application/msword');
          const payload = {
            fileData: base64Data,
            mimeType: detectedMime,
            fileName: file.name,
          };
          setUploadedFilePayload(payload);
          await parseWithServer(payload);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  // Generate Google Apps Script Code according to strict prompt rules
  const generateAppsScriptCode = () => {
    const { title, description, shuffle_questions, limit_one_response, show_score, questions } = quizData;
    const esc = (val: string) => JSON.stringify(val ?? '');

    let code = `/**
 * @license
 * Dibuat otomatis oleh File to Google Form (Admin Master: Aspian La Ode Madimu S.Pd Gr)
 * Petunjuk: Buka https://script.google.com, buat proyek baru, tempel kode ini, lalu jalankan fungsi buatKuis().
 */

function buatKuis() {
  // 1. Inisialisasi Google Form
  var form = FormApp.create(${esc(title)});
  
  form.setDescription(${esc(description)});
  
  // 2. Aktifkan mode kuis
  form.setIsQuiz(true);
  
  // Pengaturan Opsional
  form.setShuffleQuestions(${shuffle_questions ? 'true' : 'false'});
  form.setLimitOneResponsePerUser(${limit_one_response ? 'true' : 'false'});
  form.setPublishingSummary(${show_score ? 'true' : 'false'});
  form.setCollectEmail(true);

  // 3. Bagian Awal: Identitas Responden (Wajib diisi)
  var nameItem = form.addTextItem();
  nameItem.setTitle('Nama Lengkap');
  nameItem.setRequired(true);

  var classItem = form.addTextItem();
  classItem.setTitle('Kelas');
  classItem.setRequired(true);

  var numberItem = form.addTextItem();
  numberItem.setTitle('Nomor Absen');
  numberItem.setRequired(true);

  // Pemisah Bagian / Halaman Soal
  form.addPageBreakItem().setTitle('Soal Kuis').setHelpText('Jawablah pertanyaan berikut dengan benar.');

  // 4. Konversi Soal Kuis (${questions.length} Soal)
`;

    questions.forEach((q, idx) => {
      const qNum = q.number || idx + 1;
      const qTitleExpr = esc(q.question_text);
      const points = q.points || 2;

      code += `\n  // Soal Nomor ${qNum}\n`;

      if (q.type === 'multiple_choice' || q.type === 'true_false') {
        code += `  var q${qNum} = form.addMultipleChoiceItem();\n`;
        code += `  q${qNum}.setTitle(${qTitleExpr});\n`;
        code += `  q${qNum}.setRequired(true);\n`;
        
        const choices = q.options && q.options.length > 0 
          ? q.options 
          : ['A. Pilihan A', 'B. Pilihan B', 'C. Pilihan C', 'D. Pilihan D'];
        
        code += `  var choices${qNum} = [\n`;
        choices.forEach((opt, oIdx) => {
          const isCorrect = q.correct_answer && (
            opt.trim().toUpperCase().startsWith(q.correct_answer.toUpperCase() + '.') ||
            opt.trim().toUpperCase().startsWith(q.correct_answer.toUpperCase() + ')') ||
            opt.trim().toUpperCase() === q.correct_answer.toUpperCase()
          );
          code += `    q${qNum}.createChoice(${esc(opt)}${isCorrect ? ', true' : ''})${oIdx < choices.length - 1 ? ',' : ''}\n`;
        });
        code += `  ];\n`;
        code += `  q${qNum}.setChoices(choices${qNum});\n`;
        code += `  q${qNum}.setPoints(${points});\n`;

      } else if (q.type === 'short_answer') {
        code += `  var q${qNum} = form.addTextItem();\n`;
        code += `  q${qNum}.setTitle(${qTitleExpr});\n`;
        code += `  q${qNum}.setRequired(true);\n`;
        code += `  q${qNum}.setPoints(${points});\n`;

      } else if (q.type === 'essay') {
        code += `  var q${qNum} = form.addParagraphTextItem();\n`;
        code += `  q${qNum}.setTitle(${qTitleExpr});\n`;
        code += `  q${qNum}.setRequired(true);\n`;
      }
    });

    code += `
  // 5. Output URL Form yang Berhasil Dibuat
  Logger.log('Edit URL: ' + form.getEditUrl());
  Logger.log('Published URL: ' + form.getPublishedUrl());
}
`;

    return code;
  };

  const appsScriptCode = generateAppsScriptCode();

  // Statistics
  const mcCount = quizData.questions.filter(q => q.type === 'multiple_choice' || q.type === 'true_false').length;
  const shortCount = quizData.questions.filter(q => q.type === 'short_answer').length;
  const essayCount = quizData.questions.filter(q => q.type === 'essay').length;
  const imageNotesList = quizData.questions
    .map((q, idx) => ({ num: q.number || idx + 1, text: q.question_text }))
    .filter(item => item.text.includes('[GAMBAR/TABEL') || item.text.includes('gambar') || item.text.includes('tabel'));

  const handleCopyCode = () => {
    navigator.clipboard.writeText(appsScriptCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleDownloadFile = () => {
    const blob = new Blob([appsScriptCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `BuatKuis_${quizData.title.replace(/[^a-zA-Z0-9]/g, '_')}.gs`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-indigo-500 selection:text-white">
      {/* Top Navigation / Header */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-50 px-6 py-4 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/30">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold bg-gradient-to-r from-indigo-400 via-purple-300 to-pink-400 bg-clip-text text-transparent">
              File to Google Form
            </h1>
            <p className="text-xs text-slate-400">Admin Master: Aspian La Ode Madimu S.Pd Gr</p>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center bg-slate-950/80 p-1.5 rounded-xl border border-slate-800 shadow-inner">
          <button
            onClick={() => setActiveTab('editor')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'editor'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            <Edit3 className="w-4 h-4" />
            1. Input & Editor Soal ({quizData.questions.length})
          </button>
          <button
            onClick={() => setActiveTab('preview')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'preview'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            2. Pratinjau Kuis
          </button>
          <button
            onClick={() => setActiveTab('script')}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'script'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            <Code className="w-4 h-4" />
            3. Kode Google Apps Script
          </button>
        </div>
      </header>

      {/* Main Content Body */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        
        {/* Left Column: Preset & Upload / Source Material */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 shadow-xl backdrop-blur">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-400" />
                Paket Soal (PDF, Word, atau Teks)
              </h2>
              <label className="cursor-pointer bg-indigo-600 hover:bg-indigo-500 text-white text-xs px-3.5 py-2 rounded-xl shadow-md shadow-indigo-600/25 transition-all flex items-center gap-1.5 font-medium">
                <FileUp className="w-4 h-4" />
                {uploadedFileName ? 'Ganti File' : 'Unggah PDF / DOC'}
                <input 
                  type="file" 
                  accept=".pdf,.doc,.docx,.txt,.md" 
                  onChange={handleFileUpload} 
                  className="hidden" 
                />
              </label>
            </div>

            {uploadedFileName && (
              <div className="mb-3 p-2.5 rounded-xl bg-indigo-950/40 border border-indigo-500/30 flex items-center justify-between text-xs text-indigo-200 gap-2">
                <div className="flex items-center gap-2 truncate">
                  <FileCheck className="w-4 h-4 text-indigo-400 shrink-0" />
                  <span className="truncate font-medium">{uploadedFileName}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] bg-indigo-500/20 px-2 py-0.5 rounded text-indigo-300">
                    {loading ? 'Memproses...' : 'Terlampir'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setUploadedFileName(null);
                      setUploadedFilePayload(null);
                    }}
                    className="text-slate-400 hover:text-rose-400 transition-colors"
                    title="Hapus lampiran"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Presets */}
            <div className="mb-4">
              <p className="text-xs text-slate-400 mb-2">Atau Pilih Sampel Soal Cepat:</p>
              <div className="grid grid-cols-1 gap-2">
                {SAMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    onClick={() => {
                      setRawText(preset.text);
                      setUploadedFileName(null);
                      setUploadedFilePayload(null);
                      setError(null);
                      parseLocally(preset.text);
                    }}
                    className="text-left p-3 rounded-xl bg-slate-950/60 hover:bg-indigo-950/30 border border-slate-800/60 hover:border-indigo-500/40 transition-all flex items-center justify-between group"
                  >
                    <div>
                      <span className="text-xs font-medium text-indigo-400 block mb-0.5">{preset.category}</span>
                      <span className="text-sm text-slate-200 font-semibold group-hover:text-white">{preset.name}</span>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-indigo-400 transition-transform group-hover:translate-x-0.5" />
                  </button>
                ))}
              </div>
            </div>

            {/* Raw Textarea */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-300">Teks Soal / Catatan Dokumen:</label>
                <span className="text-[10px] text-slate-500">Bisa edit atau tempel teks langsung</span>
              </div>
              <textarea
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                rows={10}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-200 font-mono focus:outline-none focus:border-indigo-500 transition-all"
                placeholder="Tempel teks soal atau unggah file PDF/DOC di atas..."
              />
            </div>

            {error && (
              <div className="mt-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              onClick={handleParseAI}
              disabled={loading}
              className="mt-4 w-full bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-medium py-2.5 px-4 rounded-xl text-xs shadow-lg shadow-indigo-600/25 flex items-center justify-center gap-2 transition-all disabled:opacity-50"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Gemini AI sedang membaca & memproses dokumen...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Parse & Generate Soal dengan AI</span>
                </>
              )}
            </button>
          </div>

          {/* Form Settings Box */}
          <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 shadow-xl backdrop-blur">
            <h3 className="text-sm font-semibold text-slate-200 mb-3 flex items-center gap-2">
              <Settings className="w-4 h-4 text-indigo-400" />
              Pengaturan Kuis
            </h3>
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between p-2 rounded-lg bg-slate-950/40 border border-slate-800/50">
                <span className="text-slate-300">Acak Urutan Soal</span>
                <button
                  onClick={() => setQuizData({ ...quizData, shuffle_questions: !quizData.shuffle_questions })}
                  className={`w-10 h-6 rounded-full transition-colors relative p-1 ${quizData.shuffle_questions ? 'bg-indigo-600' : 'bg-slate-800'}`}
                >
                  <div className={`w-4 h-4 rounded-full bg-white transition-transform ${quizData.shuffle_questions ? 'translate-x-4' : 'translate-x-0'}`} />
                </button>
              </div>

              <div className="flex items-center justify-between p-2 rounded-lg bg-slate-950/40 border border-slate-800/50">
                <span className="text-slate-300">Batasi 1 Kali Jawab (Limit 1 Response)</span>
                <button
                  onClick={() => setQuizData({ ...quizData, limit_one_response: !quizData.limit_one_response })}
                  className={`w-10 h-6 rounded-full transition-colors relative p-1 ${quizData.limit_one_response ? 'bg-indigo-600' : 'bg-slate-800'}`}
                >
                  <div className={`w-4 h-4 rounded-full bg-white transition-transform ${quizData.limit_one_response ? 'translate-x-4' : 'translate-x-0'}`} />
                </button>
              </div>

              <div className="flex items-center justify-between p-2 rounded-lg bg-slate-950/40 border border-slate-800/50">
                <span className="text-slate-300">Tampilkan Nilai Setelah Submit</span>
                <button
                  onClick={() => setQuizData({ ...quizData, show_score: !quizData.show_score })}
                  className={`w-10 h-6 rounded-full transition-colors relative p-1 ${quizData.show_score ? 'bg-indigo-600' : 'bg-slate-800'}`}
                >
                  <div className={`w-4 h-4 rounded-full bg-white transition-transform ${quizData.show_score ? 'translate-x-4' : 'translate-x-0'}`} />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Tab View (Editor / Preview / Script) */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          
          {/* TAB 1: EDITOR */}
          {activeTab === 'editor' && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
              <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 shadow-xl backdrop-blur space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <h2 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                    <Edit3 className="w-4 h-4 text-indigo-400" />
                    Editor Metadata & Soal Kuis
                  </h2>
                  <div className="flex items-center gap-2">
                    <span className="text-xs bg-indigo-500/10 text-indigo-400 border border-indigo-500/30 px-2.5 py-1 rounded-full font-medium">
                      {quizData.questions.length} Soal Total
                    </span>
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="text-xs font-medium text-slate-300 block mb-1">Judul Kuis:</label>
                    <input
                      type="text"
                      value={quizData.title}
                      onChange={(e) => setQuizData({ ...quizData, title: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-slate-300 block mb-1">Deskripsi / Petunjuk Pengerjaan:</label>
                    <textarea
                      value={quizData.description}
                      onChange={(e) => setQuizData({ ...quizData, description: e.target.value })}
                      rows={2}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* Question list */}
              <div className="space-y-3">
                {quizData.questions.map((q, idx) => {
                  const qNum = q.number || idx + 1;
                  return (
                    <div key={idx} className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-4 shadow-lg backdrop-blur space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-lg bg-indigo-600/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center text-xs font-bold">
                            {qNum}
                          </span>
                          <span className="text-xs uppercase font-semibold text-slate-400 px-2 py-0.5 bg-slate-950 rounded border border-slate-800">
                            {q.type === 'multiple_choice' ? 'Pilihan Ganda' : q.type === 'true_false' ? 'Benar / Salah' : q.type === 'short_answer' ? 'Isian Singkat' : 'Uraian / Esai'}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="flex items-center gap-1.5 text-xs text-slate-400">
                            <span>Poin:</span>
                            <input
                              type="number"
                              value={q.points}
                              onChange={(e) => {
                                const newQs = [...quizData.questions];
                                newQs[idx].points = parseInt(e.target.value) || 0;
                                setQuizData({ ...quizData, questions: newQs });
                              }}
                              className="w-12 bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 text-center text-xs text-slate-200"
                            />
                          </div>
                          <button
                            onClick={() => {
                              const newQs = quizData.questions.filter((_, i) => i !== idx);
                              setQuizData({ ...quizData, questions: newQs });
                            }}
                            className="text-slate-500 hover:text-rose-400 transition-colors p-1"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <textarea
                        value={q.question_text}
                        onChange={(e) => {
                          const newQs = [...quizData.questions];
                          newQs[idx].question_text = e.target.value;
                          setQuizData({ ...quizData, questions: newQs });
                        }}
                        rows={2}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                      />

                      {/* Options if multiple choice */}
                      {q.options && q.options.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                          {q.options.map((opt, oIdx) => {
                            const isCorrect = q.correct_answer && (
                              opt.trim().toUpperCase().startsWith(q.correct_answer.toUpperCase() + '.') ||
                              opt.trim().toUpperCase().startsWith(q.correct_answer.toUpperCase() + ')') ||
                              opt.trim().toUpperCase() === q.correct_answer.toUpperCase()
                            );
                            return (
                              <div key={oIdx} className={`flex items-center gap-2 p-2 rounded-xl border text-xs ${isCorrect ? 'bg-emerald-950/20 border-emerald-500/40 text-emerald-300' : 'bg-slate-950/40 border-slate-800/60 text-slate-300'}`}>
                                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${isCorrect ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-400'}`}>
                                  {String.fromCharCode(65 + oIdx)}
                                </span>
                                <input
                                  type="text"
                                  value={opt}
                                  onChange={(e) => {
                                    const newQs = [...quizData.questions];
                                    if (newQs[idx].options) {
                                      newQs[idx].options![oIdx] = e.target.value;
                                    }
                                    setQuizData({ ...quizData, questions: newQs });
                                  }}
                                  className="w-full bg-transparent border-none focus:outline-none text-slate-200 text-xs"
                                />
                                {isCorrect && (
                                  <span className="text-[10px] bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 rounded font-medium shrink-0">Kunci</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Correct answer indicator */}
                      {q.correct_answer && (
                        <div className="text-[11px] text-emerald-400 font-medium flex items-center gap-1.5 pt-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Kunci Jawaban: {q.correct_answer}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}

          {/* TAB 2: PREVIEW */}
          {activeTab === 'preview' && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
              <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-6 shadow-xl backdrop-blur space-y-6">
                {/* Form header preview */}
                <div className="border-b border-indigo-500/30 pb-4">
                  <span className="text-[10px] uppercase font-bold tracking-widest bg-indigo-500/10 text-indigo-400 border border-indigo-500/30 px-2.5 py-1 rounded-full">
                    Pratinjau Google Form Kuis
                  </span>
                  <h2 className="text-xl font-bold text-slate-100 mt-2">{quizData.title}</h2>
                  <p className="text-xs text-slate-400 mt-1">{quizData.description}</p>
                </div>

                {/* Mandatory respondent info fields */}
                <div className="space-y-3 bg-slate-950/60 p-4 rounded-xl border border-slate-800/80">
                  <div className="text-xs font-semibold text-indigo-400 mb-2">Informasi Responden (Wajib):</div>
                  <div className="space-y-2">
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Nama Lengkap *</label>
                      <input type="text" disabled placeholder="Jawaban anda..." className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-xs text-slate-500" />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Kelas *</label>
                        <input type="text" disabled placeholder="Contoh: 8A" className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-xs text-slate-500" />
                      </div>
                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Nomor Absen *</label>
                        <input type="text" disabled placeholder="Contoh: 15" className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-xs text-slate-500" />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Questions preview */}
                <div className="space-y-4">
                  {quizData.questions.map((q, idx) => {
                    const qNum = q.number || idx + 1;
                    return (
                      <div key={idx} className="bg-slate-950/60 border border-slate-800/80 rounded-xl p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-300 whitespace-pre-wrap">
                            {qNum}. {q.question_text}
                          </span>
                          <span className="text-[10px] bg-slate-900 text-slate-400 px-2 py-0.5 rounded shrink-0 border border-slate-800">
                            {q.points} Poin
                          </span>
                        </div>

                        {q.options && q.options.length > 0 && (
                          <div className="space-y-2 pl-2">
                            {q.options.map((opt, oIdx) => (
                              <label key={oIdx} className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                                <input type="radio" name={`preview-q-${qNum}`} className="text-indigo-600 focus:ring-indigo-500 bg-slate-900 border-slate-700" />
                                <span>{opt}</span>
                              </label>
                            ))}
                          </div>
                        )}

                        {q.type === 'short_answer' && (
                          <input type="text" disabled placeholder="Jawaban singkat..." className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-xs text-slate-500" />
                        )}

                        {q.type === 'essay' && (
                          <textarea disabled rows={3} placeholder="Jawaban uraian / esai..." className="w-full bg-slate-900 border border-slate-800 rounded-lg p-2 text-xs text-slate-500" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 3: SCRIPT GENERATOR & EXPORT */}
          {activeTab === 'script' && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
              
              {/* Summary stats card */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 text-center">
                  <span className="text-[10px] text-slate-400 block mb-1">Total Soal</span>
                  <span className="text-lg font-bold text-indigo-400">{quizData.questions.length}</span>
                </div>
                <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 text-center">
                  <span className="text-[10px] text-slate-400 block mb-1">Pilihan Ganda</span>
                  <span className="text-lg font-bold text-emerald-400">{mcCount}</span>
                </div>
                <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 text-center">
                  <span className="text-[10px] text-slate-400 block mb-1">Isian & Esai</span>
                  <span className="text-lg font-bold text-amber-400">{shortCount + essayCount}</span>
                </div>
                <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 text-center">
                  <span className="text-[10px] text-slate-400 block mb-1">Mode Kuis</span>
                  <span className="text-sm font-semibold text-violet-400 mt-1 block">Aktif (Auto Score)</span>
                </div>
              </div>

              {/* Checklist manual jika ada gambar */}
              {imageNotesList.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 text-xs text-amber-200 space-y-2">
                  <div className="font-semibold flex items-center gap-2 text-amber-300">
                    <AlertCircle className="w-4 h-4" />
                    <span>Perhatian: Soal dengan Gambar / Tabel / Rumus (Cek Manual)</span>
                  </div>
                  <p className="text-amber-200/80">
                    Google Apps Script tidak dapat otomatis menyisipkan gambar dari file lokal. Soal berikut mengandung tag gambar/tabel dan perlu ditambahkan gambarnya secara manual setelah form terbuat:
                  </p>
                  <ul className="list-disc list-inside space-y-1 font-mono text-[11px]">
                    {imageNotesList.map((item, i) => (
                      <li key={i}>Soal No. {item.num} (Cek teks: "{item.text.substring(0, 60)}...")</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Code Viewer Container */}
              <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 shadow-xl backdrop-blur space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Code className="w-4 h-4 text-indigo-400" />
                    <h2 className="text-sm font-semibold text-slate-200">Kode Google Apps Script (.gs)</h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleCopyCode}
                      className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow-md shadow-indigo-600/30 transition-all"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Berhasil Disalin!' : 'Salin Kode'}
                    </button>
                    <button
                      onClick={handleDownloadFile}
                      className="bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border border-slate-700 transition-all"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Unduh .gs
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <pre className="bg-slate-950 border border-slate-800 rounded-xl p-4 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-[450px] leading-relaxed">
                    {appsScriptCode}
                  </pre>
                </div>

                {/* Instructions Box */}
                <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-2 text-xs">
                  <div className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <HelpIcon className="w-4 h-4 text-indigo-400" />
                    <span>Cara Menjalankan di Google Apps Script:</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-slate-400">
                    <li>Buka <a href="https://script.google.com" target="_blank" rel="noreferrer" className="text-indigo-400 underline inline-flex items-center gap-0.5">script.google.com <ExternalLink className="w-3 h-3" /></a> dan buat proyek baru.</li>
                    <li>Hapus semua kode bawaan, lalu tempelkan kode di atas.</li>
                    <li>Klik tombol <strong className="text-slate-200">Run / Jalankan</strong> (atau fungsi <code className="text-indigo-300">buatKuis</code>).</li>
                    <li>Berikan izin akses (permissions) Google Form saat diminta.</li>
                    <li>Lihat hasil URL Edit dan Published Google Form di menu <strong className="text-slate-200">Execution Log</strong> (Ctrl+Enter).</li>
                  </ol>
                </div>
              </div>

            </motion.div>
          )}

        </div>

      </main>

      {/* Footer */}
      <footer className="border-t border-slate-900 bg-slate-950 py-4 text-center text-xs text-slate-500 space-y-1">
        <div>File to Google Form • Generator Google Form & Apps Script Otomatis</div>
        <div className="text-indigo-400 font-medium">Admin Master: Aspian La Ode Madimu S.Pd Gr</div>
      </footer>
    </div>
  );
}
