import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Lock,
  Maximize2,
  ShieldAlert,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest } from '../../lib/api';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatCountdown, shuffleArray } from '../../lib/utils';
import {
  fetchTestQuestionsForStudent,
  writeAuditLog,
} from '../../services/firestoreService';
import type {
  ExamAttempt,
  ExamResult,
  ExamTest,
  ExamTestQuestion,
  SubmissionReason,
  ViolationEvent,
} from '../../types/exam';

type SaveState = 'Saved' | 'Saving...' | 'Connection lost';

export function ExamInterfacePage() {
  const { testId } = useParams<{ testId: string }>();
  const navigate = useNavigate();
  const { firebaseUser, studentProfile } = useAuth();

  const [test, setTest] = useState<ExamTest | null>(null);
  const [questions, setQuestions] = useState<ExamTestQuestion[]>([]);
  const [attempt, setAttempt] = useState<ExamAttempt | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Access code gate
  const [accessCodeInput, setAccessCodeInput] = useState('');
  const [accessCodeError, setAccessCodeError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // Active exam state
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [markedForReview, setMarkedForReview] = useState<string[]>([]);
  const [visitedQuestions, setVisitedQuestions] = useState<string[]>([]);
  const [violations, setViolations] = useState<ViolationEvent[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('Saved');
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const [lockedQuestions, setLockedQuestions] = useState<Set<string>>(new Set());

  // Modals / warnings
  const [warningModal, setWarningModal] = useState<{
    count: number;
    maxAllowed: number;
    message: string;
  } | null>(null);
  const [fullscreenUnsupportedWarning, setFullscreenUnsupportedWarning] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const attemptRef = useRef<ExamAttempt | null>(null);
  const answersRef = useRef<Record<string, string[]>>({});
  const markedRef = useRef<string[]>([]);
  const visitedRef = useRef<string[]>([]);
  const violationsRef = useRef<ViolationEvent[]>([]);
  const lastViolationTsRef = useRef<number>(0);
  const isSubmittingRef = useRef<boolean>(false);
  const saveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    attemptRef.current = attempt;
  }, [attempt]);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(() => {
    markedRef.current = markedForReview;
  }, [markedForReview]);
  useEffect(() => {
    visitedRef.current = visitedQuestions;
  }, [visitedQuestions]);
  useEffect(() => {
    violationsRef.current = violations;
  }, [violations]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Load test metadata, sanitized questions, and check existing attempt
  useEffect(() => {
    if (!testId || !firebaseUser || !studentProfile) return;
    const init = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const [tSnap, qList, existingAttSnap] = await Promise.all([
          getDoc(doc(db, 'tests', testId)),
          fetchTestQuestionsForStudent(testId),
          getDocs(
            query(
              collection(db, 'attempts'),
              where('studentProfileId', '==', studentProfile.profileId),
              limit(100)
            )
          ),
        ]);

        if (!tSnap.exists()) {
          setLoadError('Examination not found.');
          return;
        }
        const tData = tSnap.data() as ExamTest;
        setTest(tData);
        setQuestions(qList);

        const existingAttempts = existingAttSnap.docs
          .map((d) => d.data() as ExamAttempt)
          .filter((a) => a.testId === testId);
        const inProgress = existingAttempts.find((a) => a.status === 'in_progress');
        const completedCount = existingAttempts.filter((a) => a.status !== 'in_progress').length;

        if (inProgress) {
          const startedAtMs =
            typeof inProgress.startedAtMs === 'number' && inProgress.startedAtMs > 0
              ? inProgress.startedAtMs
              : inProgress.expiresAtMs - tData.durationMinutes * 60_000;
          // Validate remaining time with server
          try {
            const timeCheck = await apiRequest<{
              serverTimeMs: number;
              remainingMs: number;
              expired: boolean;
            }>('/api/exam/validate-time', {
              method: 'POST',
              body: {
                attemptId: inProgress.id,
                testId: inProgress.testId,
                startedAtMs,
                expiresAtMs: inProgress.expiresAtMs,
                timerSignature: inProgress.timerSignature,
              },
            });
            setServerOffsetMs(timeCheck.serverTimeMs - Date.now());
            setRemainingMs(timeCheck.remainingMs);
          } catch {
            setRemainingMs(Math.max(0, inProgress.expiresAtMs - Date.now()));
          }

          const visitedList = inProgress.visitedQuestions?.length
            ? inProgress.visitedQuestions
            : inProgress.questionOrder.slice(0, 1);
          const visitedSet = new Set(visitedList);
          let resumeIdx = 0;
          for (let i = 0; i < inProgress.questionOrder.length; i++) {
            if (visitedSet.has(inProgress.questionOrder[i])) {
              resumeIdx = i;
            }
          }

          const restoredLocks = new Set<string>();
          if (!tData.questionSettings.allowAnswerChanges) {
            const resumeQId = inProgress.questionOrder[resumeIdx];
            for (const qId of inProgress.questionOrder) {
              if (qId !== resumeQId && (inProgress.answers?.[qId] || []).length > 0) {
                restoredLocks.add(qId);
              }
            }
          }

          setAttempt(inProgress);
          setCurrentIdx(resumeIdx);
          setLockedQuestions(restoredLocks);
          setAnswers(inProgress.answers || {});
          setMarkedForReview(inProgress.markedForReview || []);
          setVisitedQuestions(visitedList);
          setViolations(inProgress.violations || []);
          return;
        }

        // Verify examination access and scheduling rules before allowing a new attempt
        if (!['published', 'active'].includes(tData.status)) {
          setLoadError('This examination is not currently open for new attempts.');
          return;
        }
        if (
          tData.assignmentMode === 'group' &&
          tData.assignedGroup &&
          tData.assignedGroup.toLowerCase() !== (studentProfile.group || '').toLowerCase()
        ) {
          setLoadError('This examination is restricted to another student group.');
          return;
        }
        if (
          tData.assignmentMode === 'students' &&
          !tData.assignedStudentProfileIds?.includes(studentProfile.profileId)
        ) {
          setLoadError('You are not assigned to this examination.');
          return;
        }
        const now = Date.now();
        if (tData.startTimeIso && new Date(tData.startTimeIso).getTime() > now) {
          setLoadError(
            `This examination opens on ${new Date(tData.startTimeIso).toLocaleString()}.`
          );
          return;
        }
        if (tData.endTimeIso && new Date(tData.endTimeIso).getTime() < now) {
          setLoadError('The examination window has closed.');
          return;
        }
        if (completedCount >= tData.maxAttempts) {
          setLoadError(
            `You have reached the maximum allowed attempts (${tData.maxAttempts}) for this examination.`
          );
        }
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Unable to load examination.');
      } finally {
        setLoading(false);
      }
    };
    void init();
  }, [testId, firebaseUser, studentProfile]);

  const orderedQuestions = useMemo(() => {
    if (!attempt) return questions;
    const map = new Map(questions.map((q) => [q.questionId, q]));
    return attempt.questionOrder
      .map((qId) => {
        const q = map.get(qId);
        if (!q) return null;
        const optOrder = attempt.optionOrderMap?.[qId];
        if (!optOrder || optOrder.length === 0) return q;
        const optMap = new Map(q.options.map((o) => [o.key, o]));
        const reordered = optOrder.map((k) => optMap.get(k)).filter(Boolean) as typeof q.options;
        return { ...q, options: reordered.length > 0 ? reordered : q.options };
      })
      .filter((q): q is ExamTestQuestion => Boolean(q));
  }, [attempt, questions]);

  const currentQuestion = orderedQuestions[currentIdx] || null;

  const persistAttemptPatch = useCallback(
    async (override?: Partial<ExamAttempt>) => {
      const att = attemptRef.current;
      if (!att || isSubmittingRef.current) return;
      setSaveState('Saving...');
      try {
        await updateDoc(doc(db, 'attempts', att.id), {
          answers: override?.answers ?? answersRef.current,
          markedForReview: override?.markedForReview ?? markedRef.current,
          visitedQuestions: override?.visitedQuestions ?? visitedRef.current,
          violations: override?.violations ?? violationsRef.current,
          violationCount:
            override?.violationCount ?? violationsRef.current.length,
          updatedAt: serverTimestamp(),
        });
        setSaveState('Saved');
      } catch {
        setSaveState('Connection lost');
      }
    },
    []
  );

  const scheduleAutosave = useCallback(() => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    setSaveState('Saving...');
    saveTimerRef.current = window.setTimeout(() => {
      void persistAttemptPatch();
    }, 600);
  }, [persistAttemptPatch]);

  const finalizeSubmission = useCallback(
    async (reason: SubmissionReason) => {
      const att = attemptRef.current;
      if (!att || !test || !firebaseUser || !studentProfile || isSubmittingRef.current) return;
      isSubmittingRef.current = true;
      setSubmitting(true);
      setSubmitError(null);

      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);

      const startedAtMs =
        typeof att.startedAtMs === 'number' && att.startedAtMs > 0
          ? att.startedAtMs
          : att.expiresAtMs - test.durationMinutes * 60_000;

      let serverEvalStatus = 'pending_evaluation';
      let effectiveReason: SubmissionReason = reason;
      let sealedResultToken = '';
      let evaluatedResult: ExamResult | undefined;

      try {
        const evalRes = await apiRequest<{
          status: string;
          submissionReason?: SubmissionReason;
          sealedResultToken?: string;
          result?: ExamResult;
        }>('/api/exam/submit', {
          method: 'POST',
          body: {
            attemptId: att.id,
            testId: test.id,
            sealedKeysToken: test.sealedKeysToken || '',
            studentProfileId: studentProfile.profileId,
            studentUsername: studentProfile.username,
            studentName: studentProfile.displayName,
            studentGroup: studentProfile.group || 'General',
            startedAtMs,
            expiresAtMs: att.expiresAtMs,
            timerSignature: att.timerSignature,
            questionOrder: att.questionOrder,
            answers: answersRef.current,
            submissionReason: reason,
            violationCount: violationsRef.current.length,
          },
        });
        serverEvalStatus = evalRes.status || 'pending_evaluation';
        if (evalRes.submissionReason) {
          effectiveReason = evalRes.submissionReason;
        }
        if (evalRes.sealedResultToken) {
          sealedResultToken = evalRes.sealedResultToken;
        }
        if (evalRes.result) {
          evaluatedResult = evalRes.result;
        }
      } catch (err) {
        console.error('Server evaluation warning:', err);
      }

      const nextStatus = effectiveReason === 'MANUAL' ? 'submitted' : 'auto_submitted';
      try {
        await updateDoc(doc(db, 'attempts', att.id), {
          answers: answersRef.current,
          markedForReview: markedRef.current,
          visitedQuestions: visitedRef.current,
          violations: violationsRef.current.slice(0, 100),
          violationCount: violationsRef.current.length,
          status: nextStatus,
          submissionReason: effectiveReason,
          ...(sealedResultToken ? { sealedResultToken } : {}),
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        isSubmittingRef.current = false;
        setSubmitting(false);
        setSubmitError(
          err instanceof Error
            ? `Failed to record your submission: ${err.message}. Please retry.`
            : 'Failed to record your submission. Check your connection and retry.'
        );
        return;
      }

      if (evaluatedResult) {
        try {
          sessionStorage.setItem(
            `examdesk_result_${att.id}`,
            JSON.stringify(evaluatedResult)
          );
        } catch {
          // Ignore storage quota restrictions
        }
      }

      await writeAuditLog({
        actorUid: firebaseUser.uid,
        actorLabel: studentProfile.username,
        actorRole: 'student',
        action: 'EXAM_SUBMITTED',
        targetType: 'attempt',
        targetId: att.id,
        details: `Submitted "${test.title}" (${effectiveReason}). Violations: ${violationsRef.current.length}. Evaluation: ${serverEvalStatus}.`,
      });

      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => {});
      }

      navigate(`/student/results/${att.id}`, {
        replace: true,
        state: evaluatedResult ? { evaluatedResult } : undefined,
      });
    },
    [firebaseUser, navigate, studentProfile, test]
  );

  // Authoritative Countdown Timer
  useEffect(() => {
    if (!attempt || !test) return;
    const interval = window.setInterval(() => {
      const authoritativeNow = Date.now() + serverOffsetMs;
      const rem = Math.max(0, attempt.expiresAtMs - authoritativeNow);
      setRemainingMs(rem);
      if (rem <= 0 && !isSubmittingRef.current) {
        void finalizeSubmission('TIME_EXPIRED');
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [attempt, test, serverOffsetMs, finalizeSubmission]);

  // Periodic server clock sync every 30s
  useEffect(() => {
    if (!attempt || !test) return;
    const syncInterval = window.setInterval(async () => {
      try {
        const res = await apiRequest<{ serverTimeMs: number }>('/api/time');
        setServerOffsetMs(res.serverTimeMs - Date.now());
      } catch {
        // Ignore transient network hiccup
      }
    }, 30_000);
    return () => window.clearInterval(syncInterval);
  }, [attempt, test]);

  // Integrity Monitoring: Fullscreen exit + Tab visibility + Window blur (debounced to prevent double-counting)
  useEffect(() => {
    if (!attempt || !test) return;
    const { fullscreenRequired, tabSwitchMonitoring, maxViolations, autoSubmitOnViolationLimit } =
      test.securitySettings;
    if (!fullscreenRequired && !tabSwitchMonitoring) return;

    const recordViolation = (type: ViolationEvent['type'], message: string) => {
      if (isSubmittingRef.current) return;
      const now = Date.now();
      if (now - lastViolationTsRef.current < 1500) {
        return; // Deduplicate simultaneous browser events from one action
      }
      lastViolationTsRef.current = now;

      const event: ViolationEvent = {
        timestamp: new Date(now).toISOString(),
        type,
        message,
      };
      const nextViolations = [...violationsRef.current, event].slice(-100);
      violationsRef.current = nextViolations;
      setViolations(nextViolations);

      if (firebaseUser && studentProfile) {
        void writeAuditLog({
          actorUid: firebaseUser.uid,
          actorLabel: studentProfile.username,
          actorRole: 'student',
          action: 'EXAM_VIOLATION',
          targetType: 'attempt',
          targetId: attempt.id,
          details: `${type}: ${message} (Count: ${nextViolations.length}/${maxViolations})`,
        });
      }

      if (autoSubmitOnViolationLimit && nextViolations.length > maxViolations) {
        void finalizeSubmission('EXCESSIVE_FULLSCREEN_OR_TAB_VIOLATIONS');
      } else {
        void persistAttemptPatch({
          violations: nextViolations,
          violationCount: nextViolations.length,
        });
        setWarningModal({
          count: nextViolations.length,
          maxAllowed: maxViolations,
          message,
        });
      }
    };

    const onFullscreenChange = () => {
      if (fullscreenRequired && !document.fullscreenElement) {
        recordViolation('FULLSCREEN_EXIT', 'Exited fullscreen mode during active examination.');
      }
    };

    const onVisibilityChange = () => {
      if (tabSwitchMonitoring && document.visibilityState === 'hidden') {
        recordViolation('TAB_HIDDEN', 'Switched away from the examination tab.');
      }
    };

    const onWindowBlur = () => {
      if (tabSwitchMonitoring) {
        recordViolation('WINDOW_BLUR', 'Examination browser window lost focus.');
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [attempt, test, firebaseUser, studentProfile, persistAttemptPatch, finalizeSubmission]);

  // Begin Examination handler
  const handleBeginExam = async () => {
    if (!test || !firebaseUser || !studentProfile) return;
    setAccessCodeError(null);
    setStarting(true);

    try {
      if (test.requireAccessCode) {
        const verify = await apiRequest<{ valid: boolean }>('/api/exam/verify-access-code', {
          method: 'POST',
          body: {
            testId: test.id,
            accessCode: accessCodeInput,
            expectedHash: test.accessCodeHash,
          },
        });
        if (!verify.valid) {
          setAccessCodeError('Invalid examination access code.');
          setStarting(false);
          return;
        }
      }

      if (test.securitySettings.fullscreenRequired) {
        if (!document.documentElement.requestFullscreen) {
          setFullscreenUnsupportedWarning(true);
        } else {
          try {
            await document.documentElement.requestFullscreen();
          } catch {
            setFullscreenUnsupportedWarning(true);
          }
        }
      }

      const attemptId = `att_${test.id}_${firebaseUser.uid}_${Date.now()}`;
      const serverStart = await apiRequest<{
        startedAtMs: number;
        expiresAtMs: number;
        serverTimeMs: number;
        timerSignature: string;
      }>('/api/exam/start', {
        method: 'POST',
        body: {
          attemptId,
          testId: test.id,
          durationMinutes: test.durationMinutes,
          endTimeIso: test.endTimeIso,
        },
      });

      const qIds = questions.map((q) => q.questionId);
      const questionOrder = test.questionSettings.randomizeQuestions ? shuffleArray(qIds) : qIds;
      const optionOrderMap: Record<string, string[]> = {};
      for (const q of questions) {
        const keys = q.options.map((o) => o.key);
        optionOrderMap[q.questionId] =
          test.questionSettings.randomizeOptions && q.questionType !== 'true_false'
            ? shuffleArray(keys)
            : keys;
      }

      const initialVisited = questionOrder.length > 0 ? [questionOrder[0]] : [];
      const newAttempt: ExamAttempt = {
        id: attemptId,
        testId: test.id,
        testTitle: test.title,
        studentUid: firebaseUser.uid,
        studentProfileId: studentProfile.profileId,
        studentUsername: studentProfile.username,
        studentName: studentProfile.displayName,
        studentGroup: studentProfile.group || 'General',
        status: 'in_progress',
        questionOrder,
        optionOrderMap,
        answers: {},
        markedForReview: [],
        visitedQuestions: initialVisited,
        violations: [],
        violationCount: 0,
        submissionReason: '',
        startedAtMs: serverStart.startedAtMs,
        expiresAtMs: serverStart.expiresAtMs,
        timerSignature: serverStart.timerSignature,
      };

      try {
        await setDoc(doc(db, 'attempts', attemptId), {
          ...newAttempt,
          startedAt: serverTimestamp(),
          submittedAt: null,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `attempts/${attemptId}`);
      }

      await writeAuditLog({
        actorUid: firebaseUser.uid,
        actorLabel: studentProfile.username,
        actorRole: 'student',
        action: 'EXAM_STARTED',
        targetType: 'attempt',
        targetId: attemptId,
        details: `Started "${test.title}".`,
      });

      setServerOffsetMs(serverStart.serverTimeMs - Date.now());
      setRemainingMs(Math.max(0, serverStart.expiresAtMs - serverStart.serverTimeMs));
      setAttempt(newAttempt);
      setVisitedQuestions(initialVisited);
    } catch (err) {
      setAccessCodeError(err instanceof Error ? err.message : 'Unable to start examination.');
    } finally {
      setStarting(false);
    }
  };

  const navigateToIndex = (nextIdx: number) => {
    if (!test || nextIdx < 0 || nextIdx >= orderedQuestions.length) return;
    if (!test.questionSettings.allowNavigation && nextIdx < currentIdx) return;

    if (!test.questionSettings.allowAnswerChanges && currentQuestion) {
      const hasAns = (answers[currentQuestion.questionId] || []).length > 0;
      if (hasAns) {
        setLockedQuestions((prev) => new Set(prev).add(currentQuestion.questionId));
      }
    }

    const targetQ = orderedQuestions[nextIdx];
    if (targetQ && !visitedQuestions.includes(targetQ.questionId)) {
      const nextVisited = [...visitedQuestions, targetQ.questionId];
      setVisitedQuestions(nextVisited);
      visitedRef.current = nextVisited;
      scheduleAutosave();
    }
    setCurrentIdx(nextIdx);
  };

  const handleSelectOption = (question: ExamTestQuestion, optionKey: string) => {
    if (lockedQuestions.has(question.questionId) || isSubmittingRef.current) return;
    const prevSelected = answers[question.questionId] || [];
    let nextSelected: string[];

    if (question.questionType === 'multiple_select') {
      nextSelected = prevSelected.includes(optionKey)
        ? prevSelected.filter((k) => k !== optionKey)
        : [...prevSelected, optionKey].sort();
    } else {
      nextSelected = [optionKey];
    }

    const nextAnswers = { ...answers, [question.questionId]: nextSelected };
    setAnswers(nextAnswers);
    answersRef.current = nextAnswers;
    scheduleAutosave();
  };

  const handleClearResponse = (qId: string) => {
    if (lockedQuestions.has(qId) || isSubmittingRef.current) return;
    const nextAnswers = { ...answers };
    delete nextAnswers[qId];
    setAnswers(nextAnswers);
    answersRef.current = nextAnswers;
    scheduleAutosave();
  };

  const handleToggleMarkReview = (qId: string) => {
    if (!test?.questionSettings.allowMarkForReview) return;
    const next = markedForReview.includes(qId)
      ? markedForReview.filter((x) => x !== qId)
      : [...markedForReview, qId];
    setMarkedForReview(next);
    markedRef.current = next;
    scheduleAutosave();
  };

  const unansweredCount = useMemo(() => {
    return orderedQuestions.filter((q) => (answers[q.questionId] || []).length === 0).length;
  }, [orderedQuestions, answers]);

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-xs text-neutral-500">
        Preparing examination environment...
      </div>
    );
  }

  if (loadError || !test) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="max-w-md w-full border border-neutral-200 p-8">
          <h1 className="text-lg font-semibold text-neutral-950 mb-2">Examination Unavailable</h1>
          <p className="text-xs text-neutral-600 mb-6">{loadError || 'Unable to load test.'}</p>
          <button
            type="button"
            onClick={() => navigate('/student')}
            className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white cursor-pointer"
          >
            Return to Dashboard
          </button>
        </div>
      </div>
    );
  }

  // --- PRE-EXAM BRIEFING SCREEN ---
  if (!attempt) {
    return (
      <div className="min-h-screen bg-white text-neutral-950 flex flex-col">
        <header className="h-16 border-b border-neutral-200 px-6 lg:px-10 flex items-center justify-between">
          <span className="text-base font-semibold font-display">ExamDesk</span>
          <button
            type="button"
            onClick={() => navigate('/student')}
            className="text-xs text-neutral-600 hover:text-neutral-950 cursor-pointer"
          >
            Back to Dashboard
          </button>
        </header>

        <main className="flex-1 max-w-3xl w-full mx-auto px-6 py-12 space-y-8">
          <div className="space-y-2 border-b border-neutral-200 pb-6">
            <p className="text-xs font-mono text-neutral-500">{test.category}</p>
            <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">{test.title}</h1>
            {test.description && <p className="text-sm text-neutral-600">{test.description}</p>}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-neutral-200 border border-neutral-200">
            <div className="bg-white p-4">
              <p className="text-[11px] text-neutral-500">Questions</p>
              <p className="text-xl font-mono font-semibold tabular-nums mt-1">
                {questions.length}
              </p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[11px] text-neutral-500">Maximum Marks</p>
              <p className="text-xl font-mono font-semibold tabular-nums mt-1">{test.maxMarks}</p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[11px] text-neutral-500">Duration</p>
              <p className="text-xl font-mono font-semibold tabular-nums mt-1">
                {test.durationMinutes} min
              </p>
            </div>
            <div className="bg-white p-4">
              <p className="text-[11px] text-neutral-500">Passing</p>
              <p className="text-xl font-mono font-semibold tabular-nums mt-1">
                {test.passingPercentage}%
              </p>
            </div>
          </div>

          <div className="border border-neutral-200 p-6 space-y-4">
            <h2 className="text-sm font-semibold text-neutral-950">Instructions &amp; Rules</h2>
            <p className="text-xs text-neutral-700 leading-relaxed whitespace-pre-line">
              {test.instructions}
            </p>
            <ul className="space-y-2 text-xs text-neutral-700 border-t border-neutral-100 pt-4">
              <li>
                • Negative marking applies per question where configured. Unanswered questions earn
                0 marks.
              </li>
              <li>
                • Timer runs authoritatively on the server and continues if you refresh or
                disconnect.
              </li>
              {test.securitySettings.fullscreenRequired && (
                <li>
                  • Fullscreen mode is required. Exiting fullscreen or switching tabs is logged as a
                  violation (limit: {test.securitySettings.maxViolations} warnings before automatic
                  submission).
                </li>
              )}
              <li className="text-neutral-500">
                • Note: Browser fullscreen monitoring detects tab switches, focus loss, and
                fullscreen exits within this browser session; it is an integrity-monitoring tool
                rather than a locked hardware kiosk.
              </li>
            </ul>
          </div>

          {test.requireAccessCode && (
            <div className="border border-neutral-200 p-5 space-y-2">
              <label className="block text-xs font-medium text-neutral-900">
                Examination Access Code Required
              </label>
              <input
                type="text"
                value={accessCodeInput}
                onChange={(e) => setAccessCodeInput(e.target.value)}
                placeholder="Enter access code provided by invigilator"
                className="w-full max-w-sm h-10 px-3 text-xs font-mono border border-neutral-300 focus:outline-none focus:border-neutral-950"
              />
            </div>
          )}

          {accessCodeError && (
            <div className="border border-neutral-950 bg-neutral-50 px-4 py-3 text-xs text-neutral-950">
              {accessCodeError}
            </div>
          )}

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => navigate('/student')}
              className="px-4 py-2.5 text-xs border border-neutral-300 hover:bg-neutral-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={starting || questions.length === 0}
              onClick={() => void handleBeginExam()}
              className="px-6 py-2.5 text-sm font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 cursor-pointer flex items-center gap-2"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{starting ? 'Starting Session...' : 'Begin Examination'}</span>
            </button>
          </div>
        </main>
      </div>
    );
  }

  // --- ACTIVE DISTRACTION-FREE EXAMINATION INTERFACE ---
  const selectedForCurrent = currentQuestion ? answers[currentQuestion.questionId] || [] : [];
  const isCurrentMarked = currentQuestion
    ? markedForReview.includes(currentQuestion.questionId)
    : false;
  const isCurrentLocked = currentQuestion
    ? lockedQuestions.has(currentQuestion.questionId)
    : false;

  return (
    <div className="min-h-screen bg-white text-neutral-950 flex flex-col select-none">
      {/* Exam Top Bar */}
      <header className="h-14 border-b border-neutral-200 px-5 flex items-center justify-between bg-white sticky top-0 z-30">
        <div className="flex items-center gap-4 min-w-0">
          <span className="text-sm font-semibold text-neutral-950 truncate">{test.title}</span>
          <span className="hidden sm:inline text-xs text-neutral-500">
            {studentProfile?.displayName}
          </span>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          {(test.securitySettings.fullscreenRequired ||
            test.securitySettings.tabSwitchMonitoring) && (
            <div className="text-xs font-mono text-neutral-700 border border-neutral-200 px-2.5 py-1">
              Violations: {violations.length}/{test.securitySettings.maxViolations}
            </div>
          )}

          <span className="text-[11px] font-mono text-neutral-500 hidden sm:inline">
            {saveState}
          </span>

          <div
            className={`px-3 py-1.5 border font-mono text-sm font-semibold tabular-nums ${
              remainingMs <= 120_000
                ? 'border-neutral-950 bg-neutral-950 text-white'
                : 'border-neutral-300 bg-neutral-50 text-neutral-950'
            }`}
          >
            {formatCountdown(remainingMs)}
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={() => setShowSubmitConfirm(true)}
            className="px-4 py-1.5 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 cursor-pointer"
          >
            Submit Examination
          </button>
        </div>
      </header>

      {fullscreenUnsupportedWarning && (
        <div className="bg-neutral-100 border-b border-neutral-300 px-5 py-2 text-xs text-neutral-900 flex items-center justify-between">
          <span>
            Browser fullscreen mode is unavailable or was blocked by your browser settings. Your
            session remains monitored for focus loss and tab switches.
          </span>
          <button
            type="button"
            onClick={() => setFullscreenUnsupportedWarning(false)}
            className="underline ml-4 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {submitError && (
        <div className="border-b border-neutral-950 bg-neutral-50 px-5 py-2.5 text-xs text-neutral-950 flex items-center justify-between gap-4">
          <span>{submitError}</span>
          <button
            type="button"
            onClick={() => setSubmitError(null)}
            className="underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 max-w-[1440px] w-full mx-auto">
        {/* Question Viewport */}
        <section
          className={`${
            test.questionSettings.showQuestionPalette ? 'lg:col-span-9' : 'lg:col-span-12'
          } p-6 lg:p-10 flex flex-col justify-between border-r border-neutral-200`}
        >
          {currentQuestion ? (
            <div className="max-w-3xl space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-neutral-200">
                <div className="flex items-center gap-3 text-xs">
                  <span className="font-mono font-semibold text-neutral-950">
                    Question {currentIdx + 1} of {orderedQuestions.length}
                  </span>
                  <span className="text-neutral-400">·</span>
                  <span className="text-neutral-600">
                    {currentQuestion.questionType === 'multiple_select'
                      ? 'Multiple Select'
                      : currentQuestion.questionType === 'true_false'
                      ? 'True / False'
                      : 'Single Choice'}
                  </span>
                </div>
                <span className="text-xs font-mono text-neutral-700">
                  +{currentQuestion.marks} marks / -{currentQuestion.negativeMarks} negative
                </span>
              </div>

              <div className="space-y-4">
                <p className="text-base font-medium text-neutral-950 leading-relaxed whitespace-pre-line">
                  {currentQuestion.questionText}
                </p>

                {currentQuestion.imageUrl && (
                  <img
                    src={currentQuestion.imageUrl}
                    alt="Question diagram"
                    referrerPolicy="no-referrer"
                    className="max-h-72 object-contain border border-neutral-200 p-2 bg-white"
                  />
                )}
              </div>

              <div className="space-y-2.5 pt-2">
                {currentQuestion.options.map((opt, oIdx) => {
                  const isSelected = selectedForCurrent.includes(opt.key);
                  const displayLetter = String.fromCharCode(65 + oIdx);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={isCurrentLocked}
                      onClick={() => handleSelectOption(currentQuestion, opt.key)}
                      className={`w-full text-left p-4 border transition-colors flex items-start gap-3.5 cursor-pointer disabled:cursor-not-allowed ${
                        isSelected
                          ? 'border-neutral-950 bg-neutral-950 text-white'
                          : 'border-neutral-200 bg-white text-neutral-950 hover:border-neutral-400'
                      }`}
                    >
                      <span
                        className={`w-6 h-6 text-xs font-mono flex items-center justify-center border shrink-0 ${
                          isSelected
                            ? 'border-white text-white'
                            : 'border-neutral-300 text-neutral-700'
                        }`}
                      >
                        {displayLetter}
                      </span>
                      <span className="text-sm leading-relaxed pt-0.5">{opt.text}</span>
                    </button>
                  );
                })}
              </div>

              {isCurrentLocked && (
                <p className="text-xs text-neutral-500">
                  Answer changes are locked for previously answered questions in this examination.
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-neutral-500">No questions loaded.</p>
          )}

          {/* Question Footer Controls */}
          <div className="pt-8 mt-8 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-3 max-w-3xl">
            <div className="flex items-center gap-2">
              {test.questionSettings.allowNavigation && (
                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => navigateToIndex(currentIdx - 1)}
                  className="px-3.5 py-2 text-xs font-medium border border-neutral-300 hover:bg-neutral-50 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Previous</span>
                </button>
              )}

              {currentQuestion && !isCurrentLocked && (
                <button
                  type="button"
                  onClick={() => handleClearResponse(currentQuestion.questionId)}
                  className="px-3.5 py-2 text-xs text-neutral-600 border border-neutral-300 hover:bg-neutral-50 cursor-pointer"
                >
                  Clear Response
                </button>
              )}

              {test.questionSettings.allowMarkForReview && currentQuestion && (
                <button
                  type="button"
                  onClick={() => handleToggleMarkReview(currentQuestion.questionId)}
                  className={`px-3.5 py-2 text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
                    isCurrentMarked
                      ? 'border-neutral-950 bg-neutral-100 text-neutral-950'
                      : 'border-neutral-300 text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>{isCurrentMarked ? 'Marked for Review' : 'Mark for Review'}</span>
                </button>
              )}
            </div>

            {currentIdx < orderedQuestions.length - 1 ? (
              <button
                type="button"
                onClick={() => navigateToIndex(currentIdx + 1)}
                className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 flex items-center gap-1 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(true)}
                className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 cursor-pointer"
              >
                Finish &amp; Submit
              </button>
            )}
          </div>
        </section>

        {/* Question Palette Sidebar */}
        {test.questionSettings.showQuestionPalette && (
          <aside className="lg:col-span-3 p-6 bg-neutral-50/50 space-y-6">
            <div>
              <h2 className="text-xs font-semibold text-neutral-950 mb-3">Question Palette</h2>
              <div className="grid grid-cols-5 gap-2">
                {orderedQuestions.map((q, idx) => {
                  const isVisited = visitedQuestions.includes(q.questionId);
                  const isAnswered = (answers[q.questionId] || []).length > 0;
                  const isMarked = markedForReview.includes(q.questionId);
                  const isActive = idx === currentIdx;

                  let styleClass = 'bg-white border-neutral-300 text-neutral-700'; // Not visited
                  if (isAnswered && isMarked) {
                    styleClass =
                      'bg-neutral-950 border-neutral-950 text-white ring-2 ring-offset-1 ring-neutral-950';
                  } else if (isMarked) {
                    styleClass = 'bg-white border-2 border-neutral-950 text-neutral-950';
                  } else if (isAnswered) {
                    styleClass = 'bg-neutral-800 border-neutral-800 text-white';
                  } else if (isVisited) {
                    styleClass = 'bg-neutral-200 border-neutral-400 text-neutral-900';
                  }

                  return (
                    <button
                      key={q.questionId}
                      type="button"
                      disabled={!test.questionSettings.allowNavigation && idx < currentIdx}
                      onClick={() => navigateToIndex(idx)}
                      className={`h-9 text-xs font-mono font-medium border transition-colors cursor-pointer disabled:opacity-40 ${styleClass} ${
                        isActive ? 'underline underline-offset-4' : ''
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Clear Monochrome Legend */}
            <div className="border-t border-neutral-200 pt-4 space-y-2 text-[11px] text-neutral-700">
              <p className="font-semibold text-neutral-950 mb-2">Legend</p>
              <div className="flex items-center gap-2.5">
                <span className="w-4 h-4 border border-neutral-300 bg-white inline-block" />
                <span>Not visited</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-4 h-4 border border-neutral-400 bg-neutral-200 inline-block" />
                <span>Visited, unanswered</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-4 h-4 border border-neutral-800 bg-neutral-800 inline-block" />
                <span>Answered</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-4 h-4 border-2 border-neutral-950 bg-white inline-block" />
                <span>Marked for review</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-4 h-4 bg-neutral-950 ring-1 ring-neutral-950 ring-offset-1 inline-block" />
                <span>Answered &amp; marked</span>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* Integrity Violation Warning Modal */}
      {warningModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-neutral-950 max-w-md w-full p-6">
            <div className="flex items-center gap-2 text-neutral-950 mb-2">
              <ShieldAlert className="w-5 h-5" />
              <h3 className="text-base font-semibold">
                {warningModal.count >= warningModal.maxAllowed
                  ? `Final Warning (${warningModal.count} of ${warningModal.maxAllowed})`
                  : `Integrity Warning ${warningModal.count}`}
              </h3>
            </div>
            <p className="text-xs text-neutral-700 leading-relaxed mb-4">
              {warningModal.message} Any violation beyond {warningModal.maxAllowed} will
              automatically submit your examination.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setWarningModal(null);
                  if (
                    test.securitySettings.fullscreenRequired &&
                    document.documentElement.requestFullscreen &&
                    !document.fullscreenElement
                  ) {
                    void document.documentElement.requestFullscreen().catch(() => {});
                  }
                }}
                className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Return to Examination</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {showSubmitConfirm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-950 max-w-md w-full p-6">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="w-4 h-4 text-neutral-950" />
              <h3 className="text-base font-semibold text-neutral-950">Submit Examination?</h3>
            </div>
            <p className="text-xs text-neutral-600 leading-relaxed mb-4">
              You have answered{' '}
              <span className="font-mono font-semibold text-neutral-950">
                {orderedQuestions.length - unansweredCount}
              </span>{' '}
              of{' '}
              <span className="font-mono font-semibold text-neutral-950">
                {orderedQuestions.length}
              </span>{' '}
              questions. Once submitted, your responses are locked and cannot be modified.
            </p>
            {!test.questionSettings.allowUnanswered && unansweredCount > 0 && (
              <div className="mb-4 border border-neutral-950 bg-neutral-50 p-3 text-xs text-neutral-950">
                This examination requires all questions to be answered ({unansweredCount}{' '}
                remaining) before manual submission.
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(false)}
                className="px-4 py-2 text-xs border border-neutral-300 cursor-pointer"
              >
                Continue Writing
              </button>
              <button
                type="button"
                disabled={
                  submitting ||
                  (!test.questionSettings.allowUnanswered && unansweredCount > 0)
                }
                onClick={() => void finalizeSubmission('MANUAL')}
                className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white disabled:opacity-40 cursor-pointer"
              >
                {submitting ? 'Submitting...' : 'Confirm Submission'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
