import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  ImagePlus,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  convertValidatedRowsToQuestions,
  downloadCorrectedImportWorkbook,
  downloadQuestionTemplate,
  parseSpreadsheetFile,
  validateImportRows,
  type ParsedImportRow,
} from '../../lib/questionImport';
import {
  bulkImportQuestions,
  deleteQuestion,
  fetchQuestionsWithKeys,
  saveQuestion,
  uploadQuestionImage,
} from '../../services/firestoreService';
import type {
  DifficultyLevel,
  QuestionOption,
  QuestionType,
  QuestionWithKey,
} from '../../types/exam';

export function AdminQuestionBank() {
  const { firebaseUser } = useAuth();
  const [questions, setQuestions] = useState<QuestionWithKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [topicFilter, setTopicFilter] = useState('all');
  const [difficultyFilter, setDifficultyFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');

  // Editor modal
  const [showEditor, setShowEditor] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [questionText, setQuestionText] = useState('');
  const [questionType, setQuestionType] = useState<QuestionType>('single_choice');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [correctOptions, setCorrectOptions] = useState<string[]>(['A']);
  const [marks, setMarks] = useState('2');
  const [negativeMarks, setNegativeMarks] = useState('0.5');
  const [explanation, setExplanation] = useState('');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('Medium');
  const [topic, setTopic] = useState('General');
  const [category, setCategory] = useState('General');
  const [imageUrl, setImageUrl] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  // Preview modal
  const [previewQ, setPreviewQ] = useState<QuestionWithKey | null>(null);

  // Bulk import modal
  const [showImport, setShowImport] = useState(false);
  const [importHeaderError, setImportHeaderError] = useState<string | null>(null);
  const [importRows, setImportRows] = useState<ParsedImportRow[]>([]);
  const [importFilter, setImportFilter] = useState<'all' | 'invalid' | 'valid'>('all');
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deletingQuestion, setDeletingQuestion] = useState<QuestionWithKey | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadQuestions = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchQuestionsWithKeys(600);
      setQuestions(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load question bank.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQuestions();
  }, []);

  const topics = useMemo(() => {
    const s = new Set<string>();
    questions.forEach((q) => {
      if (q.topic) s.add(q.topic);
    });
    return Array.from(s).sort();
  }, [questions]);

  const existingTextsSet = useMemo(() => {
    const s = new Set<string>();
    questions.forEach((q) => s.add(q.questionText.trim().toLowerCase().replace(/\s+/g, ' ')));
    return s;
  }, [questions]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return questions.filter((item) => {
      if (topicFilter !== 'all' && item.topic !== topicFilter) return false;
      if (difficultyFilter !== 'all' && item.difficulty !== difficultyFilter) return false;
      if (typeFilter !== 'all' && item.questionType !== typeFilter) return false;
      if (!q) return true;
      return (
        item.questionText.toLowerCase().includes(q) ||
        item.topic.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [questions, search, topicFilter, difficultyFilter, typeFilter]);

  const openCreateModal = () => {
    setEditingId(null);
    setQuestionText('');
    setQuestionType('single_choice');
    setOptA('');
    setOptB('');
    setOptC('');
    setOptD('');
    setCorrectOptions(['A']);
    setMarks('2');
    setNegativeMarks('0.5');
    setExplanation('');
    setDifficulty('Medium');
    setTopic('General');
    setCategory('General');
    setImageUrl('');
    setEditorError(null);
    setShowEditor(true);
  };

  const openEditModal = (q: QuestionWithKey) => {
    setEditingId(q.id);
    setQuestionText(q.questionText);
    setQuestionType(q.questionType);
    const map = new Map(q.options.map((o) => [o.key, o.text]));
    setOptA(map.get('A') || '');
    setOptB(map.get('B') || '');
    setOptC(map.get('C') || '');
    setOptD(map.get('D') || '');
    setCorrectOptions(q.correctOptions);
    setMarks(String(q.marks));
    setNegativeMarks(String(q.negativeMarks));
    setExplanation(q.explanation || '');
    setDifficulty(q.difficulty);
    setTopic(q.topic || 'General');
    setCategory(q.category || 'General');
    setImageUrl(q.imageUrl || '');
    setEditorError(null);
    setShowEditor(true);
  };

  const handleImageUpload = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setEditorError('Only image files (PNG, JPG, GIF, WebP) can be attached.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setEditorError('Image file size must not exceed 5 MB.');
      return;
    }
    setUploadingImg(true);
    setEditorError(null);
    try {
      const targetId = editingId || `q_${Date.now()}`;
      const url = await uploadQuestionImage(file, targetId);
      setImageUrl(url);
    } catch (err) {
      setEditorError(
        err instanceof Error
          ? `Image upload failed: ${err.message}. Ensure Firebase Storage is enabled in Firebase Console.`
          : 'Image upload failed.'
      );
    } finally {
      setUploadingImg(false);
    }
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setEditorError(null);

    const trimmedText = questionText.trim();
    if (!trimmedText || trimmedText.length > 4000) {
      setEditorError('Question text must be between 1 and 4000 characters.');
      return;
    }
    if (explanation.trim().length > 4000) {
      setEditorError('Explanation must not exceed 4000 characters.');
      return;
    }
    const trimmedImage = imageUrl.trim();
    if (trimmedImage) {
      if (!/^https?:\/\//i.test(trimmedImage)) {
        setEditorError('Image URL must start with http:// or https://');
        return;
      }
      if (trimmedImage.length > 1000) {
        setEditorError('Image URL must not exceed 1000 characters.');
        return;
      }
    }

    const options: QuestionOption[] = [];
    if (questionType === 'true_false') {
      options.push({ key: 'A', text: 'True' }, { key: 'B', text: 'False' });
    } else {
      if (optA.trim()) options.push({ key: 'A', text: optA.trim() });
      if (optB.trim()) options.push({ key: 'B', text: optB.trim() });
      if (optC.trim()) options.push({ key: 'C', text: optC.trim() });
      if (optD.trim()) options.push({ key: 'D', text: optD.trim() });
    }

    if (options.length < 2) {
      setEditorError('Provide at least two answer options.');
      return;
    }

    const validKeys = new Set(options.map((o) => o.key));
    const filteredCorrect = correctOptions.filter((k) => validKeys.has(k));
    if (filteredCorrect.length === 0) {
      setEditorError('Select at least one valid correct option.');
      return;
    }

    const m = Number(marks);
    const nm = Number(negativeMarks);
    if (!Number.isFinite(m) || m <= 0 || m > 1000 || !Number.isFinite(nm) || nm < 0 || nm > 1000) {
      setEditorError('Marks must be between 0.01 and 1000, and negative marks between 0 and 1000.');
      return;
    }

    setSaving(true);
    try {
      const id = editingId || `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await saveQuestion(
        {
          id,
          questionText: trimmedText,
          questionType,
          options,
          marks: m,
          negativeMarks: nm,
          difficulty,
          topic,
          category,
          imageUrl: trimmedImage,
          correctOptions:
            questionType === 'multiple_select' ? filteredCorrect : [filteredCorrect[0]],
          explanation: explanation.trim(),
        },
        !editingId,
        firebaseUser.uid,
        firebaseUser.email || 'admin'
      );
      setShowEditor(false);
      await loadQuestions();
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : 'Unable to save question.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!firebaseUser || !deletingQuestion) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteQuestion(deletingQuestion.id, firebaseUser.uid, firebaseUser.email || 'admin');
      setDeletingQuestion(null);
      await loadQuestions();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete question.');
    } finally {
      setDeleting(false);
    }
  };

  // --- Bulk Import Handlers ---
  const handleSpreadsheetUpload = async (file: File) => {
    setImportHeaderError(null);
    try {
      const parsed = await parseSpreadsheetFile(file, existingTextsSet);
      if (parsed.headerError) {
        setImportHeaderError(parsed.headerError);
        setImportRows([]);
        return;
      }
      setImportRows(parsed.rows);
    } catch (err) {
      setImportHeaderError(err instanceof Error ? err.message : 'Unable to read spreadsheet file.');
      setImportRows([]);
    }
  };

  const updateImportRowField = (
    rowIndex: number,
    field: keyof Omit<ParsedImportRow, 'rowNumber' | 'errors' | 'isDuplicate' | 'isValid'>,
    value: string
  ) => {
    const nextRaw = importRows.map((r, i) => (i === rowIndex ? { ...r, [field]: value } : r));
    setImportRows(validateImportRows(nextRaw, existingTextsSet));
  };

  const removeImportRow = (rowIndex: number) => {
    const nextRaw = importRows.filter((_, i) => i !== rowIndex);
    setImportRows(validateImportRows(nextRaw, existingTextsSet));
  };

  const validImportCount = useMemo(
    () => importRows.filter((r) => r.isValid).length,
    [importRows]
  );
  const invalidImportCount = importRows.length - validImportCount;

  const visibleImportRows = useMemo(() => {
    return importRows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        if (importFilter === 'invalid') return !row.isValid;
        if (importFilter === 'valid') return row.isValid;
        return true;
      });
  }, [importRows, importFilter]);

  const handleConfirmImport = async () => {
    if (!firebaseUser || validImportCount === 0 || invalidImportCount > 0) return;
    setImporting(true);
    setImportHeaderError(null);
    try {
      const toInsert = convertValidatedRowsToQuestions(importRows);
      await bulkImportQuestions(
        toInsert,
        firebaseUser.uid,
        firebaseUser.email || 'admin',
        (done, total) => setImportProgress({ done, total })
      );
      setShowImport(false);
      setImportRows([]);
      setImportProgress(null);
      await loadQuestions();
    } catch (err) {
      setImportHeaderError(
        err instanceof Error ? err.message : 'Bulk import failed. Some questions may have been saved.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-neutral-950">Question Bank</h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            {questions.length} questions stored with isolated answer keys. Import up to 500+ rows
            from Excel or CSV.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadQuestionTemplate}
            className="px-3 py-2 text-xs font-medium border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel Template</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportRows([]);
              setImportHeaderError(null);
              setShowImport(true);
            }}
            className="px-3 py-2 text-xs font-medium border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Import Excel / CSV</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="px-3.5 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Question</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="border border-neutral-950 bg-neutral-50 px-4 py-3 text-xs text-neutral-950 flex items-center justify-between gap-4">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search question text, topic, or category..."
            className="w-full h-9 pl-9 pr-3 text-xs border border-neutral-300 bg-white focus:outline-none focus:border-neutral-950"
          />
        </div>
        <select
          value={topicFilter}
          onChange={(e) => setTopicFilter(e.target.value)}
          className="h-9 px-3 text-xs border border-neutral-300 bg-white"
        >
          <option value="all">All Topics</option>
          {topics.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          value={difficultyFilter}
          onChange={(e) => setDifficultyFilter(e.target.value)}
          className="h-9 px-3 text-xs border border-neutral-300 bg-white"
        >
          <option value="all">All Difficulties</option>
          <option value="Easy">Easy</option>
          <option value="Medium">Medium</option>
          <option value="Hard">Hard</option>
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="h-9 px-3 text-xs border border-neutral-300 bg-white"
        >
          <option value="all">All Types</option>
          <option value="single_choice">Single Choice</option>
          <option value="multiple_select">Multiple Select</option>
          <option value="true_false">True / False</option>
        </select>
      </div>

      {/* Questions Table */}
      <div className="border border-neutral-200 bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-medium text-neutral-500">
              <th className="py-3 px-4">Question</th>
              <th className="py-3 px-4">Type</th>
              <th className="py-3 px-4">Topic</th>
              <th className="py-3 px-4">Difficulty</th>
              <th className="py-3 px-4 text-right">Marks</th>
              <th className="py-3 px-4 text-right">Neg.</th>
              <th className="py-3 px-4">Key</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-neutral-400">
                  Loading question bank...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-neutral-500">
                  No questions found. Add a question manually or import an Excel/CSV file.
                </td>
              </tr>
            ) : (
              filtered.map((q) => (
                <tr key={q.id} className="hover:bg-neutral-50">
                  <td className="py-3 px-4 max-w-md">
                    <p className="font-medium text-neutral-950 line-clamp-2">{q.questionText}</p>
                    {q.imageUrl && (
                      <span className="text-[10px] text-neutral-500">Includes attached image</span>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-neutral-700">{q.questionType}</td>
                  <td className="py-3 px-4 text-neutral-700">{q.topic}</td>
                  <td className="py-3 px-4 text-neutral-700">{q.difficulty}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{q.marks}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {q.negativeMarks}
                  </td>
                  <td className="py-3 px-4 font-mono font-semibold text-neutral-950">
                    {q.correctOptions.join('|')}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        title="Preview"
                        onClick={() => setPreviewQ(q)}
                        className="p-1.5 text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Edit"
                        onClick={() => openEditModal(q)}
                        className="p-1.5 text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Delete"
                        onClick={() => setDeletingQuestion(q)}
                        className="p-1.5 text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Manual Question Editor Modal */}
      {showEditor && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-neutral-200 w-full max-w-2xl p-6 my-8">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-neutral-950">
                {editingId ? 'Edit Question' : 'Add New Question'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="text-neutral-500 hover:text-neutral-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {editorError && (
              <div className="mb-4 border border-neutral-950 bg-neutral-50 px-3 py-2 text-xs text-neutral-950">
                {editorError}
              </div>
            )}

            <form onSubmit={handleSaveQuestion} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Question Text
                </label>
                <textarea
                  required
                  rows={3}
                  value={questionText}
                  onChange={(e) => setQuestionText(e.target.value)}
                  className="w-full p-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Question Type
                  </label>
                  <select
                    value={questionType}
                    onChange={(e) => {
                      const next = e.target.value as QuestionType;
                      setQuestionType(next);
                      setCorrectOptions(['A']);
                    }}
                    className="w-full h-9 px-2.5 text-xs border border-neutral-300 bg-white"
                  >
                    <option value="single_choice">single_choice</option>
                    <option value="multiple_select">multiple_select</option>
                    <option value="true_false">true_false</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Difficulty
                  </label>
                  <select
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                    className="w-full h-9 px-2.5 text-xs border border-neutral-300 bg-white"
                  >
                    <option value="Easy">Easy</option>
                    <option value="Medium">Medium</option>
                    <option value="Hard">Hard</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Topic</label>
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => {
                      setTopic(e.target.value);
                      setCategory(e.target.value);
                    }}
                    className="w-full h-9 px-3 text-xs border border-neutral-300"
                  />
                </div>
              </div>

              {questionType === 'true_false' ? (
                <div className="border border-neutral-200 p-3 space-y-2">
                  <p className="text-xs font-medium text-neutral-700">Correct Answer</p>
                  <div className="flex items-center gap-4 text-xs">
                    {(['A', 'B'] as const).map((k) => (
                      <label key={k} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="tf-key"
                          checked={correctOptions[0] === k}
                          onChange={() => setCorrectOptions([k])}
                        />
                        <span>{k === 'A' ? 'True (A)' : 'False (B)'}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-neutral-700">
                    Answer Options (select correct{' '}
                    {questionType === 'multiple_select' ? 'options' : 'option'})
                  </p>
                  {(
                    [
                      { key: 'A', val: optA, set: setOptA, req: true },
                      { key: 'B', val: optB, set: setOptB, req: true },
                      { key: 'C', val: optC, set: setOptC, req: false },
                      { key: 'D', val: optD, set: setOptD, req: false },
                    ] as const
                  ).map((item) => (
                    <div key={item.key} className="flex items-center gap-2">
                      <input
                        type={questionType === 'multiple_select' ? 'checkbox' : 'radio'}
                        name="correct-opt"
                        checked={correctOptions.includes(item.key)}
                        onChange={() => {
                          if (questionType === 'single_choice') {
                            setCorrectOptions([item.key]);
                          } else {
                            setCorrectOptions((prev) =>
                              prev.includes(item.key)
                                ? prev.filter((x) => x !== item.key)
                                : [...prev, item.key].sort()
                            );
                          }
                        }}
                      />
                      <span className="w-5 font-mono text-xs font-semibold">{item.key}</span>
                      <input
                        type="text"
                        required={item.req}
                        value={item.val}
                        onChange={(e) => item.set(e.target.value)}
                        placeholder={`Option ${item.key}`}
                        className="flex-1 h-9 px-3 text-xs border border-neutral-300"
                      />
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">Marks</label>
                  <input
                    type="number"
                    step="0.25"
                    min="0.25"
                    required
                    value={marks}
                    onChange={(e) => setMarks(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Negative Marks
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    min="0"
                    required
                    value={negativeMarks}
                    onChange={(e) => setNegativeMarks(e.target.value)}
                    className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Explanation (shown after exam if enabled)
                </label>
                <textarea
                  rows={2}
                  value={explanation}
                  onChange={(e) => setExplanation(e.target.value)}
                  className="w-full p-2.5 text-xs border border-neutral-300"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Question Image URL or Firebase Storage Upload
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 h-9 px-3 text-xs border border-neutral-300"
                  />
                  <label className="h-9 px-3 border border-neutral-300 text-xs flex items-center gap-1.5 hover:bg-neutral-50 cursor-pointer shrink-0">
                    <ImagePlus className="w-3.5 h-3.5" />
                    <span>{uploadingImg ? 'Uploading...' : 'Upload Image'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImageUpload(f);
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowEditor(false)}
                  className="px-4 py-2 text-xs border border-neutral-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Question'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Preview Question Modal */}
      {previewQ && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-mono text-neutral-500">
                {previewQ.topic} · {previewQ.difficulty} · +{previewQ.marks} / -
                {previewQ.negativeMarks}
              </span>
              <button
                type="button"
                onClick={() => setPreviewQ(null)}
                className="text-neutral-500 hover:text-neutral-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm font-medium text-neutral-950 mb-4">{previewQ.questionText}</p>
            {previewQ.imageUrl && (
              <img
                src={previewQ.imageUrl}
                alt="Question attachment"
                referrerPolicy="no-referrer"
                className="max-h-48 object-contain border border-neutral-200 mb-4"
              />
            )}
            <div className="space-y-2 mb-4">
              {previewQ.options.map((opt) => {
                const isCorrect = previewQ.correctOptions.includes(opt.key);
                return (
                  <div
                    key={opt.key}
                    className={`p-2.5 border text-xs flex items-center justify-between ${
                      isCorrect
                        ? 'border-neutral-950 bg-neutral-100 font-medium'
                        : 'border-neutral-200'
                    }`}
                  >
                    <span>
                      <span className="font-mono mr-2">{opt.key}.</span>
                      {opt.text}
                    </span>
                    {isCorrect && <span className="text-[11px] font-mono">Correct</span>}
                  </div>
                );
              })}
            </div>
            {previewQ.explanation && (
              <div className="border-t border-neutral-200 pt-3 text-xs text-neutral-600">
                <span className="font-medium text-neutral-900">Explanation: </span>
                {previewQ.explanation}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Excel / CSV Bulk Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 w-full max-w-6xl max-h-[90vh] flex flex-col p-6">
            <div className="flex items-center justify-between mb-3 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-neutral-950">
                  Import Questions from Excel / CSV
                </h3>
                <p className="text-xs text-neutral-500">
                  Columns must follow the 13-column template. Fix any invalid rows inline before
                  confirming import.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="text-neutral-500 hover:text-neutral-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 py-3 border-y border-neutral-200 mb-4 shrink-0">
              <div className="flex items-center gap-3">
                <label className="px-3.5 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Select .xlsx or .csv</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleSpreadsheetUpload(f);
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={downloadQuestionTemplate}
                  className="px-3 py-2 text-xs border border-neutral-300 hover:bg-neutral-50 cursor-pointer"
                >
                  Download Template (.xlsx)
                </button>
                {importRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => downloadCorrectedImportWorkbook(importRows)}
                    className="px-3 py-2 text-xs border border-neutral-300 hover:bg-neutral-50 cursor-pointer"
                  >
                    Download Review Sheet (.xlsx)
                  </button>
                )}
              </div>

              {importRows.length > 0 && (
                <div className="flex items-center gap-4 text-xs font-mono">
                  <span>Total: {importRows.length}</span>
                  <span>Valid: {validImportCount}</span>
                  <span className={invalidImportCount > 0 ? 'font-bold underline' : ''}>
                    Invalid: {invalidImportCount}
                  </span>
                  <select
                    value={importFilter}
                    onChange={(e) =>
                      setImportFilter(e.target.value as 'all' | 'invalid' | 'valid')
                    }
                    className="h-8 px-2 border border-neutral-300 bg-white font-sans"
                  >
                    <option value="all">Show All Rows</option>
                    <option value="invalid">Errors Only ({invalidImportCount})</option>
                    <option value="valid">Valid Only ({validImportCount})</option>
                  </select>
                </div>
              )}
            </div>

            {importHeaderError && (
              <div className="mb-4 border border-neutral-950 bg-neutral-50 p-3 text-xs text-neutral-950 shrink-0">
                {importHeaderError}
              </div>
            )}

            <div className="flex-1 overflow-auto border border-neutral-200 min-h-[240px]">
              {importRows.length === 0 ? (
                <div className="h-full flex items-center justify-center p-8 text-xs text-neutral-400">
                  Upload an Excel (.xlsx) or CSV (.csv) file to validate and preview questions.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-neutral-50 border-b border-neutral-200 text-[11px] text-neutral-500">
                    <tr>
                      <th className="py-2 px-2">Row</th>
                      <th className="py-2 px-2 min-w-[200px]">question_text</th>
                      <th className="py-2 px-2">question_type</th>
                      <th className="py-2 px-2">option_a</th>
                      <th className="py-2 px-2">option_b</th>
                      <th className="py-2 px-2">option_c</th>
                      <th className="py-2 px-2">option_d</th>
                      <th className="py-2 px-2">correct</th>
                      <th className="py-2 px-2">marks</th>
                      <th className="py-2 px-2">neg</th>
                      <th className="py-2 px-2 min-w-[180px]">Validation</th>
                      <th className="py-2 px-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {visibleImportRows.slice(0, 200).map(({ row, idx }) => (
                      <tr key={idx} className={row.isValid ? '' : 'bg-neutral-50'}>
                        <td className="py-1.5 px-2 font-mono">{row.rowNumber}</td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.question_text}
                            onChange={(e) =>
                              updateImportRowField(idx, 'question_text', e.target.value)
                            }
                            className="w-full px-1.5 py-1 border border-neutral-300 bg-white text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.question_type}
                            onChange={(e) =>
                              updateImportRowField(idx, 'question_type', e.target.value)
                            }
                            className="w-28 px-1.5 py-1 border border-neutral-300 bg-white text-xs font-mono"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.option_a}
                            onChange={(e) => updateImportRowField(idx, 'option_a', e.target.value)}
                            className="w-24 px-1.5 py-1 border border-neutral-300 bg-white text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.option_b}
                            onChange={(e) => updateImportRowField(idx, 'option_b', e.target.value)}
                            className="w-24 px-1.5 py-1 border border-neutral-300 bg-white text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.option_c}
                            onChange={(e) => updateImportRowField(idx, 'option_c', e.target.value)}
                            className="w-24 px-1.5 py-1 border border-neutral-300 bg-white text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.option_d}
                            onChange={(e) => updateImportRowField(idx, 'option_d', e.target.value)}
                            className="w-24 px-1.5 py-1 border border-neutral-300 bg-white text-xs"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.correct_options}
                            onChange={(e) =>
                              updateImportRowField(idx, 'correct_options', e.target.value)
                            }
                            className="w-16 px-1.5 py-1 border border-neutral-300 bg-white text-xs font-mono"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.marks}
                            onChange={(e) => updateImportRowField(idx, 'marks', e.target.value)}
                            className="w-14 px-1.5 py-1 border border-neutral-300 bg-white text-xs font-mono"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.negative_marks}
                            onChange={(e) =>
                              updateImportRowField(idx, 'negative_marks', e.target.value)
                            }
                            className="w-14 px-1.5 py-1 border border-neutral-300 bg-white text-xs font-mono"
                          />
                        </td>
                        <td className="py-1.5 px-2 text-[11px]">
                          {row.isValid ? (
                            <span className="text-neutral-700">Valid</span>
                          ) : (
                            <span className="text-neutral-950 font-medium">
                              {row.errors.join('; ')}
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 px-2">
                          <button
                            type="button"
                            title="Remove row"
                            onClick={() => removeImportRow(idx)}
                            className="text-neutral-400 hover:text-neutral-950 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {visibleImportRows.length > 200 && (
              <p className="text-[11px] text-neutral-500 mt-2">
                Showing first 200 rows in preview table for smooth editing; all{' '}
                {importRows.length} rows are validated and will be imported.
              </p>
            )}

            <div className="pt-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-xs text-neutral-600">
                {importProgress
                  ? `Importing ${importProgress.done} / ${importProgress.total} questions...`
                  : invalidImportCount > 0
                  ? 'Resolve or remove all invalid rows before confirming import.'
                  : importRows.length > 0
                  ? `Ready to import ${validImportCount} validated questions.`
                  : ''}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="px-4 py-2 text-xs border border-neutral-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={importing || validImportCount === 0 || invalidImportCount > 0}
                  onClick={() => void handleConfirmImport()}
                  className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white disabled:opacity-40 cursor-pointer"
                >
                  {importing
                    ? 'Importing...'
                    : `Confirm Import (${validImportCount} Questions)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingQuestion && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-950 w-full max-w-sm p-6">
            <h3 className="text-base font-semibold text-neutral-950 mb-2">
              Delete Question?
            </h3>
            <p className="text-xs text-neutral-600 mb-5 leading-relaxed line-clamp-3">
              This will permanently remove "{deletingQuestion.questionText}" and its answer key from
              the question bank.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeletingQuestion(null)}
                className="px-4 py-2 text-xs border border-neutral-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
