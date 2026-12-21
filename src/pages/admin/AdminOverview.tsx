import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { formatTimestamp, timestampToMs } from '../../lib/utils';
import {
  autoEvaluatePendingAttempts,
  fetchAllAttempts,
  fetchAllResults,
  fetchAllTests,
  fetchAuditLogs,
  fetchPendingAttempts,
  fetchStudents,
} from '../../services/firestoreService';
import type { AuditLog, ExamAttempt, ExamResult, ExamTest, StudentAccount } from '../../types/exam';

export function AdminOverview() {
  const { firebaseUser } = useAuth();
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [tests, setTests] = useState<ExamTest[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [pendingAttempts, setPendingAttempts] = useState<ExamAttempt[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      if (firebaseUser) {
        await autoEvaluatePendingAttempts(
          firebaseUser.uid,
          firebaseUser.email || 'admin'
        );
      }

      const [s, t, a, pending, r, l] = await Promise.all([
        fetchStudents(300),
        fetchAllTests(100),
        fetchAllAttempts(200),
        fetchPendingAttempts(200),
        fetchAllResults(300),
        fetchAuditLogs(20),
      ]);
      setStudents(s);
      setTests(t);
      setAttempts(a);
      setPendingAttempts(pending);
      setResults(r);
      setLogs(l);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load dashboard overview.');
    } finally {
      setLoading(false);
    }
  }, [firebaseUser]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleEvaluatePending = async () => {
    if (!firebaseUser || pendingAttempts.length === 0) return;
    setEvaluating(true);
    setErrorMsg(null);
    try {
      const res = await autoEvaluatePendingAttempts(
        firebaseUser.uid,
        firebaseUser.email || 'admin'
      );
      if (res.failed.length > 0) {
        setErrorMsg(
          `${res.failed.length} submission(s) could not be recovered. Open Results to retry or remove orphaned entries.`
        );
      }
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to evaluate pending attempts.');
    } finally {
      setEvaluating(false);
    }
  };

  const metrics = useMemo(() => {
    const activeStudents = students.filter((s) => s.status === 'active').length;
    const publishedTests = tests.filter((t) =>
      ['published', 'active'].includes(t.status)
    ).length;
    const completedAttempts = attempts.filter((a) => a.status !== 'in_progress').length;
    const avgScore =
      results.length > 0
        ? (results.reduce((acc, r) => acc + r.percentage, 0) / results.length).toFixed(1)
        : '0.0';
    const highestScore =
      results.length > 0 ? Math.max(...results.map((r) => r.percentage)).toFixed(1) : '0.0';

    return {
      totalStudents: students.length,
      activeStudents,
      totalTests: tests.length,
      publishedTests,
      completedAttempts,
      avgScore,
      highestScore,
    };
  }, [students, tests, attempts, results]);

  const testPerfData = useMemo(() => {
    const grouped = new Map<string, { name: string; totalPct: number; count: number }>();
    for (const r of results) {
      const prev = grouped.get(r.testId) || {
        name: r.testTitle.slice(0, 18),
        totalPct: 0,
        count: 0,
      };
      prev.totalPct += r.percentage;
      prev.count += 1;
      grouped.set(r.testId, prev);
    }
    return Array.from(grouped.values())
      .slice(0, 6)
      .map((g) => ({
        name: g.name,
        avg: Number((g.totalPct / g.count).toFixed(1)),
        participants: g.count,
      }));
  }, [results]);

  const scoreDistData = useMemo(() => {
    const buckets = [
      { range: '0-20%', count: 0 },
      { range: '21-40%', count: 0 },
      { range: '41-60%', count: 0 },
      { range: '61-80%', count: 0 },
      { range: '81-100%', count: 0 },
    ];
    for (const r of results) {
      if (r.percentage <= 20) buckets[0].count += 1;
      else if (r.percentage <= 40) buckets[1].count += 1;
      else if (r.percentage <= 60) buckets[2].count += 1;
      else if (r.percentage <= 80) buckets[3].count += 1;
      else buckets[4].count += 1;
    }
    return buckets;
  }, [results]);

  const activityOverTime = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of attempts) {
      const ms = timestampToMs(a.startedAt) || a.startedAtMs || 0;
      if (!ms) continue;
      const isoDay = new Date(ms).toISOString().slice(0, 10);
      map.set(isoDay, (map.get(isoDay) || 0) + 1);
    }
    return Array.from(map.entries())
      .sort(([aDay], [bDay]) => aDay.localeCompare(bDay))
      .slice(-10)
      .map(([isoDay, attemptsCount]) => ({ date: isoDay.slice(5), attempts: attemptsCount }));
  }, [attempts]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-24 border border-neutral-200 bg-neutral-50 animate-pulse" />
          ))}
        </div>
        <div className="h-64 border border-neutral-200 bg-neutral-50 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-neutral-950">
            Examination Operations Overview
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Live metrics across student accounts, published assessments, and evaluated attempts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="px-3 py-2 text-xs font-medium border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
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
        <div className="border border-neutral-950 bg-neutral-50 p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-neutral-950">
              {pendingAttempts.length} unresolved submission{pendingAttempts.length > 1 ? 's' : ''}{' '}
              require attention
            </p>
            <p className="text-xs text-neutral-600">
              Automatic evaluation could not locate keys for these attempts. Retry or inspect them in Results.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/admin/results"
              className="px-3.5 py-2 text-xs font-medium border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-50"
            >
              Inspect in Results
            </Link>
            <button
              type="button"
              disabled={evaluating}
              onClick={() => void handleEvaluatePending()}
              className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
            >
              {evaluating ? 'Retrying...' : 'Retry Evaluation'}
            </button>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-px bg-neutral-200 border border-neutral-200">
        {[
          { label: 'Total Students', value: metrics.totalStudents },
          { label: 'Active Students', value: metrics.activeStudents },
          { label: 'Total Exams', value: metrics.totalTests },
          { label: 'Published Exams', value: metrics.publishedTests },
          { label: 'Completed Attempts', value: metrics.completedAttempts },
          { label: 'Average Score', value: `${metrics.avgScore}%` },
          { label: 'Highest Score', value: `${metrics.highestScore}%` },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white p-4">
            <p className="text-[11px] text-neutral-500 mb-1.5">{kpi.label}</p>
            <p className="text-2xl font-semibold tracking-tight text-neutral-950 tabular-nums font-mono">
              {kpi.value}
            </p>
          </div>
        ))}
      </div>

      {/* Monochrome Analytics Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-neutral-200 p-5 bg-white">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-neutral-950">Average Test Performance</h3>
            <p className="text-xs text-neutral-500">Mean percentage score by examination</p>
          </div>
          <div className="h-56">
            {testPerfData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-neutral-400">
                No evaluated results yet
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={testPerfData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#525252' }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#525252' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#fff',
                      border: '1px solid #d4d4d4',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="avg" name="Avg Score (%)" fill="#0a0a0a" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="border border-neutral-200 p-5 bg-white">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-neutral-950">Score Distribution</h3>
            <p className="text-xs text-neutral-500">Result count across percentage brackets</p>
          </div>
          <div className="h-56">
            {results.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-neutral-400">
                No evaluated results yet
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={scoreDistData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="range" tick={{ fontSize: 11, fill: '#525252' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#525252' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#fff',
                      border: '1px solid #d4d4d4',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Students" fill="#404040" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="border border-neutral-200 p-5 bg-white">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-neutral-950">Student Participation</h3>
            <p className="text-xs text-neutral-500">Completed submissions per examination</p>
          </div>
          <div className="h-56">
            {testPerfData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-neutral-400">
                No participation data yet
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={testPerfData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#525252' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#525252' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#fff',
                      border: '1px solid #d4d4d4',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="participants" name="Participants" fill="#737373" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="border border-neutral-200 p-5 bg-white">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-neutral-950">
              Examination Activity Over Time
            </h3>
            <p className="text-xs text-neutral-500">Daily examination attempt volume</p>
          </div>
          <div className="h-56">
            {activityOverTime.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-neutral-400">
                No examination activity recorded
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={activityOverTime}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#525252' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#525252' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#fff',
                      border: '1px solid #d4d4d4',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="attempts"
                    name="Attempts"
                    stroke="#0a0a0a"
                    fill="#e5e5e5"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Bottom 3-column operational lists */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="border border-neutral-200 bg-white">
          <div className="px-4 py-3 border-b border-neutral-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-950">Recent Submissions</h3>
            <Link to="/admin/results" className="text-xs text-neutral-600 hover:text-neutral-950">
              View all
            </Link>
          </div>
          <div className="divide-y divide-neutral-100">
            {attempts.slice(0, 5).length === 0 ? (
              <p className="p-4 text-xs text-neutral-400">No submissions recorded yet.</p>
            ) : (
              attempts.slice(0, 5).map((a) => (
                <div key={a.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-neutral-950 truncate">{a.studentName}</p>
                    <p className="text-[11px] text-neutral-500 truncate">{a.testTitle}</p>
                  </div>
                  <span className="text-[11px] font-mono text-neutral-700 shrink-0">
                    {a.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="border border-neutral-200 bg-white">
          <div className="px-4 py-3 border-b border-neutral-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-950">Recently Added Students</h3>
            <Link to="/admin/students" className="text-xs text-neutral-600 hover:text-neutral-950">
              Manage
            </Link>
          </div>
          <div className="divide-y divide-neutral-100">
            {students.slice(0, 5).length === 0 ? (
              <p className="p-4 text-xs text-neutral-400">No student accounts created yet.</p>
            ) : (
              students.slice(0, 5).map((s) => (
                <div key={s.uid} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-neutral-950 truncate">{s.displayName}</p>
                    <p className="text-[11px] font-mono text-neutral-500 truncate">
                      {s.username} · {s.group || 'General'}
                    </p>
                  </div>
                  <span className="text-[11px] text-neutral-600 shrink-0">{s.status}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="border border-neutral-200 bg-white">
          <div className="px-4 py-3 border-b border-neutral-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-950">Recent Activity</h3>
            <Link
              to="/admin/audit-logs"
              className="text-xs text-neutral-600 hover:text-neutral-950"
            >
              Audit log
            </Link>
          </div>
          <div className="divide-y divide-neutral-100">
            {logs.slice(0, 5).length === 0 ? (
              <p className="p-4 text-xs text-neutral-400">No audit events recorded yet.</p>
            ) : (
              logs.slice(0, 5).map((log) => (
                <div key={log.id} className="px-4 py-3 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono font-medium text-neutral-900">
                      {log.action}
                    </span>
                    <span className="text-[10px] text-neutral-400">
                      {formatTimestamp(log.createdAt)}
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-600 truncate">{log.details}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
