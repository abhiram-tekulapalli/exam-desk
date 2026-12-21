import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Edit3, Plus, Search, Trash2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { deleteTest, fetchAllTests, updateTestStatus } from '../../services/firestoreService';
import type { ExamTest, TestStatus } from '../../types/exam';

export function AdminManageTests() {
  const { firebaseUser } = useAuth();
  const [tests, setTests] = useState<ExamTest[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [deletingTest, setDeletingTest] = useState<ExamTest | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadTests = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchAllTests(100);
      setTests(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load examinations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTests();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tests.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (!q) return true;
      return t.title.toLowerCase().includes(q) || t.category.toLowerCase().includes(q);
    });
  }, [tests, search, statusFilter]);

  const handleStatusChange = async (test: ExamTest, next: TestStatus) => {
    if (!firebaseUser) return;
    setErrorMsg(null);
    try {
      await updateTestStatus(test, next, firebaseUser.uid, firebaseUser.email || 'admin');
      await loadTests();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update examination status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!firebaseUser || !deletingTest) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteTest(deletingTest, firebaseUser.uid, firebaseUser.email || 'admin');
      setDeletingTest(null);
      await loadTests();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete examination.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-neutral-950">
            Manage Examinations
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Control examination lifecycle, publishing state, and question sets.
          </p>
        </div>
        <Link
          to="/admin/create-test"
          className="px-3.5 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Create Examination</span>
        </Link>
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

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search examinations by title or category..."
            className="w-full h-9 pl-9 pr-3 text-xs border border-neutral-300 bg-white"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 px-3 text-xs border border-neutral-300 bg-white"
        >
          <option value="all">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="scheduled">Scheduled</option>
          <option value="published">Published</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      <div className="border border-neutral-200 bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-medium text-neutral-500">
              <th className="py-3 px-4">Examination</th>
              <th className="py-3 px-4">Category</th>
              <th className="py-3 px-4 text-right">Questions</th>
              <th className="py-3 px-4 text-right">Marks</th>
              <th className="py-3 px-4 text-right">Duration</th>
              <th className="py-3 px-4">Assignment</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {loading ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-neutral-400">
                  Loading examinations...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-neutral-500">
                  No examinations created yet. Create a test to assign questions to students.
                </td>
              </tr>
            ) : (
              filtered.map((t) => (
                <tr key={t.id} className="hover:bg-neutral-50">
                  <td className="py-3 px-4">
                    <p className="font-medium text-neutral-950">{t.title}</p>
                    <p className="text-[11px] text-neutral-500">
                      {t.securitySettings.fullscreenRequired ? 'Fullscreen · ' : ''}
                      {t.securitySettings.tabSwitchMonitoring
                        ? `Max ${t.securitySettings.maxViolations} violations`
                        : 'Unmonitored'}
                    </p>
                  </td>
                  <td className="py-3 px-4 text-neutral-700">{t.category}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {t.questionCount}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{t.maxMarks}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {t.durationMinutes}m
                  </td>
                  <td className="py-3 px-4 text-neutral-600">
                    {t.assignmentMode === 'all'
                      ? 'All Students'
                      : t.assignmentMode === 'group'
                      ? `Group: ${t.assignedGroup}`
                      : `${t.assignedStudentProfileIds.length} Selected`}
                  </td>
                  <td className="py-3 px-4">
                    <select
                      value={t.status}
                      onChange={(e) => void handleStatusChange(t, e.target.value as TestStatus)}
                      className="h-8 px-2 text-xs border border-neutral-300 bg-white capitalize"
                    >
                      <option value="draft">Draft</option>
                      <option value="scheduled">Scheduled</option>
                      <option value="published">Published</option>
                      <option value="active">Active</option>
                      <option value="completed">Completed</option>
                      <option value="archived">Archived</option>
                    </select>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1">
                      <Link
                        to={`/admin/edit-test/${t.id}`}
                        title="Edit examination"
                        className="p-1.5 text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </Link>
                      <button
                        type="button"
                        title="Delete examination"
                        onClick={() => setDeletingTest(t)}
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

      {deletingTest && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-950 w-full max-w-sm p-6">
            <h3 className="text-base font-semibold text-neutral-950 mb-2">
              Delete Examination?
            </h3>
            <p className="text-xs text-neutral-600 mb-5 leading-relaxed">
              This will evaluate any submitted pending attempts and permanently remove{' '}
              <span className="font-medium text-neutral-950">{deletingTest.title}</span> and its
              attached configuration.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeletingTest(null)}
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
