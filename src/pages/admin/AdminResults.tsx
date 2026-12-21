import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Eye, EyeOff, RefreshCw, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { csvCell, downloadFile, formatDurationSeconds } from '../../lib/utils';
import {
  autoEvaluatePendingAttempts,
  deleteAttemptAsAdmin,
  evaluateAttemptAsAdmin,
  fetchAllAttempts,
  fetchAllResults,
  fetchPendingAttempts,
  updateResultVisibility,
} from '../../services/firestoreService';
import type { ExamAttempt, ExamResult } from '../../types/exam';

export function AdminResults() {
  const { firebaseUser } = useAuth();
  const [results, setResults] = useState<ExamResult[]>([]);
  const [pendingList, setPendingList] = useState<ExamAttempt[]>([]);
  const [failureReasons, setFailureReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [testFilter, setTestFilter] = useState('all');
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      if (firebaseUser) {
        const autoRes = await autoEvaluatePendingAttempts(
          firebaseUser.uid,
          firebaseUser.email || 'admin'
        );
        const reasons: Record<string, string> = {};
        for (const item of autoRes.failed) {
          reasons[item.attempt.id] = item.reason;
        }
        setFailureReasons(reasons);
      }

      const [r, pending, recentAttempts] = await Promise.all([
        fetchAllResults(300),
        fetchPendingAttempts(200),
        fetchAllAttempts(200),
      ]);
      setResults(r);
      const byId = new Map<string, ExamAttempt>();
      for (const a of [...pending, ...recentAttempts]) {
        if (a.status === 'submitted' || a.status === 'auto_submitted') {
          byId.set(a.id, a);
        }
      }
      setPendingList(Array.from(byId.values()));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load results.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pendingAttempts = useMemo(() => {
    const evaluatedIds = new Set(results.map((r) => r.attemptId));
    return pendingList.filter((a) => !evaluatedIds.has(a.id));
  }, [pendingList, results]);

  const testNames = useMemo(() => {
    const map = new Map<string, string>();
    results.forEach((r) => map.set(r.testId, r.testTitle));
    return Array.from(map.entries());
  }, [results]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return results.filter((r) => {
      if (testFilter !== 'all' && r.testId !== testFilter) return false;
      if (!q) return true;
      return (
        r.studentName.toLowerCase().includes(q) ||
        r.studentUsername.toLowerCase().includes(q) ||
        r.testTitle.toLowerCase().includes(q)
      );
    });
  }, [results, search, testFilter]);

  const handleEvaluateOne = async (att: ExamAttempt) => {
    if (!firebaseUser) return;
    setEvaluatingId(att.id);
    setErrorMsg(null);
    try {
      await evaluateAttemptAsAdmin(att, firebaseUser.uid, firebaseUser.email || 'admin');
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to evaluate attempt.';
      setFailureReasons((prev) => ({ ...prev, [att.id]: msg }));
      setErrorMsg(msg);
    } finally {
      setEvaluatingId(null);
    }
  };

  const handleDeleteOrphan = async (att: ExamAttempt) => {
    if (!firebaseUser) return;
    setDeletingId(att.id);
    setErrorMsg(null);
    try {
      await deleteAttemptAsAdmin(att.id, firebaseUser.uid, firebaseUser.email || 'admin');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove orphaned attempt.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleRelease = async (r: ExamResult) => {
    if (!firebaseUser) return;
    setErrorMsg(null);
    try {
      const nextReleased = !r.released;
      await updateResultVisibility(
        r.attemptId,
        {
          released: nextReleased,
          ...(nextReleased ? { releaseAtIso: '' } : {}),
          leaderboardPublished: nextReleased && r.showLeaderboard,
        },
        firebaseUser.uid,
        firebaseUser.email || 'admin'
      );
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update result visibility.');
    }
  };

  const handleExportCsv = () => {
    const header = [
      'student_name',
      'username',
      'group',
      'test_title',
      'obtained_marks',
      'total_marks',
      'percentage',
      'accuracy',
      'correct',
      'incorrect',
      'unanswered',
      'time_seconds',
      'violations',
      'submission_reason',
      'passed',
    ].join(',');
    const rows = filtered.map((r) =>
      [
        csvCell(r.studentName),
        csvCell(r.studentUsername),
        csvCell(r.studentGroup),
        csvCell(r.testTitle),
        csvCell(r.obtainedMarks),
        csvCell(r.totalMarks),
        csvCell(r.percentage),
        csvCell(r.accuracy),
        csvCell(r.correctCount),
        csvCell(r.incorrectCount),
        csvCell(r.unansweredCount),
        csvCell(r.timeTakenSeconds),
        csvCell(r.violationCount),
        csvCell(r.submissionReason),
        csvCell(r.passed ? 'Passed' : 'Failed'),
      ].join(',')
    );
    downloadFile('examdesk_results.csv', [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-neutral-950">
            Examination Results
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Evaluate pending submissions, manage result release, and export scorecards.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3 py-2 text-xs border border-neutral-300 bg-white hover:bg-neutral-50 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-2 text-xs border border-neutral-300 bg-white hover:bg-neutral-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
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

      {pendingAttempts.length > 0 && (
        <div className="border border-neutral-950 bg-neutral-50 p-4 space-y-3">
          <div>
            <p className="text-xs font-semibold text-neutral-950">
              Pending &amp; Unresolved Submissions ({pendingAttempts.length})
            </p>
            <p className="text-[11px] text-neutral-600 mt-0.5">
              Completed attempts usually evaluate automatically. Submissions listed here could not
              be recovered automatically.
            </p>
          </div>
          <div className="divide-y divide-neutral-200 border border-neutral-200 bg-white">
            {pendingAttempts.map((att) => (
              <div
                key={att.id}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div>
                    <span className="font-medium text-neutral-950">{att.studentName}</span>{' '}
                    <span className="font-mono text-neutral-500">({att.studentUsername})</span> —{' '}
                    <span>{att.testTitle}</span>{' '}
                    <span className="text-neutral-500">({att.submissionReason || 'MANUAL'})</span>
                  </div>
                  {failureReasons[att.id] && (
                    <p className="text-[11px] text-neutral-600">{failureReasons[att.id]}</p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={evaluatingId === att.id || deletingId === att.id}
                    onClick={() => void handleEvaluateOne(att)}
                    className="px-3 py-1.5 text-xs font-medium bg-neutral-950 text-white disabled:opacity-50 cursor-pointer"
                  >
                    {evaluatingId === att.id ? 'Retrying...' : 'Retry'}
                  </button>
                  <button
                    type="button"
                    disabled={evaluatingId === att.id || deletingId === att.id}
                    onClick={() => void handleDeleteOrphan(att)}
                    title="Delete unrecoverable attempt"
                    className="px-2.5 py-1.5 text-xs border border-neutral-300 text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 cursor-pointer flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{deletingId === att.id ? 'Removing...' : 'Delete Orphan'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student name, username, or examination..."
            className="w-full h-9 pl-9 pr-3 text-xs border border-neutral-300 bg-white"
          />
        </div>
        <select
          value={testFilter}
          onChange={(e) => setTestFilter(e.target.value)}
          className="h-9 px-3 text-xs border border-neutral-300 bg-white"
        >
          <option value="all">All Examinations</option>
          {testNames.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </div>

      <div className="border border-neutral-200 bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-medium text-neutral-500">
              <th className="py-3 px-4">Student</th>
              <th className="py-3 px-4">Examination</th>
              <th className="py-3 px-4 text-right">Marks</th>
              <th className="py-3 px-4 text-right">Score</th>
              <th className="py-3 px-4 text-right">Accuracy</th>
              <th className="py-3 px-4 text-right">Time</th>
              <th className="py-3 px-4 text-right">Violations</th>
              <th className="py-3 px-4">Submission</th>
              <th className="py-3 px-4">Release</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {loading ? (
              <tr>
                <td colSpan={9} className="py-8 text-center text-neutral-400">
                  Loading results...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-neutral-500">
                  No evaluated results recorded yet.
                </td>
              </tr>
            ) : (
              filtered.map((r) => (
                <tr key={r.attemptId} className="hover:bg-neutral-50">
                  <td className="py-3 px-4">
                    <div className="font-medium text-neutral-950">{r.studentName}</div>
                    <div className="text-[11px] font-mono text-neutral-500">
                      {r.studentUsername}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-neutral-800">{r.testTitle}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {r.obtainedMarks} / {r.totalMarks}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                    {r.percentage}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{r.accuracy}%</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatDurationSeconds(r.timeTakenSeconds)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {r.violationCount}
                  </td>
                  <td className="py-3 px-4 text-[11px] font-mono text-neutral-600">
                    {r.submissionReason || 'MANUAL'}
                  </td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => void handleToggleRelease(r)}
                      className="inline-flex items-center gap-1.5 text-xs text-neutral-800 hover:text-neutral-950 cursor-pointer"
                    >
                      {r.released ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Released</span>
                        </>
                      ) : (
                        <>
                          <EyeOff className="w-3.5 h-3.5 text-neutral-400" />
                          <span className="text-neutral-500">Hidden</span>
                        </>
                      )}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
