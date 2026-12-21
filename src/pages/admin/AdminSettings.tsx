import React, { useEffect, useState } from 'react';
import { EmailAuthProvider, linkWithCredential } from 'firebase/auth';
import { useAuth } from '../../contexts/AuthContext';
import { auth } from '../../lib/firebase';
import { fetchPlatformSettings, savePlatformSettings } from '../../services/firestoreService';

export function AdminSettings() {
  const { firebaseUser } = useAuth();
  const [institutionName, setInstitutionName] = useState('ExamDesk Institution');
  const [supportContact, setSupportContact] = useState('');
  const [defaultDurationMinutes, setDefaultDurationMinutes] = useState(60);
  const [defaultMaxViolations, setDefaultMaxViolations] = useState(3);
  const [allowStudentLeaderboard, setAllowStudentLeaderboard] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  // Link email/password credential to primary admin account
  const [adminPassword, setAdminPassword] = useState('');
  const [linkStatus, setLinkStatus] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      const s = await fetchPlatformSettings();
      setInstitutionName(s.institutionName);
      setSupportContact(s.supportContact);
      setDefaultDurationMinutes(s.defaultDurationMinutes);
      setDefaultMaxViolations(s.defaultMaxViolations);
      setAllowStudentLeaderboard(s.allowStudentLeaderboard);
    };
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setSaving(true);
    setSavedMsg(null);
    try {
      await savePlatformSettings(
        {
          institutionName,
          supportContact,
          defaultDurationMinutes,
          defaultMaxViolations,
          allowStudentLeaderboard,
        },
        firebaseUser.uid,
        firebaseUser.email || 'admin'
      );
      setSavedMsg('Platform settings saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleLinkPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkStatus(null);
    if (!auth.currentUser || !auth.currentUser.email) return;
    if (adminPassword.length < 8) {
      setLinkStatus('Password must be at least 8 characters.');
      return;
    }
    try {
      const cred = EmailAuthProvider.credential(auth.currentUser.email, adminPassword);
      await linkWithCredential(auth.currentUser, cred);
      setAdminPassword('');
      setLinkStatus(
        'Email/Password credential linked to your primary administrator account. You can now sign in with either Google or Email/Password.'
      );
    } catch (err) {
      setLinkStatus(err instanceof Error ? err.message : 'Unable to link credential.');
    }
  };

  return (
    <div className="space-y-8 max-w-2xl">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-neutral-950">
          Platform Settings
        </h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Configure examination defaults and administrator authentication methods.
        </p>
      </div>

      <form onSubmit={handleSave} className="border border-neutral-200 bg-white p-6 space-y-4">
        <h3 className="text-sm font-semibold text-neutral-950 border-b border-neutral-200 pb-3">
          Institution &amp; Examination Defaults
        </h3>

        {savedMsg && (
          <div className="border border-neutral-950 bg-neutral-50 px-3 py-2 text-xs text-neutral-950">
            {savedMsg}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            Institution Name
          </label>
          <input
            type="text"
            required
            value={institutionName}
            onChange={(e) => setInstitutionName(e.target.value)}
            className="w-full h-9 px-3 text-xs border border-neutral-300"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            Support / Invigilator Contact
          </label>
          <input
            type="text"
            value={supportContact}
            onChange={(e) => setSupportContact(e.target.value)}
            placeholder="exams@institution.edu"
            className="w-full h-9 px-3 text-xs border border-neutral-300"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Default Test Duration (min)
            </label>
            <input
              type="number"
              min={1}
              max={600}
              value={defaultDurationMinutes}
              onChange={(e) => setDefaultDurationMinutes(Number(e.target.value))}
              className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Default Max Violations
            </label>
            <input
              type="number"
              min={1}
              max={20}
              value={defaultMaxViolations}
              onChange={(e) => setDefaultMaxViolations(Number(e.target.value))}
              className="w-full h-9 px-3 text-xs font-mono border border-neutral-300"
            />
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 pt-2 text-xs cursor-pointer">
          <span className="text-neutral-700">Allow student leaderboard tab globally</span>
          <input
            type="checkbox"
            checked={allowStudentLeaderboard}
            onChange={(e) => setAllowStudentLeaderboard(e.target.checked)}
            className="w-4 h-4 accent-neutral-950"
          />
        </label>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      <form
        onSubmit={handleLinkPassword}
        className="border border-neutral-200 bg-white p-6 space-y-4"
      >
        <h3 className="text-sm font-semibold text-neutral-950 border-b border-neutral-200 pb-3">
          Administrator Password Credential
        </h3>
        <p className="text-xs text-neutral-600 leading-relaxed">
          If you signed in via Google Sign-In, you can optionally link a password to{' '}
          <span className="font-mono text-neutral-950">{firebaseUser?.email}</span> so you can also
          sign in directly with Email &amp; Password on the Administrator login tab.
        </p>
        {linkStatus && (
          <div className="border border-neutral-950 bg-neutral-50 px-3 py-2 text-xs text-neutral-950">
            {linkStatus}
          </div>
        )}
        <div className="flex items-center gap-3">
          <input
            type="password"
            minLength={8}
            required
            value={adminPassword}
            onChange={(e) => setAdminPassword(e.target.value)}
            placeholder="New administrator password (min 8 chars)"
            className="flex-1 h-9 px-3 text-xs border border-neutral-300"
          />
          <button
            type="submit"
            className="px-4 h-9 text-xs font-medium border border-neutral-950 text-neutral-950 hover:bg-neutral-950 hover:text-white transition-colors cursor-pointer"
          >
            Set Password
          </button>
        </div>
      </form>
    </div>
  );
}
