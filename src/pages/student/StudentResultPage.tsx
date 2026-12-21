import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Clock, Minus, X } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest } from '../../lib/api';
import { db } from '../../lib/firebase';
import { formatDurationSeconds, isResultReleased, timestampToMs } from '../../lib/utils';
import { fetchAttemptsForStudent, fetchResultsForStudent } from '../../services/firestoreService';
import type { ExamAttempt, ExamResult } from '../../types/exam';

export function StudentResultPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const location = useLocation();
  const { firebaseUser, studentProfile } = useAuth();
  const [results, setResults] = useState<ExamResult[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [detailResult, setDetailResult] = useState<ExamResult | null>(null);
  const [detailAttempt, setDetailAttempt] = useState<ExamAttempt | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseUser) return;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        if (attemptId) {
          const [resSnap, attSnap] = await Promise.all([
            getDoc(doc(db, 'results', attemptId)).catch(() => null),
            getDoc(doc(db, 'attempts', attemptId)).catch(() => null),
          ]);
          const attData = attSnap && attSnap.exists() ? (attSnap.data() as ExamAttempt) : null;
          setDetailAttempt(attData);

          if (resSnap && resSnap.exists()) {
            setDetailResult(resSnap.data() as ExamResult);
          } else {
            const stateResult = (
              location.state as { evaluatedResult?: ExamResult } | null
            )?.evaluatedResult;
            if (stateResult && stateResult.attemptId === attemptId) {
              setDetailResult(stateResult);
            } else {
              let resolved: ExamResult | null = null;
              try {
                const raw = sessionStorage.getItem(`examdesk_result_${attemptId}`);
                if (raw) {
                  const parsed = JSON.parse(raw) as ExamResult;
                  if (parsed?.attemptId === attemptId) resolved = parsed;
                }
              } catch {
                // Ignore storage parsing errors
              }

              if (!resolved && attData?.sealedResultToken) {
                try {
                  const verified = await apiRequest<{ result: ExamResult }>(
                    '/api/exam/verify-result',
                    {
                      method: 'POST',
                      body: {
                        attemptId,
                        sealedResultToken: attData.sealedResultToken,
                      },
                    }
                  );
                  if (verified?.result) {
                    resolved = verified.result;
                  }
                } catch {
                  // Pending admin finalization
                }
              }
              setDetailResult(resolved);
            }
          }
        } else {
          const [r, a] = await Promise.all([
            fetchResultsForStudent(firebaseUser.uid, studentProfile?.profileId),
            fetchAttemptsForStudent(firebaseUser.uid, studentProfile?.profileId),
          ]);
          const existingIds = new Set(r.map((item) => item.attemptId));
          const unstoredWithToken = a.filter(
            (att) =>
              att.status !== 'in_progress' &&
              !existingIds.has(att.id) &&
              Boolean(att.sealedResultToken)
          );

          let mergedResults = [...r];
          if (unstoredWithToken.length > 0) {
            const verifiedList = await Promise.all(
              unstoredWithToken.map(async (att) => {
                try {
                  const res = await apiRequest<{ result: ExamResult }>('/api/exam/verify-result', {
                    method: 'POST',
                    body: {
                      attemptId: att.id,
                      sealedResultToken: att.sealedResultToken,
                    },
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

          const attemptTsMap = new Map<string, number>();
          for (const att of a) {
            attemptTsMap.set(
              att.id,
              timestampToMs(att.submittedAt) || att.startedAtMs || timestampToMs(att.startedAt)
            );
          }

          mergedResults.sort(
            (x, y) =>
              (timestampToMs(y.evaluatedAt || y.createdAt) || attemptTsMap.get(y.attemptId) || 0) -
              (timestampToMs(x.evaluatedAt || x.createdAt) || attemptTsMap.get(x.attemptId) || 0)
          );
          setResults(mergedResults);
          setAttempts(a);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load results.');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [attemptId, firebaseUser, location.state, studentProfile?.profileId]);

  if (loading) {
    return <div className="py-12 text-center text-xs text-neutral-500">Loading scorecard...</div>;
  }

  if (error) {
    return (
      <div className="max-w-2xl mx-auto border border-neutral-950 bg-neutral-50 p-6 text-xs text-neutral-950 space-y-3">
        <p>{error}</p>
        <Link to="/student" className="inline-block underline font-medium">
          Return to Dashboard
        </Link>
      </div>
    );
  }

  // --- DETAIL VIEW FOR A SPECIFIC ATTEMPT ---
  if (attemptId) {
    const releaseWait =
      detailResult && !isResultReleased(detailResult.released, detailResult.releaseAtIso);

    if (!detailResult) {
      return (
        <div className="max-w-2xl mx-auto border border-neutral-200 p-8 bg-white space-y-4">
          <Link
            to="/student/results"
            className="inline-flex items-center gap-1.5 text-xs text-neutral-600 hover:text-neutral-950"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Results</span>
          </Link>
          <h1 className="text-xl font-semibold text-neutral-950">
            Submission Recorded &amp; Locked
          </h1>
          <p className="text-xs text-neutral-600 leading-relaxed">
            Your responses for{' '}
            <span className="font-medium text-neutral-950">
              {detailAttempt?.testTitle || 'this examination'}
            </span>{' '}
            have been securely submitted ({detailAttempt?.submissionReason || 'MANUAL'}) and are
            awaiting final evaluation by the administrator.
          </p>
        </div>
      );
    }

    if (releaseWait) {
      return (
        <div className="max-w-2xl mx-auto border border-neutral-200 p-8 bg-white space-y-4">
          <Link
            to="/student/results"
            className="inline-flex items-center gap-1.5 text-xs text-neutral-600 hover:text-neutral-950"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Results</span>
          </Link>
          <h1 className="text-xl font-semibold text-neutral-950">{detailResult.testTitle}</h1>
          <p className="text-xs text-neutral-600 leading-relaxed">
            Your examination has been submitted and evaluated. Per the examination release schedule,
            scores will become visible{' '}
            {detailResult.releaseAtIso
              ? `on ${new Date(detailResult.releaseAtIso).toLocaleString()}`
              : 'once released by the administrator'}
            .
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-8 max-w-4xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              to="/student/results"
              className="inline-flex items-center gap-1.5 text-xs text-neutral-500 hover:text-neutral-950 mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All Results</span>
            </Link>
            <h1 className="text-2xl font-semibold tracking-tight text-neutral-950">
              {detailResult.testTitle}
            </h1>
            <p className="text-xs text-neutral-500 mt-0.5">
              Candidate: {detailResult.studentName || studentProfile?.displayName} (
              {detailResult.studentUsername || studentProfile?.username}) ·{' '}
              {detailResult.passed ? 'Passed' : 'Not Passed'}
            </p>
          </div>

          <div className="border border-neutral-950 px-5 py-3 text-right">
            <p className="text-[11px] text-neutral-500">Obtained Score</p>
            <p className="text-2xl font-mono font-semibold tabular-nums">
              {detailResult.obtainedMarks} / {detailResult.totalMarks} ({detailResult.percentage}%)
            </p>
          </div>
        </div>

        {/* Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-neutral-200 border border-neutral-200">
          <div className="bg-white p-4">
            <p className="text-[11px] text-neutral-500">Correct</p>
            <p className="text-xl font-mono font-semibold tabular-nums mt-1">
              {detailResult.correctCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-[11px] text-neutral-500">Incorrect</p>
            <p className="text-xl font-mono font-semibold tabular-nums mt-1">
              {detailResult.incorrectCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-[11px] text-neutral-500">Unanswered</p>
            <p className="text-xl font-mono font-semibold tabular-nums mt-1">
              {detailResult.unansweredCount}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-[11px] text-neutral-500">Accuracy</p>
            <p className="text-xl font-mono font-semibold tabular-nums mt-1">
              {detailResult.accuracy}%
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-[11px] text-neutral-500">Time Taken</p>
            <p className="text-xl font-mono font-semibold tabular-nums mt-1">
              {formatDurationSeconds(detailResult.timeTakenSeconds)}
            </p>
          </div>
          <div className="bg-white p-4">
            <p className="text-[11px] text-neutral-500">Submission</p>
            <p className="text-xs font-mono font-medium mt-2 break-all">
              {detailResult.submissionReason || 'MANUAL'}
            </p>
          </div>
        </div>

        {/* Question-by-Question Review */}
        {detailResult.questionBreakdown.length > 0 && (
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-neutral-950">Response Breakdown</h2>
            <div className="border border-neutral-200 divide-y divide-neutral-200 bg-white">
              {detailResult.questionBreakdown.map((item, idx) => (
                <div key={item.questionId} className="p-5 space-y-2.5">
                  <div className="flex items-start justify-between gap-4">
                    <p className="text-xs font-medium text-neutral-950">
                      <span className="font-mono text-neutral-500 mr-2">Q{idx + 1}.</span>
                      {item.questionText || `Question ${idx + 1}`}
                    </p>
                    <span className="text-xs font-mono tabular-nums shrink-0 flex items-center gap-1">
                      {item.isUnanswered ? (
                        <Minus className="w-3.5 h-3.5 text-neutral-400" />
                      ) : item.isCorrect ? (
                        <Check className="w-3.5 h-3.5 text-neutral-950" />
                      ) : (
                        <X className="w-3.5 h-3.5 text-neutral-600" />
                      )}
                      <span>
                        {item.marksAwarded > 0 ? `+${item.marksAwarded}` : item.marksAwarded} /{' '}
                        {item.maxMarks}
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-4 text-xs text-neutral-600 font-mono">
                    <span>
                      Your answer:{' '}
                      {item.selectedOptions.length > 0 ? item.selectedOptions.join('|') : 'None'}
                    </span>
                    {detailResult.showCorrectAnswers && item.correctOptions && (
                      <span className="text-neutral-950 font-semibold">
                        Correct key: {item.correctOptions.join('|')}
                      </span>
                    )}
                  </div>

                  {detailResult.showExplanations && item.explanation && (
                    <p className="text-xs text-neutral-600 border-t border-neutral-100 pt-2">
                      Explanation: {item.explanation}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // --- RESULTS LIST VIEW ---
  const resultIds = new Set(results.map((r) => r.attemptId));
  const pending = attempts.filter(
    (a) => a.status !== 'in_progress' && !resultIds.has(a.id)
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-neutral-950">My Results</h1>
        <p className="text-xs text-neutral-500 mt-0.5">
          Verified examination scorecards and performance metrics.
        </p>
      </div>

      {pending.length > 0 && (
        <div className="border border-neutral-200 bg-neutral-50 p-4 space-y-2">
          <p className="text-xs font-medium text-neutral-950 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>Recently Submitted ({pending.length})</span>
          </p>
          <div className="space-y-1.5">
            {pending.map((a) => (
              <div key={a.id} className="flex items-center justify-between text-xs">
                <span>{a.testTitle}</span>
                <Link
                  to={`/student/results/${a.id}`}
                  className="underline text-neutral-800 hover:text-neutral-950"
                >
                  Check status
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="border border-neutral-200 bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-medium text-neutral-500">
              <th className="py-3 px-4">Examination</th>
              <th className="py-3 px-4 text-right">Marks</th>
              <th className="py-3 px-4 text-right">Percentage</th>
              <th className="py-3 px-4 text-right">Accuracy</th>
              <th className="py-3 px-4 text-right">Time</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Scorecard</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {results.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-10 text-center text-neutral-500">
                  No evaluated examination results available yet.
                </td>
              </tr>
            ) : (
              results.map((r) => {
                const isReleased = isResultReleased(r.released, r.releaseAtIso);
                return (
                  <tr key={r.attemptId} className="hover:bg-neutral-50">
                    <td className="py-3 px-4 font-medium text-neutral-950">{r.testTitle}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {isReleased ? `${r.obtainedMarks} / ${r.totalMarks}` : 'Pending Release'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {isReleased ? `${r.percentage}%` : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {isReleased ? `${r.accuracy}%` : '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatDurationSeconds(r.timeTakenSeconds)}
                    </td>
                    <td className="py-3 px-4">
                      {isReleased ? (r.passed ? 'Passed' : 'Not Passed') : 'Scheduled'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <Link
                        to={`/student/results/${r.attemptId}`}
                        className="underline text-neutral-800 hover:text-neutral-950"
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
