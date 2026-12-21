import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest } from '../../lib/api';
import { isResultReleased, timestampToMs } from '../../lib/utils';
import {
  fetchAttemptsForStudent,
  fetchPublishedTestsForStudent,
  fetchResultsForStudent,
} from '../../services/firestoreService';
import type { ExamAttempt, ExamResult, ExamTest } from '../../types/exam';

export function StudentDashboard() {
  const { firebaseUser, studentProfile } = useAuth();
  const [tests, setTests] = useState<ExamTest[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!firebaseUser || !studentProfile) return;
    setLoading(true);
    setError(null);
    try {
      const [t, a, r] = await Promise.all([
        fetchPublishedTestsForStudent(studentProfile),
        fetchAttemptsForStudent(firebaseUser.uid, studentProfile.profileId),
        fetchResultsForStudent(firebaseUser.uid, studentProfile.profileId),
      ]);
      const existingIds = new Set(r.map((item) => item.attemptId));
      const sealedPending = a.filter(
        (att) =>
          att.status !== 'in_progress' &&
          !existingIds.has(att.id) &&
          Boolean(att.sealedResultToken)
      );
      let mergedResults = [...r];
      if (sealedPending.length > 0) {
        const verifiedList = await Promise.all(
          sealedPending.map(async (att) => {
            try {
              const res = await apiRequest<{ result: ExamResult }>('/api/exam/verify-result', {
                method: 'POST',
                body: { attemptId: att.id, sealedResultToken: att.sealedResultToken },
              });
              return res.result || null;
            } catch {
              return null;
            }
          })
        );
        for (const item of verifiedList) {
          if (item && !existingIds.has(item.attemptId)) {
            mergedResults.push(item);
            existingIds.add(item.attemptId);
          }
        }
      }

      setTests(t);
      setAttempts(a);
      setResults(mergedResults);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load your assessments.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, studentProfile]);

  useEffect(() => {
    void load();
  }, [load]);

  const releasedResults = useMemo(
    () => results.filter((r) => isResultReleased(r.released, r.releaseAtIso)),
    [results]
  );
  const hasUnreleasedResults = results.length > releasedResults.length;

  const avgScoreDisplay = useMemo(() => {
    if (releasedResults.length > 0) {
      const avg = Number(
        (
          releasedResults.reduce((sum, r) => sum + r.percentage, 0) / releasedResults.length
        ).toFixed(1)
      );
      return `${avg}%`;
    }
    return hasUnreleasedResults ? '—' : '0%';
  }, [releasedResults, hasUnreleasedResults]);

  const bestScoreDisplay = useMemo(() => {
    if (releasedResults.length > 0) {
      return `${Number(Math.max(...releasedResults.map((r) => r.percentage)).toFixed(1))}%`;
    }
    return hasUnreleasedResults ? '—' : '0%';
  }, [releasedResults, hasUnreleasedResults]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-24 border border-neutral-200 bg-neutral-50 animate-pulse" />
        <div className="h-64 border border-neutral-200 bg-neutral-50 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {error && (
        <div className="border border-neutral-950 bg-neutral-50 px-4 py-3 text-xs text-neutral-950 flex items-center justify-between gap-4">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="underline font-medium shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-neutral-200 pb-6">
        <div>
          <p className="text-xs font-mono text-neutral-500">
            {studentProfile?.group || 'General'} · {studentProfile?.username}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-950 mt-1">
            Welcome, {studentProfile?.displayName}
          </h1>
        </div>
      </div>

      {/* Personal Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-neutral-200 border border-neutral-200">
        <div className="bg-white p-4">
          <p className="text-[11px] text-neutral-500">Assigned Assessments</p>
          <p className="text-2xl font-mono font-semibold tabular-nums mt-1">{tests.length}</p>
        </div>
        <div className="bg-white p-4">
          <p className="text-[11px] text-neutral-500">Completed Attempts</p>
          <p className="text-2xl font-mono font-semibold tabular-nums mt-1">
            {attempts.filter((a) => a.status !== 'in_progress').length}
          </p>
        </div>
        <div className="bg-white p-4">
          <p className="text-[11px] text-neutral-500">Average Score</p>
          <p className="text-2xl font-mono font-semibold tabular-nums mt-1">{avgScoreDisplay}</p>
        </div>
        <div className="bg-white p-4">
          <p className="text-[11px] text-neutral-500">Best Score</p>
          <p className="text-2xl font-mono font-semibold tabular-nums mt-1">{bestScoreDisplay}</p>
        </div>
      </div>

      {/* Assigned Examinations */}
      <div className="space-y-4">
        <h2 className="text-base font-semibold text-neutral-950">Assigned Examinations</h2>
        {tests.length === 0 ? (
          <div className="border border-neutral-200 p-10 text-center text-xs text-neutral-500">
            No examinations are currently assigned to your account.
          </div>
        ) : (
          <div className="border border-neutral-200 divide-y divide-neutral-200 bg-white">
            {tests.map((test) => {
              const testAttempts = attempts.filter((a) => a.testId === test.id);
              const inProgress = testAttempts.find((a) => a.status === 'in_progress');
              const completed = testAttempts
                .filter((a) => a.status !== 'in_progress')
                .sort(
                  (a, b) =>
                    (timestampToMs(b.submittedAt || b.startedAt) || b.startedAtMs || 0) -
                    (timestampToMs(a.submittedAt || a.startedAt) || a.startedAtMs || 0)
                );
              const latestCompleted = completed[0];
              const canAttempt =
                test.status !== 'completed' && completed.length < test.maxAttempts;

              const now = Date.now();
              const beforeStart = test.startTimeIso && new Date(test.startTimeIso).getTime() > now;
              const afterEnd = test.endTimeIso && new Date(test.endTimeIso).getTime() < now;

              return (
                <div
                  key={test.id}
                  className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                      <span>{test.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{test.questionCount} questions</span>
                      <span aria-hidden="true">·</span>
                      <span>{test.maxMarks} marks</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {test.durationMinutes} min
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-neutral-950">{test.title}</h3>
                    {test.description && (
                      <p className="text-xs text-neutral-600 line-clamp-2">{test.description}</p>
                    )}
                    <p className="text-[11px] font-mono text-neutral-500">
                      Attempts used: {completed.length} / {test.maxAttempts}
                      {test.securitySettings.fullscreenRequired
                        ? ' · Fullscreen Required'
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {latestCompleted && (
                      <Link
                        to={`/student/results/${latestCompleted.id}`}
                        className="px-3.5 py-2 text-xs font-medium border border-neutral-300 text-neutral-800 hover:bg-neutral-50 whitespace-nowrap"
                      >
                        View Result
                      </Link>
                    )}

                    {inProgress ? (
                      <Link
                        to={`/exam/${test.id}`}
                        className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <span>Resume Examination</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    ) : beforeStart ? (
                      <span className="px-3.5 py-2 text-xs border border-neutral-200 text-neutral-500">
                        Opens {new Date(test.startTimeIso).toLocaleString()}
                      </span>
                    ) : afterEnd ? (
                      <span className="px-3.5 py-2 text-xs border border-neutral-200 text-neutral-500">
                        Window Closed
                      </span>
                    ) : canAttempt ? (
                      <Link
                        to={`/exam/${test.id}`}
                        className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <span>Open Examination</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    ) : (
                      <span className="px-3.5 py-2 text-xs border border-neutral-200 text-neutral-500">
                        Completed
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
