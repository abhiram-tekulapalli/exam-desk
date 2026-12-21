import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchAllAttempts,
  fetchAllResults,
  fetchQuestionsWithKeys,
} from '../../services/firestoreService';
import type { ExamAttempt, ExamResult, QuestionWithKey } from '../../types/exam';

export function AdminAnalytics() {
  const [results, setResults] = useState<ExamResult[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [questions, setQuestions] = useState<QuestionWithKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const [r, a, q] = await Promise.all([
          fetchAllResults(300),
          fetchAllAttempts(200),
          fetchQuestionsWithKeys(500),
        ]);
        setResults(r);
        setAttempts(a);
        setQuestions(q);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load analytics.');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const passRate = useMemo(() => {
    if (results.length === 0) return '0.0';
    const passed = results.filter((r) => r.passed).length;
    return ((passed / results.length) * 100).toFixed(1);
  }, [results]);

  const avgAccuracy = useMemo(() => {
    if (results.length === 0) return '0.0';
    return (results.reduce((a, b) => a + b.accuracy, 0) / results.length).toFixed(1);
  }, [results]);

  const violationAutoSubmitCount = useMemo(() => {
    return attempts.filter(
      (a) => a.submissionReason === 'EXCESSIVE_FULLSCREEN_OR_TAB_VIOLATIONS'
    ).length;
  }, [attempts]);

  const topicBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    questions.forEach((q) => {
      const t = q.topic || 'General';
      map.set(t, (map.get(t) || 0) + 1);
    });
    return Array.from(map.entries())
      .map(([topic, count]) => ({ topic: topic.slice(0, 16), count }))
      .slice(0, 8);
  }, [questions]);

  const examTrendData = useMemo(() => {
    const map = new Map<string, { title: string; sumScore: number; sumAcc: number; count: number }>();
    results.forEach((r) => {
      const prev = map.get(r.testId) || {
        title: r.testTitle.slice(0, 16),
        sumScore: 0,
        sumAcc: 0,
        count: 0,
      };
      prev.sumScore += r.percentage;
      prev.sumAcc += r.accuracy;
      prev.count += 1;
      map.set(r.testId, prev);
    });
    return Array.from(map.values()).map((v) => ({
      name: v.title,
      score: Number((v.sumScore / v.count).toFixed(1)),
      accuracy: Number((v.sumAcc / v.count).toFixed(1)),
    }));
  }, [results]);

  if (loading) {
    return <div className="py-12 text-center text-xs text-neutral-500">Loading analytics...</div>;
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-neutral-950">
          Performance Analytics
        </h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Aggregate pass rates, accuracy trends, integrity flags, and question bank coverage.
        </p>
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

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-neutral-200 border border-neutral-200">
        <div className="bg-white p-5">
          <p className="text-xs text-neutral-500 mb-1">Overall Pass Rate</p>
          <p className="text-2xl font-mono font-semibold tabular-nums">{passRate}%</p>
        </div>
        <div className="bg-white p-5">
          <p className="text-xs text-neutral-500 mb-1">Mean Answer Accuracy</p>
          <p className="text-2xl font-mono font-semibold tabular-nums">{avgAccuracy}%</p>
        </div>
        <div className="bg-white p-5">
          <p className="text-xs text-neutral-500 mb-1">Total Evaluated Results</p>
          <p className="text-2xl font-mono font-semibold tabular-nums">{results.length}</p>
        </div>
        <div className="bg-white p-5">
          <p className="text-xs text-neutral-500 mb-1">Violation Auto-Submits</p>
          <p className="text-2xl font-mono font-semibold tabular-nums">
            {violationAutoSubmitCount}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-neutral-200 p-5 bg-white">
          <h3 className="text-sm font-semibold text-neutral-950 mb-1">
            Score vs. Accuracy by Examination
          </h3>
          <p className="text-xs text-neutral-500 mb-4">Mean percentage score and accuracy</p>
          <div className="h-64">
            {examTrendData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-neutral-400">
                No evaluated examinations yet
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={examTrendData}>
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
                  <Line type="monotone" dataKey="score" name="Score (%)" stroke="#0a0a0a" strokeWidth={2} />
                  <Line type="monotone" dataKey="accuracy" name="Accuracy (%)" stroke="#737373" strokeDasharray="4 4" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="border border-neutral-200 p-5 bg-white">
          <h3 className="text-sm font-semibold text-neutral-950 mb-1">Question Bank by Topic</h3>
          <p className="text-xs text-neutral-500 mb-4">Distribution across subject topics</p>
          <div className="h-64">
            {topicBreakdown.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-neutral-400">
                No questions in Question Bank yet
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topicBreakdown}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="topic" tick={{ fontSize: 11, fill: '#525252' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#525252' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#fff',
                      border: '1px solid #d4d4d4',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Questions" fill="#171717" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
