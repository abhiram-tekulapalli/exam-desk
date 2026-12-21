import React, { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { formatDurationSeconds } from '../../lib/utils';
import {
  fetchLeaderboardForTest,
  fetchPlatformSettings,
  fetchPublishedTestsForStudent,
} from '../../services/firestoreService';
import type { ExamResult, ExamTest } from '../../types/exam';

export function StudentLeaderboardPage() {
  const { studentProfile } = useAuth();
  const [tests, setTests] = useState<ExamTest[]>([]);
  const [selectedTestId, setSelectedTestId] = useState('');
  const [entries, setEntries] = useState<ExamResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [leaderboardAllowed, setLeaderboardAllowed] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!studentProfile) return;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [settings, t] = await Promise.all([
          fetchPlatformSettings(),
          fetchPublishedTestsForStudent(studentProfile),
        ]);
        if (settings.allowStudentLeaderboard === false) {
          setLeaderboardAllowed(false);
          return;
        }
        setLeaderboardAllowed(true);
        const visible = t.filter((item) => item.resultSettings.showLeaderboard);
        setTests(visible);
        if (visible.length > 0) {
          setSelectedTestId(visible[0].id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load leaderboards.');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [studentProfile]);

  useEffect(() => {
    if (!leaderboardAllowed || !selectedTestId) {
      setEntries([]);
      return;
    }
    const loadBoard = async () => {
      const selectedTest = tests.find((t) => t.id === selectedTestId);
      if (
        selectedTest?.resultSettings.leaderboardAfterAllSubmitted &&
        selectedTest.status !== 'completed'
      ) {
        setEntries([]);
        return;
      }
      try {
        const list = await fetchLeaderboardForTest(selectedTestId);
        setEntries(list);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load leaderboard entries.');
      }
    };
    void loadBoard();
  }, [leaderboardAllowed, selectedTestId, tests]);

  const activeTest = tests.find((t) => t.id === selectedTestId);
  const lockedUntilComplete =
    activeTest?.resultSettings.leaderboardAfterAllSubmitted &&
    activeTest.status !== 'completed';

  if (!loading && !leaderboardAllowed) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-950">Leaderboard</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Compare performance across examinations with released leaderboards.
          </p>
        </div>
        <div className="border border-neutral-200 p-8 text-center text-xs text-neutral-600 bg-white">
          Student leaderboard is currently disabled by the administrator.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-950">Leaderboard</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Compare performance across examinations with released leaderboards.
          </p>
        </div>

        <select
          value={selectedTestId}
          onChange={(e) => setSelectedTestId(e.target.value)}
          className="h-9 px-3 text-xs border border-neutral-300 bg-white"
        >
          {tests.length === 0 && <option value="">No leaderboards available</option>}
          {tests.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="border border-neutral-950 bg-neutral-50 px-4 py-3 text-xs text-neutral-950">
          {error}
        </div>
      )}

      {lockedUntilComplete ? (
        <div className="border border-neutral-200 p-8 text-center text-xs text-neutral-600 bg-white">
          This leaderboard will unlock once all participants have submitted and the examination is
          marked completed.
        </div>
      ) : (
        <div className="border border-neutral-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-medium text-neutral-500">
                <th className="py-3 px-4 w-16">Rank</th>
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Group</th>
                <th className="py-3 px-4 text-right">Marks</th>
                <th className="py-3 px-4 text-right">Percentage</th>
                <th className="py-3 px-4 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-neutral-400">
                    Loading leaderboard...
                  </td>
                </tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-neutral-500">
                    No released leaderboard entries yet for this examination.
                  </td>
                </tr>
              ) : (
                entries.map((r, idx) => {
                  const isMe = r.studentProfileId === studentProfile?.profileId;
                  return (
                    <tr
                      key={r.attemptId}
                      className={isMe ? 'bg-neutral-100 font-medium' : 'hover:bg-neutral-50'}
                    >
                      <td className="py-3 px-4 font-mono tabular-nums">#{idx + 1}</td>
                      <td className="py-3 px-4 text-neutral-950">
                        {r.studentName} {isMe ? '(You)' : ''}
                      </td>
                      <td className="py-3 px-4 text-neutral-600">{r.studentGroup}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {r.obtainedMarks} / {r.totalMarks}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {r.percentage}%
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatDurationSeconds(r.timeTakenSeconds)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
