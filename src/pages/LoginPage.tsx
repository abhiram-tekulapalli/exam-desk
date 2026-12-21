import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function LoginPage() {
  const {
    signInAdminWithGoogle,
    signInAdminWithCredentials,
    sendAdminPasswordReset,
    signInStudentWithUsername,
    authError,
    clearAuthError,
  } = useAuth();

  const [portalMode, setPortalMode] = useState<'student' | 'admin'>('student');
  const [username, setUsername] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const combinedError = localError || authError;

  const formatCredentialError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    if (raw.includes('auth/operation-not-allowed')) {
      return 'Email/Password sign-in is not yet enabled in Firebase Console. Open Firebase Console → Authentication → Sign-in method → enable Email/Password.';
    }
    if (
      raw.includes('auth/invalid-credential') ||
      raw.includes('auth/wrong-password') ||
      raw.includes('auth/user-not-found')
    ) {
      return 'Invalid username or password. Please check your credentials and try again.';
    }
    if (raw.includes('auth/too-many-requests')) {
      return 'Too many failed attempts. Please wait a moment before trying again.';
    }
    return raw;
  };

  const formatGoogleError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    if (raw.includes('auth/popup-closed-by-user')) {
      return 'Google Sign-In popup was closed before completing authentication.';
    }
    if (raw.includes('auth/unauthorized-domain')) {
      return `This domain is not authorized for Google Sign-In in Firebase Console → Authentication → Settings → Authorized domains (${raw}).`;
    }
    if (raw.includes('auth/invalid-credential') || raw.includes('auth/operation-not-allowed')) {
      return `Google Sign-In is not configured properly for this project (${raw}). Sign in above with your Administrator Email & Password, or check the Google provider Web SDK configuration in Firebase Console.`;
    }
    return raw;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMsg(null);
    clearAuthError();
    setLoading(true);
    try {
      if (portalMode === 'student') {
        await signInStudentWithUsername(username, password);
      } else {
        await signInAdminWithCredentials(adminEmail, password);
      }
    } catch (err) {
      setLocalError(formatCredentialError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleAdmin = async () => {
    setLocalError(null);
    setInfoMsg(null);
    clearAuthError();
    setLoading(true);
    try {
      await signInAdminWithGoogle();
    } catch (err) {
      setLocalError(formatGoogleError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleAdminPasswordReset = async () => {
    setLocalError(null);
    setInfoMsg(null);
    clearAuthError();
    if (!adminEmail.trim()) {
      setLocalError('Enter your administrator email address above first.');
      return;
    }
    setLoading(true);
    try {
      await sendAdminPasswordReset(adminEmail);
      setInfoMsg(
        `Password reset email sent to ${adminEmail.trim().toLowerCase()}. Open the link in your inbox (check spam if needed) to set your password and verify your account.`
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-neutral-950 flex flex-col justify-between">
      <header className="border-b border-neutral-200 px-6 lg:px-10 h-16 flex items-center justify-between">
        <span className="text-lg font-semibold tracking-tight font-display">ExamDesk</span>
        <span className="text-xs text-neutral-500">Private Examination Portal</span>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md border border-neutral-200 bg-white p-6 sm:p-8">
          <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 border border-neutral-200 mb-6">
            <button
              type="button"
              onClick={() => {
                setPortalMode('student');
                setLocalError(null);
                setInfoMsg(null);
                clearAuthError();
              }}
              className={`py-2 px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-2 ${
                portalMode === 'student'
                  ? 'bg-white text-neutral-950 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-950'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Student Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPortalMode('admin');
                setLocalError(null);
                setInfoMsg(null);
                clearAuthError();
              }}
              className={`py-2 px-3 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-2 ${
                portalMode === 'admin'
                  ? 'bg-white text-neutral-950 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-950'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Administrator</span>
            </button>
          </div>

          <div className="mb-6">
            <h1 className="text-lg font-semibold tracking-tight text-neutral-950">
              {portalMode === 'student' ? 'Student Examination Login' : 'Administrator Login'}
            </h1>
            <p className="text-xs text-neutral-500 mt-1">
              {portalMode === 'student'
                ? 'Enter the username and password provided by your administrator.'
                : 'Sign in with your administrator credentials.'}
            </p>
          </div>

          {combinedError && (
            <div
              role="alert"
              className="mb-5 border border-neutral-900 bg-neutral-50 px-3.5 py-3 text-xs text-neutral-900 leading-relaxed"
            >
              {combinedError}
            </div>
          )}

          {infoMsg && (
            <div className="mb-5 border border-neutral-300 bg-neutral-50 px-3.5 py-3 text-xs text-neutral-800 leading-relaxed">
              {infoMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {portalMode === 'student' ? (
              <div>
                <label
                  htmlFor="student-username"
                  className="block text-xs font-medium text-neutral-700 mb-1.5"
                >
                  Username
                </label>
                <input
                  id="student-username"
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. arjun.verma"
                  className="w-full h-10 px-3 text-sm border border-neutral-300 bg-white text-neutral-950 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-950 transition-colors font-mono"
                />
              </div>
            ) : (
              <div>
                <label
                  htmlFor="admin-email"
                  className="block text-xs font-medium text-neutral-700 mb-1.5"
                >
                  Administrator Email
                </label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin@institution.edu"
                  className="w-full h-10 px-3 text-sm border border-neutral-300 bg-white text-neutral-950 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-950 transition-colors"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-neutral-700 mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full h-10 pl-3 pr-10 text-sm border border-neutral-300 bg-white text-neutral-950 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-950 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-neutral-950 cursor-pointer p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full h-10 bg-neutral-950 text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-50 transition-colors cursor-pointer flex items-center justify-center gap-2"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{loading ? 'Verifying...' : 'Sign In'}</span>
            </button>
          </form>

          {portalMode === 'admin' && (
            <div className="mt-5 pt-5 border-t border-neutral-200 space-y-2.5">
              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleAdmin}
                className="w-full h-10 border border-neutral-300 bg-white text-neutral-950 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 transition-colors cursor-pointer flex items-center justify-center gap-2"
              >
                <span>Continue with Primary Admin Google Account</span>
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleAdminPasswordReset()}
                className="w-full py-1.5 text-xs text-neutral-600 hover:text-neutral-950 underline cursor-pointer"
              >
                Send Password Reset / Setup Email
              </button>
            </div>
          )}

          {portalMode === 'student' && (
            <p className="mt-5 pt-4 border-t border-neutral-200 text-[11px] text-neutral-500 leading-relaxed">
              New accounts require a password change upon first sign-in.
            </p>
          )}
        </div>
      </main>

      <footer className="border-t border-neutral-200 px-6 lg:px-10 py-4 flex items-center justify-between text-xs text-neutral-500">
        <span>ExamDesk</span>
        <span>Private Examination Portal</span>
      </footer>
    </div>
  );
}
