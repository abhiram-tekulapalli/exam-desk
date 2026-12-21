import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Edit3,
  History,
  KeyRound,
  Plus,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../../contexts/AuthContext';
import {
  csvCell,
  downloadFile,
  formatTimestamp,
  generateTempPassword,
  generateUsername,
  normalizeUsername,
} from '../../lib/utils';
import {
  createStudentAccount,
  deleteStudentAccount,
  fetchAllResults,
  fetchStudents,
  resetStudentCredentials,
  toggleStudentStatus,
  updateStudentDetails,
} from '../../services/firestoreService';
import type { ExamResult, StudentAccount } from '../../types/exam';

export function AdminStudents() {
  const { firebaseUser } = useAuth();
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [contactEmail, setContactEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [group, setGroup] = useState('General');
  const [tempPassword, setTempPassword] = useState(() => generateTempPassword());
  const [saving, setSaving] = useState(false);

  // One-time credential reveal modal
  const [credentialReveal, setCredentialReveal] = useState<{
    title: string;
    items: { displayName: string; username: string; tempPassword: string }[];
  } | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  // Edit modal
  const [editingStudent, setEditingStudent] = useState<StudentAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editGroup, setEditGroup] = useState('');

  // History modal
  const [historyStudent, setHistoryStudent] = useState<StudentAccount | null>(null);

  // Delete confirmation modal
  const [deletingStudent, setDeletingStudent] = useState<StudentAccount | null>(null);

  // Bulk CSV modal
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkRows, setBulkRows] = useState<
    { displayName: string; username: string; contactEmail: string; group: string }[]
  >([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [resettingUid, setResettingUid] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [s, r] = await Promise.all([fetchStudents(300), fetchAllResults(300)]);
      setStudents(s);
      setResults(r);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load student directory.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const groups = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      if (s.group) set.add(s.group);
    });
    return Array.from(set).sort();
  }, [students]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (groupFilter !== 'all' && (s.group || 'General') !== groupFilter) return false;
      if (!q) return true;
      return (
        s.displayName.toLowerCase().includes(q) ||
        s.username.toLowerCase().includes(q) ||
        (s.contactEmail || '').toLowerCase().includes(q) ||
        (s.group || '').toLowerCase().includes(q)
      );
    });
  }, [students, search, statusFilter, groupFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setErrorMsg(null);
    setSaving(true);
    try {
      const created = await createStudentAccount({
        displayName,
        username,
        contactEmail,
        phone,
        group,
        tempPassword,
        adminUid: firebaseUser.uid,
        adminLabel: firebaseUser.email || 'admin',
      });
      setShowAddModal(false);
      setCredentialReveal({
        title: 'Student Account Provisioned — Copy Credentials Now',
        items: [
          {
            displayName,
            username: created.username,
            tempPassword: created.tempPassword,
          },
        ],
      });
      setDisplayName('');
      setUsername('');
      setUsernameTouched(false);
      setContactEmail('');
      setPhone('');
      setGroup('General');
      setTempPassword(generateTempPassword());
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('auth/operation-not-allowed')) {
        setErrorMsg(
          'Email/Password sign-in must be enabled in Firebase Console (Authentication → Sign-in method → Email/Password) before provisioning student credentials.'
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (student: StudentAccount) => {
    if (!firebaseUser || resettingUid) return;
    setErrorMsg(null);
    setResettingUid(student.uid);
    const newPass = generateTempPassword();
    try {
      const res = await resetStudentCredentials({
        student,
        newTempPassword: newPass,
        adminUid: firebaseUser.uid,
        adminLabel: firebaseUser.email || 'admin',
      });
      setCredentialReveal({
        title: 'Credentials Reset — Share New Temporary Password',
        items: [
          {
            displayName: student.displayName,
            username: res.username,
            tempPassword: res.tempPassword,
          },
        ],
      });
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reset credentials.');
    } finally {
      setResettingUid(null);
    }
  };

  const handleToggleStatus = async (student: StudentAccount) => {
    if (!firebaseUser) return;
    setErrorMsg(null);
    try {
      const next = student.status === 'active' ? 'inactive' : 'active';
      await toggleStudentStatus(student, next, firebaseUser.uid, firebaseUser.email || 'admin');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update student status.');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !editingStudent) return;
    if (!editName.trim()) {
      setErrorMsg('Display name cannot be blank.');
      return;
    }
    setErrorMsg(null);
    try {
      await updateStudentDetails(
        editingStudent.uid,
        {
          displayName: editName,
          contactEmail: editEmail,
          phone: editPhone,
          group: editGroup,
        },
        firebaseUser.uid,
        firebaseUser.email || 'admin'
      );
      setEditingStudent(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save student changes.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!firebaseUser || !deletingStudent) return;
    setErrorMsg(null);
    try {
      await deleteStudentAccount(
        deletingStudent,
        firebaseUser.uid,
        firebaseUser.email || 'admin'
      );
      setDeletingStudent(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete student account.');
    }
  };

  const handleExportStudents = () => {
    const header = [
      'username',
      'display_name',
      'group',
      'contact_email',
      'phone',
      'status',
      'total_attempts',
      'average_score',
      'best_score',
    ].join(',');
    const lines = filtered.map((s) =>
      [
        csvCell(s.username),
        csvCell(s.displayName),
        csvCell(s.group || 'General'),
        csvCell(s.contactEmail || ''),
        csvCell(s.phone || ''),
        csvCell(s.status),
        csvCell(s.totalAttempts),
        csvCell(s.averageScore),
        csvCell(s.bestScore),
      ].join(',')
    );
    downloadFile('examdesk_students.csv', [header, ...lines].join('\n'), 'text/csv;charset=utf-8');
  };

  const handleBulkCsvFile = async (file: File) => {
    setErrorMsg(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        setErrorMsg('The uploaded file contains no readable sheets.');
        setBulkRows([]);
        return;
      }
      const sheet = wb.Sheets[firstSheet];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
      const seenUsernames = new Set(students.map((s) => normalizeUsername(s.username)));
      const parsed = rows
        .map((r, idx) => {
          const name = String(r.display_name || r.name || r.student_name || '').trim();
          if (!name) return null;
          let uname = normalizeUsername(String(r.username || '')) || generateUsername(name);
          if (seenUsernames.has(uname)) {
            uname = `${uname.slice(0, 56)}.${idx + 1}`;
          }
          seenUsernames.add(uname);
          return {
            displayName: name,
            username: uname,
            contactEmail: String(r.email || r.contact_email || '').trim(),
            group: String(r.group || 'General').trim() || 'General',
          };
        })
        .filter((r): r is NonNullable<typeof r> => Boolean(r));
      if (parsed.length === 0) {
        setErrorMsg('No valid student rows found. Ensure a "display_name" column is present.');
      }
      setBulkRows(parsed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse spreadsheet file.');
      setBulkRows([]);
    }
  };

  const handleRunBulkImport = async () => {
    if (!firebaseUser || bulkRows.length === 0) return;
    setBulkBusy(true);
    setErrorMsg(null);
    const createdList: { displayName: string; username: string; tempPassword: string }[] = [];
    const failedRows: typeof bulkRows = [];
    let firstError: string | null = null;
    try {
      for (let i = 0; i < bulkRows.length; i++) {
        const r = bulkRows[i];
        try {
          const pw = generateTempPassword();
          const res = await createStudentAccount({
            displayName: r.displayName,
            username: r.username,
            contactEmail: r.contactEmail,
            group: r.group,
            tempPassword: pw,
            adminUid: firebaseUser.uid,
            adminLabel: firebaseUser.email || 'admin',
          });
          createdList.push({
            displayName: r.displayName,
            username: res.username,
            tempPassword: res.tempPassword,
          });
        } catch (rowErr) {
          failedRows.push(r);
          if (!firstError) {
            firstError = rowErr instanceof Error ? rowErr.message : 'Failed to create account.';
          }
        }
      }

      if (createdList.length > 0) {
        setCredentialReveal({
          title: `Provisioned ${createdList.length} Student Account${createdList.length === 1 ? '' : 's'}`,
          items: createdList,
        });
      }

      if (failedRows.length > 0) {
        setBulkRows(failedRows);
        setErrorMsg(
          `${createdList.length} created, ${failedRows.length} remaining. First error: ${firstError}`
        );
      } else {
        setShowBulkModal(false);
        setBulkRows([]);
      }
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Bulk student creation failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const studentHistory = useMemo(() => {
    if (!historyStudent) return [];
    return results.filter(
      (r) =>
        r.studentProfileId === historyStudent.profileId || r.studentUid === historyStudent.uid
    );
  }, [historyStudent, results]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-neutral-950">
            Student Accounts
          </h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Create, manage, and audit private student credentials. Passwords are never retrievable
            after issuance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportStudents}
            className="px-3 py-2 text-xs font-medium border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setShowBulkModal(true)}
            className="px-3 py-2 text-xs font-medium border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Bulk CSV</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDisplayName('');
              setUsername('');
              setUsernameTouched(false);
              setContactEmail('');
              setPhone('');
              setGroup('General');
              setErrorMsg(null);
              setTempPassword(generateTempPassword());
              setShowAddModal(true);
            }}
            className="px-3.5 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Student</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="border border-neutral-950 bg-neutral-50 px-4 py-3 text-xs text-neutral-950 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-neutral-500 hover:text-neutral-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, username, email, or group..."
            className="w-full h-9 pl-9 pr-3 text-xs border border-neutral-300 bg-white focus:outline-none focus:border-neutral-950"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
          className="h-9 px-3 text-xs border border-neutral-300 bg-white focus:outline-none focus:border-neutral-950"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
        <select
          value={groupFilter}
          onChange={(e) => setGroupFilter(e.target.value)}
          className="h-9 px-3 text-xs border border-neutral-300 bg-white focus:outline-none focus:border-neutral-950"
        >
          <option value="all">All Groups</option>
          {groups.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="border border-neutral-200 bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-neutral-200 bg-neutral-50 text-[11px] font-medium text-neutral-500">
              <th className="py-3 px-4">Student</th>
              <th className="py-3 px-4">Username</th>
              <th className="py-3 px-4">Group</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Attempts</th>
              <th className="py-3 px-4 text-right">Avg Score</th>
              <th className="py-3 px-4 text-right">Best Score</th>
              <th className="py-3 px-4">Last Login</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100 text-xs">
            {loading ? (
              <tr>
                <td colSpan={9} className="py-8 text-center text-neutral-400">
                  Loading student directory...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-neutral-500">
                  No student accounts match your filter. Add a student to issue credentials.
                </td>
              </tr>
            ) : (
              filtered.map((s) => (
                <tr key={s.uid} className="hover:bg-neutral-50 transition-colors">
                  <td className="py-3 px-4">
                    <div className="font-medium text-neutral-950">{s.displayName}</div>
                    {s.contactEmail && (
                      <div className="text-[11px] text-neutral-500">{s.contactEmail}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-neutral-800">{s.username}</td>
                  <td className="py-3 px-4 text-neutral-600">{s.group || 'General'}</td>
                  <td className="py-3 px-4">
                    <span
                      className={`text-xs font-medium ${
                        s.status === 'active' ? 'text-neutral-950' : 'text-neutral-400'
                      }`}
                    >
                      {s.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                    {s.mustChangePassword && (
                      <span className="block text-[10px] text-neutral-500">Temp password</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {s.totalAttempts}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {s.averageScore}%
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{s.bestScore}%</td>
                  <td className="py-3 px-4 text-[11px] text-neutral-500">
                    {formatTimestamp(s.lastLoginAt)}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        title="Examination history"
                        onClick={() => setHistoryStudent(s)}
                        className="p-1.5 text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 cursor-pointer"
                      >
                        <History className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Edit details"
                        onClick={() => {
                          setEditingStudent(s);
                          setEditName(s.displayName);
                          setEditEmail(s.contactEmail || '');
                          setEditPhone(s.phone || '');
                          setEditGroup(s.group || 'General');
                        }}
                        className="p-1.5 text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={resettingUid === s.uid}
                        title="Reset temporary password"
                        onClick={() => void handleResetPassword(s)}
                        className="p-1.5 text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 disabled:opacity-40 cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title={s.status === 'active' ? 'Deactivate account' : 'Activate account'}
                        onClick={() => void handleToggleStatus(s)}
                        className="p-1.5 text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 cursor-pointer"
                      >
                        {s.status === 'active' ? (
                          <UserX className="w-3.5 h-3.5" />
                        ) : (
                          <UserCheck className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Permanently delete"
                        onClick={() => setDeletingStudent(s)}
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

      {/* Add Student Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-neutral-950">Create Student Account</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="text-neutral-500 hover:text-neutral-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3.5">
              {errorMsg && (
                <div className="border border-neutral-950 bg-neutral-50 px-3 py-2.5 text-xs text-neutral-950">
                  {errorMsg}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDisplayName(val);
                    if (!usernameTouched) {
                      setUsername(val.trim() ? generateUsername(val) : '');
                    }
                  }}
                  placeholder="Arjun Verma"
                  className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-neutral-700">Username</label>
                  <button
                    type="button"
                    onClick={() => {
                      setUsernameTouched(false);
                      setUsername(generateUsername(displayName));
                    }}
                    className="text-[11px] text-neutral-600 hover:text-neutral-950 underline cursor-pointer"
                  >
                    Generate
                  </button>
                </div>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => {
                    setUsernameTouched(true);
                    setUsername(e.target.value);
                  }}
                  placeholder="arjun.verma"
                  className="w-full h-9 px-3 text-xs font-mono border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Group / Batch
                  </label>
                  <input
                    type="text"
                    value={group}
                    onChange={(e) => setGroup(e.target.value)}
                    placeholder="Cohort A"
                    className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Phone (optional)
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Contact Email (optional)
                </label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-neutral-700">
                    Temporary Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setTempPassword(generateTempPassword())}
                    className="text-[11px] text-neutral-600 hover:text-neutral-950 underline cursor-pointer"
                  >
                    Regenerate
                  </button>
                </div>
                <input
                  type="text"
                  required
                  minLength={6}
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  className="w-full h-9 px-3 text-xs font-mono border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs border border-neutral-300 text-neutral-700 hover:bg-neutral-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Provisioning...' : 'Create Student'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-time Credential Reveal Modal */}
      {credentialReveal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-950 w-full max-w-lg p-6">
            <h3 className="text-base font-semibold text-neutral-950 mb-1">
              {credentialReveal.title}
            </h3>
            <p className="text-xs text-neutral-600 mb-4">
              For security, passwords are hashed by Firebase Authentication and cannot be viewed
              again after closing this dialog.
            </p>
            <div className="border border-neutral-200 divide-y divide-neutral-200 max-h-72 overflow-y-auto mb-4">
              {credentialReveal.items.map((item, idx) => (
                <div key={idx} className="p-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-medium text-neutral-950">{item.displayName}</p>
                    <p className="font-mono text-neutral-700 mt-0.5">
                      Username: <span className="font-semibold">{item.username}</span> · Password:{' '}
                      <span className="font-semibold">{item.tempPassword}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        .writeText(
                          `ExamDesk Login\nUsername: ${item.username}\nTemporary Password: ${item.tempPassword}`
                        )
                        .then(() => {
                          setCopiedIdx(idx);
                          setTimeout(() => setCopiedIdx(null), 1500);
                        })
                        .catch(() => {});
                    }}
                    className="px-2.5 py-1.5 border border-neutral-300 text-xs flex items-center gap-1 hover:bg-neutral-50 cursor-pointer shrink-0"
                  >
                    {copiedIdx === idx ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              {credentialReveal.items.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const csv = [
                      'display_name,username,temporary_password',
                      ...credentialReveal.items.map(
                        (i) =>
                          `${csvCell(i.displayName)},${csvCell(i.username)},${csvCell(i.tempPassword)}`
                      ),
                    ].join('\n');
                    downloadFile(
                      'examdesk_new_student_credentials.csv',
                      csv,
                      'text/csv;charset=utf-8'
                    );
                  }}
                  className="px-3 py-2 text-xs border border-neutral-300 hover:bg-neutral-50 cursor-pointer"
                >
                  Download Credentials CSV
                </button>
              )}
              <button
                type="button"
                onClick={() => setCredentialReveal(null)}
                className="ml-auto px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Student Modal */}
      {editingStudent && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-neutral-950">Edit Student Profile</h3>
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="text-neutral-500 hover:text-neutral-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Group / Cohort
                </label>
                <input
                  type="text"
                  value={editGroup}
                  onChange={(e) => setEditGroup(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Contact Email
                </label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Phone</label>
                <input
                  type="text"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-neutral-300 focus:outline-none focus:border-neutral-950"
                />
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingStudent(null)}
                  className="px-4 py-2 text-xs border border-neutral-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Student History Modal */}
      {historyStudent && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 w-full max-w-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-semibold text-neutral-950">
                  {historyStudent.displayName} — Examination History
                </h3>
                <p className="text-xs font-mono text-neutral-500">{historyStudent.username}</p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryStudent(null)}
                className="text-neutral-500 hover:text-neutral-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="border border-neutral-200 max-h-80 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-neutral-500">
                    <th className="py-2.5 px-3">Examination</th>
                    <th className="py-2.5 px-3 text-right">Marks</th>
                    <th className="py-2.5 px-3 text-right">Score</th>
                    <th className="py-2.5 px-3 text-right">Accuracy</th>
                    <th className="py-2.5 px-3">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {studentHistory.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-neutral-400">
                        No evaluated examinations recorded for this student.
                      </td>
                    </tr>
                  ) : (
                    studentHistory.map((r) => (
                      <tr key={r.attemptId}>
                        <td className="py-2.5 px-3 font-medium text-neutral-900">{r.testTitle}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {r.obtainedMarks} / {r.totalMarks}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {r.percentage}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {r.accuracy}%
                        </td>
                        <td className="py-2.5 px-3">{r.passed ? 'Passed' : 'Not Passed'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingStudent && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-950 w-full max-w-sm p-6">
            <h3 className="text-base font-semibold text-neutral-950 mb-2">
              Delete Student Account?
            </h3>
            <p className="text-xs text-neutral-600 mb-5 leading-relaxed">
              This will permanently remove{' '}
              <span className="font-medium text-neutral-950">{deletingStudent.displayName}</span> (
              <span className="font-mono">{deletingStudent.username}</span>) and revoke portal
              access immediately.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingStudent(null)}
                className="px-4 py-2 text-xs border border-neutral-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 cursor-pointer"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk CSV Modal */}
      {showBulkModal && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white border border-neutral-200 w-full max-w-xl p-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-neutral-950">
                Bulk Student CSV Creation
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="text-neutral-500 hover:text-neutral-950 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-neutral-600 mb-4">
              Upload a CSV or Excel sheet with columns:{' '}
              <span className="font-mono">display_name, username, email, group</span>. Temporary
              passwords are automatically generated for every account.
            </p>
            {errorMsg && (
              <div className="mb-4 border border-neutral-950 bg-neutral-50 px-3 py-2.5 text-xs text-neutral-950">
                {errorMsg}
              </div>
            )}
            <div className="flex items-center gap-3 mb-4">
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleBulkCsvFile(f);
                }}
                className="text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  downloadFile(
                    'student_bulk_template.csv',
                    'display_name,username,email,group\nAarav Mehta,aarav.mehta,aarav@example.com,Batch 2026\nNeha Kapoor,neha.kapoor,neha@example.com,Batch 2026',
                    'text/csv;charset=utf-8'
                  )
                }
                className="text-xs underline text-neutral-700 hover:text-neutral-950 cursor-pointer"
              >
                Download CSV template
              </button>
            </div>

            {bulkRows.length > 0 && (
              <div className="border border-neutral-200 max-h-56 overflow-y-auto mb-4">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-500">
                      <th className="py-2 px-3">Name</th>
                      <th className="py-2 px-3">Username</th>
                      <th className="py-2 px-3">Group</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {bulkRows.map((r, i) => (
                      <tr key={i}>
                        <td className="py-2 px-3">{r.displayName}</td>
                        <td className="py-2 px-3 font-mono">{r.username}</td>
                        <td className="py-2 px-3">{r.group}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="px-4 py-2 text-xs border border-neutral-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkRows.length === 0 || bulkBusy}
                onClick={() => void handleRunBulkImport()}
                className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white disabled:opacity-50 cursor-pointer"
              >
                {bulkBusy ? 'Creating Accounts...' : `Provision ${bulkRows.length} Students`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
