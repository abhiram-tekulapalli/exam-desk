import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';

export function StudentSecurityPage() {
  const { studentProfile, changeOwnPassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await changeOwnPassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setSuccess('Your password has been updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8 max-w-xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-neutral-950">
          Account &amp; Password
        </h1>
        <p className="text-xs text-neutral-500 mt-0.5">
          View your assigned profile details and update your personal password.
        </p>
      </div>

      <div className="border border-neutral-200 bg-white p-6 space-y-3 text-xs">
        <div className="flex justify-between py-1 border-b border-neutral-100">
          <span className="text-neutral-500">Name</span>
          <span className="font-medium text-neutral-950">{studentProfile?.displayName}</span>
        </div>
        <div className="flex justify-between py-1 border-b border-neutral-100">
          <span className="text-neutral-500">Username</span>
          <span className="font-mono text-neutral-950">{studentProfile?.username}</span>
        </div>
        <div className="flex justify-between py-1">
          <span className="text-neutral-500">Group</span>
          <span className="text-neutral-950">{studentProfile?.group || 'General'}</span>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="border border-neutral-200 bg-white p-6 space-y-4">
        <h2 className="text-sm font-semibold text-neutral-950 border-b border-neutral-200 pb-3">
          Change Password
        </h2>

        {error && (
          <div className="border border-neutral-950 bg-neutral-50 px-3 py-2 text-xs text-neutral-950">
            {error}
          </div>
        )}
        {success && (
          <div className="border border-neutral-950 bg-neutral-50 px-3 py-2 text-xs text-neutral-950">
            {success}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            Current Password
          </label>
          <input
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full h-9 px-3 text-xs border border-neutral-300"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            New Password (minimum 8 characters)
          </label>
          <input
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full h-9 px-3 text-xs border border-neutral-300"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-neutral-700 mb-1">
            Confirm New Password
          </label>
          <input
            type="password"
            required
            minLength={8}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full h-9 px-3 text-xs border border-neutral-300"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-xs font-medium bg-neutral-950 text-white disabled:opacity-50 cursor-pointer"
        >
          {saving ? 'Updating...' : 'Update Password'}
        </button>
      </form>
    </div>
  );
}
