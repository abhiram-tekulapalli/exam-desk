import React, { useState } from 'react';
import { KeyRound, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function ForcePasswordChangePage() {
  const { studentProfile, completeFirstLoginPasswordChange, signOutUser } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await completeFirstLoginPasswordChange(newPassword);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-neutral-950 flex flex-col">
      <header className="border-b border-neutral-200 px-6 h-16 flex items-center justify-between">
        <span className="text-lg font-semibold tracking-tight font-display">ExamDesk</span>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="text-xs font-medium text-neutral-600 hover:text-neutral-950 flex items-center gap-1.5 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md border border-neutral-200 p-8 bg-white">
          <div className="flex items-center gap-2 text-xs font-mono text-neutral-500 mb-2">
            <KeyRound className="w-3.5 h-3.5" />
            <span>First Login Security Requirement</span>
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-950 mb-2">
            Set Your Personal Password
          </h1>
          <p className="text-xs text-neutral-600 leading-relaxed mb-6">
            Welcome, <span className="font-medium text-neutral-950">{studentProfile?.displayName}</span>{' '}
            (<span className="font-mono">{studentProfile?.username}</span>). Before accessing your
            examinations, replace your temporary password with a private password known only to you.
          </p>

          {error && (
            <div className="mb-4 border border-neutral-900 bg-neutral-50 px-3 py-2.5 text-xs text-neutral-900">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="new-pwd" className="block text-xs font-medium text-neutral-700 mb-1.5">
                New Password (minimum 8 characters)
              </label>
              <input
                id="new-pwd"
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full h-10 px-3 text-sm border border-neutral-300 bg-white focus:outline-none focus:border-neutral-950"
              />
            </div>
            <div>
              <label
                htmlFor="confirm-pwd"
                className="block text-xs font-medium text-neutral-700 mb-1.5"
              >
                Confirm New Password
              </label>
              <input
                id="confirm-pwd"
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full h-10 px-3 text-sm border border-neutral-300 bg-white focus:outline-none focus:border-neutral-950"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full h-10 bg-neutral-950 text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {submitting ? 'Updating Password...' : 'Save Password & Enter Dashboard'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
