import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { csvCell, downloadFile, formatDurationSeconds } from '../../lib/utils';
import { fetchAllResults, fetchAllTests } from '../../services/firestoreService';
import type { ExamResult, ExamTest } from '../../types/exam';

export function AdminLeaderboard() {
  const [tests, setTests] = useState<ExamTest[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [selectedTestId, setSelectedTestId] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const [t, r] = await Promise.all([fetchAllTests(100), fetchAllResults(300)]);
        setTests(t);
        setResults(r);
        const resultTestIds = new Set(r.map((res) => res.testId));
        const firstWithResults = t.find((test) => resultTestIds.has(test.id));
        if (firstWithResults) {
          setSelectedTestId(firstWithResults.id);
        } else {
          setSelectedTestId('');
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load leaderboard.');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const ranked = useMemo(() => {
    return results
      .filter((r) => !selectedTestId || r.testId === selectedTestId)
      .sort((a, b) => b.obtainedMarks - a.obtainedMarks || a.timeTakenSeconds - b.timeTakenSeconds);
  }, [results, selectedTestId]);

  const handleExport = () => {
    const header = 'rank,student_name,username,group,obtained_marks,total_marks,percentage,accuracy,time_seconds';
    const rows = ranked.map((r, i) =>
      [
        i + 1,
        csvCell(r.studentName),
        csvCell(r.studentUsername),
        csvCell(r.studentGroup),
        r.obtainedMarks,
        r.totalMarks,
        r.percentage,
        r.accuracy,
        r.timeTakenSeconds,
      ].join(',')
    );
    downloadFile('examdesk_leaderboard.csv', [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-neutral-950">Leaderboard</h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Ranked performance ordered by obtained marks and completion speed.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedTestId}
            onChange={(e) => setSelectedTestId(e.target.value)}
            className="h-9 px-3 text-xs border border-neutral-300 bg-white"
          >
            <option value="">All Examinations</option>
            {tests.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleExport}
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

      <div className="border border-neutral-200 bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-medium text-neutral-500">
              <th className="py-3 px-4 w-16">Rank</th>
              <th className="py-3 px-4">Student</th>
              <th className="py-3 px-4">Group</th>
              <th className="py-3 px-4">Examination</th>
              <th className="py-3 px-4 text-right">Marks</th>
              <th className="py-3 px-4 text-right">Percentage</th>
              <th className="py-3 px-4 text-right">Accuracy</th>
              <th className="py-3 px-4 text-right">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-neutral-400">
                  Loading leaderboard...
                </td>
              </tr>
            ) : ranked.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-neutral-500">
                  No ranked results available for the selected examination.
                </td>
              </tr>
            ) : (
              ranked.map((r, idx) => (
                <tr key={r.attemptId} className="hover:bg-neutral-50">
                  <td className="py-3 px-4 font-mono font-semibold tabular-nums">
                    #{idx + 1}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-neutral-950">{r.studentName}</div>
                    <div className="text-[11px] font-mono text-neutral-500">
                      {r.studentUsername}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-neutral-600">{r.studentGroup}</td>
                  <td className="py-3 px-4 text-neutral-800">{r.testTitle}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                    {r.obtainedMarks} / {r.totalMarks}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {r.percentage}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{r.accuracy}%</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatDurationSeconds(r.timeTakenSeconds)}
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
