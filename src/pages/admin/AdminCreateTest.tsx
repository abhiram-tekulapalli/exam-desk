import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Check, Search } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import { isoToLocalInputValue, localInputValueToIso } from '../../lib/utils';
import {
  fetchPlatformSettings,
  fetchQuestionsWithKeys,
  fetchStudents,
  fetchTestPrivateConfig,
  saveTest,
} from '../../services/firestoreService';
import type {
  ExamTest,
  QuestionWithKey,
  StudentAccount,
  TestStatus,
} from '../../types/exam';

export function AdminCreateTest() {
  const { testId } = useParams<{ testId: string }>();
  const navigate = useNavigate();
  const { firebaseUser } = useAuth();

  const [questions, setQuestions] = useState<QuestionWithKey[]>([]);
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Basic metadata
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('General Assessment');
  const [instructions, setInstructions] = useState(
    'Read each question carefully. Ensure a stable internet connection. Do not exit fullscreen or switch tabs during the examination.'
  );
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [passingPercentage, setPassingPercentage] = useState(40);
  const [startTimeIso, setStartTimeIso] = useState('');
  const [endTimeIso, setEndTimeIso] = useState('');
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [status, setStatus] = useState<TestStatus>('published');
  const [assignmentMode, setAssignmentMode] = useState<'all' | 'group' | 'students'>('all');
  const [assignedGroup, setAssignedGroup] = useState('');
  const [assignedStudentProfileIds, setAssignedStudentProfileIds] = useState<string[]>([]);

  // Question settings
  const [randomizeQuestions, setRandomizeQuestions] = useState(true);
  const [randomizeOptions, setRandomizeOptions] = useState(true);
  const [allowNavigation, setAllowNavigation] = useState(true);
  const [allowMarkForReview, setAllowMarkForReview] = useState(true);
  const [allowAnswerChanges, setAllowAnswerChanges] = useState(true);
  const [showQuestionPalette, setShowQuestionPalette] = useState(true);
  const [allowUnanswered, setAllowUnanswered] = useState(true);

  // Marking settings
  const [multipleSelectScoring, setMultipleSelectScoring] = useState<'all_or_nothing' | 'partial'>(
    'all_or_nothing'
  );
  const [floorAtZero, setFloorAtZero] = useState(true);

  // Result settings
  const [displayResultsImmediately, setDisplayResultsImmediately] = useState(true);
  const [releaseAt, setReleaseAt] = useState('');
  const [showCorrectAnswers, setShowCorrectAnswers] = useState(true);
  const [showExplanations, setShowExplanations] = useState(true);
  const [showLeaderboard, setShowLeaderboard] = useState(true);
  const [leaderboardAfterAllSubmitted, setLeaderboardAfterAllSubmitted] = useState(false);

  // Security settings
  const [fullscreenRequired, setFullscreenRequired] = useState(true);
  const [tabSwitchMonitoring, setTabSwitchMonitoring] = useState(true);
  const [maxViolations, setMaxViolations] = useState(3);
  const [autoSubmitOnViolationLimit, setAutoSubmitOnViolationLimit] = useState(true);
  const [singleActiveAttempt, setSingleActiveAttempt] = useState(true);
  const [requireAccessCode, setRequireAccessCode] = useState(false);
  const [accessCode, setAccessCode] = useState('');

  // Question Picker
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [qSearch, setQSearch] = useState('');
  const [qTopic, setQTopic] = useState('all');
  const [qDiff, setQDiff] = useState('all');

  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setErrorMsg(null);
      setNotFound(false);
      try {
        const [qList, sList, platSettings] = await Promise.all([
          fetchQuestionsWithKeys(600),
          fetchStudents(300),
          fetchPlatformSettings(),
        ]);
        setQuestions(qList);
        setStudents(sList);
        if (!testId) {
          setDurationMinutes(platSettings.defaultDurationMinutes || 60);
          setMaxViolations(platSettings.defaultMaxViolations || 3);
        }

        if (testId) {
          const [tSnap, priv] = await Promise.all([
            getDoc(doc(db, 'tests', testId)),
            fetchTestPrivateConfig(testId),
          ]);
          if (!tSnap.exists()) {
            setNotFound(true);
            setErrorMsg('Examination not found.');
            return;
          }
          const t = tSnap.data() as ExamTest;
          setTitle(t.title);
          setDescription(t.description);
          setCategory(t.category);
          setInstructions(t.instructions);
          setDurationMinutes(t.durationMinutes);
          setPassingPercentage(t.passingPercentage);
          setStartTimeIso(isoToLocalInputValue(t.startTimeIso));
          setEndTimeIso(isoToLocalInputValue(t.endTimeIso));
          setMaxAttempts(t.maxAttempts);
          setStatus(t.status);
          setAssignmentMode(t.assignmentMode);
          setAssignedGroup(t.assignedGroup);
          setAssignedStudentProfileIds(t.assignedStudentProfileIds || []);
          const validQuestionIds = new Set(qList.map((q) => q.id));
          setSelectedIds((t.questionIds || []).filter((qId) => validQuestionIds.has(qId)));
          setRandomizeQuestions(t.questionSettings.randomizeQuestions);
          setRandomizeOptions(t.questionSettings.randomizeOptions);
          setAllowNavigation(t.questionSettings.allowNavigation);
          setAllowMarkForReview(t.questionSettings.allowMarkForReview);
          setAllowAnswerChanges(t.questionSettings.allowAnswerChanges);
          setShowQuestionPalette(t.questionSettings.showQuestionPalette);
          setAllowUnanswered(t.questionSettings.allowUnanswered);
          setMultipleSelectScoring(t.markingSettings.multipleSelectScoring);
          setFloorAtZero(t.markingSettings.floorAtZero);
          setDisplayResultsImmediately(t.resultSettings.displayResultsImmediately);
          setReleaseAt(isoToLocalInputValue(t.resultSettings.releaseAt));
          setShowCorrectAnswers(t.resultSettings.showCorrectAnswers);
          setShowExplanations(t.resultSettings.showExplanations);
          setShowLeaderboard(t.resultSettings.showLeaderboard);
          setLeaderboardAfterAllSubmitted(t.resultSettings.leaderboardAfterAllSubmitted);
          setFullscreenRequired(t.securitySettings.fullscreenRequired);
          setTabSwitchMonitoring(t.securitySettings.tabSwitchMonitoring);
          setMaxViolations(t.securitySettings.maxViolations);
          setAutoSubmitOnViolationLimit(t.securitySettings.autoSubmitOnViolationLimit);
          setSingleActiveAttempt(t.securitySettings.singleActiveAttempt);
          setRequireAccessCode(Boolean(t.requireAccessCode || t.securitySettings.requireAccessCode));
          if (priv) setAccessCode(priv.accessCode || '');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load examination builder.');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [testId]);

  const groups = useMemo(() => {
    const s = new Set<string>();
    students.forEach((st) => {
      if (st.group) s.add(st.group);
    });
    return Array.from(s).sort();
  }, [students]);

  const topics = useMemo(() => {
    const s = new Set<string>();
    questions.forEach((q) => {
      if (q.topic) s.add(q.topic);
    });
    return Array.from(s).sort();
  }, [questions]);

  const filteredQuestions = useMemo(() => {
    const q = qSearch.trim().toLowerCase();
    return questions.filter((item) => {
      if (qTopic !== 'all' && item.topic !== qTopic) return false;
      if (qDiff !== 'all' && item.difficulty !== qDiff) return false;
      if (!q) return true;
      return (
        item.questionText.toLowerCase().includes(q) || item.topic.toLowerCase().includes(q)
      );
    });
  }, [questions, qSearch, qTopic, qDiff]);

  const selectedQuestions = useMemo(() => {
    const map = new Map(questions.map((q) => [q.id, q]));
    return selectedIds.map((id) => map.get(id)).filter((q): q is QuestionWithKey => Boolean(q));
  }, [questions, selectedIds]);

  const maxMarks = useMemo(
    () => selectedQuestions.reduce((acc, q) => acc + Number(q.marks || 0), 0),
    [selectedQuestions]
  );

  const toggleQuestion = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setErrorMsg(null);

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    const trimmedCategory = category.trim() || 'General';
    const trimmedInstructions = instructions.trim();
    if (!trimmedTitle || trimmedTitle.length > 200) {
      setErrorMsg('Examination title must be between 1 and 200 characters.');
      return;
    }
    if (trimmedDescription.length > 2000) {
      setErrorMsg('Description must be at most 2000 characters.');
      return;
    }
    if (trimmedCategory.length > 120) {
      setErrorMsg('Category must be at most 120 characters.');
      return;
    }
    if (trimmedInstructions.length > 6000) {
      setErrorMsg('Candidate instructions must be at most 6000 characters.');
      return;
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > 600) {
      setErrorMsg('Duration must be between 1 and 600 minutes.');
      return;
    }
    if (!Number.isFinite(passingPercentage) || passingPercentage < 0 || passingPercentage > 100) {
      setErrorMsg('Passing percentage must be between 0 and 100.');
      return;
    }
    if (!Number.isFinite(maxAttempts) || maxAttempts < 1 || maxAttempts > 50) {
      setErrorMsg('Max attempts must be between 1 and 50.');
      return;
    }
    if (!Number.isFinite(maxViolations) || maxViolations < 1 || maxViolations > 20) {
      setErrorMsg('Max allowed violations must be between 1 and 20.');
      return;
    }

    const startIso = localInputValueToIso(startTimeIso);
    const endIso = localInputValueToIso(endTimeIso);
    const releaseIso = localInputValueToIso(releaseAt);
    if (startIso && endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setErrorMsg('End window must be after the start window.');
      return;
    }

    if (assignmentMode === 'group' && !assignedGroup.trim()) {
      setErrorMsg('Select a target student group.');
      return;
    }
    if (assignmentMode === 'students') {
      if (assignedStudentProfileIds.length === 0) {
        setErrorMsg('Select at least one student when assigning to specific students.');
        return;
      }
      if (assignedStudentProfileIds.length > 300) {
        setErrorMsg('A single test can assign at most 300 individual students. Use group assignment instead.');
        return;
      }
    }

    if (selectedQuestions.length === 0) {
      setErrorMsg('Select at least one question from the Question Bank.');
      return;
    }
    if (selectedQuestions.length > 300) {
      setErrorMsg('An examination can contain at most 300 questions.');
      return;
    }
    if (requireAccessCode && !accessCode.trim()) {
      setErrorMsg('Enter an access code or disable the access code requirement.');
      return;
    }

    setSaving(true);
    try {
      const id = testId || `test_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await saveTest({
        test: {
          id,
          title: trimmedTitle,
          description: trimmedDescription,
          category: trimmedCategory,
          instructions: trimmedInstructions,
          durationMinutes: Number(durationMinutes),
          maxMarks: Number(maxMarks.toFixed(2)),
          passingPercentage: Number(passingPercentage),
          startTimeIso: startIso,
          endTimeIso: endIso,
          maxAttempts: Number(maxAttempts),
          status,
          assignmentMode,
          assignedGroup: assignmentMode === 'group' ? assignedGroup : '',
          assignedStudentProfileIds:
            assignmentMode === 'students' ? assignedStudentProfileIds : [],
          questionIds: selectedQuestions.map((q) => q.id),
          questionCount: selectedQuestions.length,
          requireAccessCode,
          questionSettings: {
            randomizeQuestions,
            randomizeOptions,
            allowNavigation,
            allowMarkForReview,
            allowAnswerChanges,
            showQuestionPalette,
            allowUnanswered,
          },
          markingSettings: {
            passingPercentage: Number(passingPercentage),
            multipleSelectScoring,
            floorAtZero,
          },
          resultSettings: {
            displayResultsImmediately,
            releaseAt: releaseIso,
            showCorrectAnswers,
            showExplanations,
            showLeaderboard,
            leaderboardAfterAllSubmitted,
          },
          securitySettings: {
            fullscreenRequired,
            tabSwitchMonitoring,
            maxViolations: Number(maxViolations),
            autoSubmitOnViolationLimit,
            singleActiveAttempt,
            requireAccessCode,
          },
        },
        selectedQuestions,
        accessCode,
        isNew: !testId,
        adminUid: firebaseUser.uid,
        adminLabel: firebaseUser.email || 'admin',
      });
      navigate('/admin/tests');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save examination.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="py-12 text-center text-xs text-neutral-500">Loading test builder...</div>;
  }

  if (notFound) {
    return (
      <div className="max-w-lg border border-neutral-950 bg-neutral-50 p-6 text-xs text-neutral-950 space-y-3">
        <p>{errorMsg || 'Examination not found.'}</p>
        <button
          type="button"
          onClick={() => navigate('/admin/tests')}
          className="px-4 py-2 bg-neutral-950 text-white text-xs cursor-pointer"
        >
          Back to Examinations
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-neutral-950">
            {testId ? 'Edit Examination' : 'Create Examination'}
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Configure schedule, grading policy, integrity rules, and select questions.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-xs font-mono text-neutral-700 border border-neutral-200 px-3 py-2">
            {selectedQuestions.length} Questions · {maxMarks} Max Marks
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving Examination...' : testId ? 'Update Examination' : 'Save Examination'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="border border-neutral-950 bg-neutral-50 px-4 py-3 text-xs text-neutral-950">
          {errorMsg}
        </div>
      )}

      {/* Section 1: Core Details & Schedule */}
      <div className="border border-neutral-200 bg-white p-6 space-y-5">
        <h3 className="text-sm font-semibold text-neutral-950 border-b border-neutral-200 pb-3">
          01. Examination Details &amp; Schedule
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-neutral-700 mb-1">Test Name</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Midterm Mathematics Assessment"
              className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">Category</label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-9 px-3 text-xs border border-neutral-300"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-2.5 text-xs border border-neutral-300"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Candidate Instructions
            </label>
            <textarea
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="w-full p-2.5 text-xs border border-neutral-300"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Duration (min)
            </label>
            <input
              type="number"
              min={1}
              max={600}
              required
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">Passing (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              required
              value={passingPercentage}
              onChange={(e) => setPassingPercentage(Number(e.target.value))}
              className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">Max Attempts</label>
            <input
              type="number"
              min={1}
              max={50}
              required
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
              className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as TestStatus)}
              className="w-full h-9 px-2.5 text-xs border border-neutral-300 bg-white"
            >
              <option value="draft">Draft</option>
              <option value="scheduled">Scheduled</option>
              <option value="published">Published</option>
              <option value="active">Active</option>
              <option value="completed">Completed</option>
              <option value="archived">Archived</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Start Window
            </label>
            <input
              type="datetime-local"
              value={startTimeIso}
              onChange={(e) => setStartTimeIso(e.target.value)}
              className="w-full h-9 px-2 text-xs border border-neutral-300"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">End Window</label>
            <input
              type="datetime-local"
              value={endTimeIso}
              onChange={(e) => setEndTimeIso(e.target.value)}
              className="w-full h-9 px-2 text-xs border border-neutral-300"
            />
          </div>
        </div>

        {/* Assignment */}
        <div className="pt-2 border-t border-neutral-100 space-y-3">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-xs font-medium text-neutral-700">Assign To:</span>
            {(['all', 'group', 'students'] as const).map((m) => (
              <label key={m} className="flex items-center gap-1.5 text-xs cursor-pointer">
                <input
                  type="radio"
                  name="assign-mode"
                  checked={assignmentMode === m}
                  onChange={() => setAssignmentMode(m)}
                />
                <span className="capitalize">
                  {m === 'all' ? 'All Active Students' : m === 'group' ? 'Specific Group' : 'Selected Students'}
                </span>
              </label>
            ))}
          </div>

          {assignmentMode === 'group' && (
            <div className="max-w-xs">
              <select
                value={assignedGroup}
                onChange={(e) => setAssignedGroup(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-neutral-300 bg-white"
              >
                <option value="">Select group...</option>
                {groups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
          )}

          {assignmentMode === 'students' && (
            <div className="border border-neutral-200 max-h-40 overflow-y-auto p-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
              {students.map((st) => (
                <label
                  key={st.profileId}
                  className="flex items-center gap-2 text-xs p-1.5 hover:bg-neutral-50 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={assignedStudentProfileIds.includes(st.profileId)}
                    onChange={() =>
                      setAssignedStudentProfileIds((prev) =>
                        prev.includes(st.profileId)
                          ? prev.filter((x) => x !== st.profileId)
                          : [...prev, st.profileId]
                      )
                    }
                  />
                  <span className="truncate">
                    {st.displayName} ({st.username})
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Section 2: Configuration Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Question & Marking Settings */}
        <div className="border border-neutral-200 bg-white p-6 space-y-4">
          <h3 className="text-sm font-semibold text-neutral-950 border-b border-neutral-200 pb-3">
            02. Question &amp; Marking Rules
          </h3>
          <div className="space-y-2.5 text-xs">
            {[
              { label: 'Randomize question order per attempt', val: randomizeQuestions, set: setRandomizeQuestions },
              { label: 'Randomize answer option order (preserves true answer key)', val: randomizeOptions, set: setRandomizeOptions },
              { label: 'Allow previous & next question navigation', val: allowNavigation, set: setAllowNavigation },
              { label: 'Allow marking questions for review', val: allowMarkForReview, set: setAllowMarkForReview },
              { label: 'Allow changing selected answers before submit', val: allowAnswerChanges, set: setAllowAnswerChanges },
              { label: 'Show question navigation palette', val: showQuestionPalette, set: setShowQuestionPalette },
              { label: 'Allow submission with unanswered questions', val: allowUnanswered, set: setAllowUnanswered },
              { label: 'Enforce minimum score floor of zero', val: floorAtZero, set: setFloorAtZero },
            ].map((item) => (
              <label key={item.label} className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-neutral-700">{item.label}</span>
                <input
                  type="checkbox"
                  checked={item.val}
                  onChange={(e) => item.set(e.target.checked)}
                  className="w-4 h-4 accent-neutral-950"
                />
              </label>
            ))}
          </div>

          <div className="pt-3 border-t border-neutral-100">
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Multiple-Select Scoring Policy
            </label>
            <select
              value={multipleSelectScoring}
              onChange={(e) =>
                setMultipleSelectScoring(e.target.value as 'all_or_nothing' | 'partial')
              }
              className="w-full h-9 px-3 text-xs border border-neutral-300 bg-white"
            >
              <option value="all_or_nothing">All-or-nothing (Default)</option>
              <option value="partial">Proportional partial credit (if no wrong option chosen)</option>
            </select>
          </div>
        </div>

        {/* Security & Result Settings */}
        <div className="border border-neutral-200 bg-white p-6 space-y-4">
          <h3 className="text-sm font-semibold text-neutral-950 border-b border-neutral-200 pb-3">
            03. Security &amp; Result Release Settings
          </h3>
          <div className="space-y-2.5 text-xs">
            {[
              { label: 'Require fullscreen mode during examination', val: fullscreenRequired, set: setFullscreenRequired },
              { label: 'Monitor tab switches & window focus loss', val: tabSwitchMonitoring, set: setTabSwitchMonitoring },
              { label: 'Auto-submit upon exceeding violation limit', val: autoSubmitOnViolationLimit, set: setAutoSubmitOnViolationLimit },
              { label: 'Single active attempt per student', val: singleActiveAttempt, set: setSingleActiveAttempt },
              { label: 'Require examination access code', val: requireAccessCode, set: setRequireAccessCode },
              { label: 'Display results immediately after submission', val: displayResultsImmediately, set: setDisplayResultsImmediately },
              { label: 'Show correct answers on result page', val: showCorrectAnswers, set: setShowCorrectAnswers },
              { label: 'Show question explanations on result page', val: showExplanations, set: setShowExplanations },
              { label: 'Show leaderboard to students', val: showLeaderboard, set: setShowLeaderboard },
              { label: 'Unlock leaderboard only after all participants submit', val: leaderboardAfterAllSubmitted, set: setLeaderboardAfterAllSubmitted },
            ].map((item) => (
              <label key={item.label} className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-neutral-700">{item.label}</span>
                <input
                  type="checkbox"
                  checked={item.val}
                  onChange={(e) => item.set(e.target.checked)}
                  className="w-4 h-4 accent-neutral-950"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-neutral-100">
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Max Allowed Violations
              </label>
              <input
                type="number"
                min={1}
                max={20}
                value={maxViolations}
                onChange={(e) => setMaxViolations(Number(e.target.value))}
                className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Scheduled Result Release
              </label>
              <input
                type="datetime-local"
                value={releaseAt}
                onChange={(e) => setReleaseAt(e.target.value)}
                className="w-full h-9 px-2 text-xs border border-neutral-300"
              />
            </div>
          </div>

          {requireAccessCode && (
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Examination Access Code
              </label>
              <input
                type="text"
                required
                value={accessCode}
                onChange={(e) => setAccessCode(e.target.value)}
                placeholder="e.g. EXAM-2026-A"
                className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
              />
            </div>
          )}
        </div>
      </div>

      {/* Section 3: Question Picker */}
      <div className="border border-neutral-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-neutral-950">
              04. Select Questions from Question Bank
            </h3>
            <p className="text-xs text-neutral-500">
              Selected: <span className="font-mono font-semibold">{selectedIds.length}</span> ·
              Total Marks: <span className="font-mono font-semibold">{maxMarks}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const ids = filteredQuestions.map((q) => q.id);
                setSelectedIds((prev) => Array.from(new Set([...prev, ...ids])));
              }}
              className="px-3 py-1.5 text-xs border border-neutral-300 hover:bg-neutral-50 cursor-pointer"
            >
              Select Filtered ({filteredQuestions.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="px-3 py-1.5 text-xs border border-neutral-300 hover:bg-neutral-50 cursor-pointer"
            >
              Clear Selection
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={qSearch}
              onChange={(e) => setQSearch(e.target.value)}
              placeholder="Filter questions..."
              className="w-full h-9 pl-9 pr-3 text-xs border border-neutral-300"
            />
          </div>
          <select
            value={qTopic}
            onChange={(e) => setQTopic(e.target.value)}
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
            value={qDiff}
            onChange={(e) => setQDiff(e.target.value)}
            className="h-9 px-3 text-xs border border-neutral-300 bg-white"
          >
            <option value="all">All Difficulties</option>
            <option value="Easy">Easy</option>
            <option value="Medium">Medium</option>
            <option value="Hard">Hard</option>
          </select>
        </div>

        <div className="border border-neutral-200 max-h-96 overflow-y-auto divide-y divide-neutral-100">
          {filteredQuestions.length === 0 ? (
            <div className="p-8 text-center text-xs text-neutral-400">
              No questions available in Question Bank. Add questions first.
            </div>
          ) : (
            filteredQuestions.map((q) => {
              const checked = selectedIds.includes(q.id);
              return (
                <div
                  key={q.id}
                  onClick={() => toggleQuestion(q.id)}
                  className={`px-4 py-3 flex items-start justify-between gap-4 cursor-pointer transition-colors ${
                    checked ? 'bg-neutral-100' : 'hover:bg-neutral-50'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`mt-0.5 w-4 h-4 border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-neutral-950 border-neutral-950 text-white'
                          : 'border-neutral-400 bg-white'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-neutral-950">{q.questionText}</p>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {q.topic} · {q.difficulty} · {q.questionType}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-mono text-neutral-700 shrink-0">
                    +{q.marks} / -{q.negativeMarks}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </form>
  );
}
