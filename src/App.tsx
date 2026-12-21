import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { firebaseConfig } from './lib/firebase';
import { LoginPage } from './pages/LoginPage';

const AdminLayout = lazy(() =>
  import('./components/admin/AdminLayout').then((m) => ({ default: m.AdminLayout }))
);
const StudentLayout = lazy(() =>
  import('./components/student/StudentLayout').then((m) => ({ default: m.StudentLayout }))
);
const ForcePasswordChangePage = lazy(() =>
  import('./pages/ForcePasswordChangePage').then((m) => ({ default: m.ForcePasswordChangePage }))
);
const AdminAnalytics = lazy(() =>
  import('./pages/admin/AdminAnalytics').then((m) => ({ default: m.AdminAnalytics }))
);
const AdminAuditLogs = lazy(() =>
  import('./pages/admin/AdminAuditLogs').then((m) => ({ default: m.AdminAuditLogs }))
);
const AdminCreateTest = lazy(() =>
  import('./pages/admin/AdminCreateTest').then((m) => ({ default: m.AdminCreateTest }))
);
const AdminLeaderboard = lazy(() =>
  import('./pages/admin/AdminLeaderboard').then((m) => ({ default: m.AdminLeaderboard }))
);
const AdminManageTests = lazy(() =>
  import('./pages/admin/AdminManageTests').then((m) => ({ default: m.AdminManageTests }))
);
const AdminOverview = lazy(() =>
  import('./pages/admin/AdminOverview').then((m) => ({ default: m.AdminOverview }))
);
const AdminQuestionBank = lazy(() =>
  import('./pages/admin/AdminQuestionBank').then((m) => ({ default: m.AdminQuestionBank }))
);
const AdminResults = lazy(() =>
  import('./pages/admin/AdminResults').then((m) => ({ default: m.AdminResults }))
);
const AdminSettings = lazy(() =>
  import('./pages/admin/AdminSettings').then((m) => ({ default: m.AdminSettings }))
);
const AdminStudents = lazy(() =>
  import('./pages/admin/AdminStudents').then((m) => ({ default: m.AdminStudents }))
);
const ExamInterfacePage = lazy(() =>
  import('./pages/student/ExamInterfacePage').then((m) => ({ default: m.ExamInterfacePage }))
);
const StudentDashboard = lazy(() =>
  import('./pages/student/StudentDashboard').then((m) => ({ default: m.StudentDashboard }))
);
const StudentLeaderboardPage = lazy(() =>
  import('./pages/student/StudentLeaderboardPage').then((m) => ({
    default: m.StudentLeaderboardPage,
  }))
);
const StudentResultPage = lazy(() =>
  import('./pages/student/StudentResultPage').then((m) => ({ default: m.StudentResultPage }))
);
const StudentSecurityPage = lazy(() =>
  import('./pages/student/StudentSecurityPage').then((m) => ({ default: m.StudentSecurityPage }))
);

function PageLoader() {
  return (
    <div className="min-h-screen bg-white text-neutral-950 flex items-center justify-center">
      <p className="text-xs text-neutral-500">Loading...</p>
    </div>
  );
}

function AdminVerificationGate() {
  const {
    firebaseUser,
    verificationEmailSent,
    verifyAdminWithGoogle,
    sendAdminVerificationEmail,
    recheckAdminVerification,
    signOutUser,
  } = useAuth();
  const [busy, setBusy] = React.useState(false);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(() =>
    verificationEmailSent
      ? 'A verification link was sent to your inbox. Check your Gmail Inbox or Spam folder, click the link, and return here — access will unlock automatically.'
      : null
  );
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    const check = () => {
      void recheckAdminVerification().catch(() => {});
    };
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, 4000);
    return () => {
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, [recheckAdminVerification]);

  const handleGoogleVerify = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await verifyAdminWithGoogle();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('auth/invalid-credential') || raw.includes('auth/operation-not-allowed')) {
        setErrorMsg(
          `Google Sign-In is not configured for this project (${raw}). Please use the email verification link sent to your inbox instead.`
        );
      } else {
        setErrorMsg(raw);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSendEmail = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await sendAdminVerificationEmail();
      setStatusMsg(
        'Verification email sent. Check your Gmail Inbox or Spam folder, click the link, and return to this tab.'
      );
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('auth/too-many-requests')) {
        setStatusMsg(
          `A verification email was already sent recently. Check your Gmail Inbox and Spam folder for an email from noreply@${firebaseConfig.authDomain || 'firebaseapp.com'}, or wait 60 seconds before requesting another.`
        );
      } else {
        setErrorMsg(raw);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecheck = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const verified = await recheckAdminVerification();
      if (!verified) {
        setStatusMsg(
          'Email verification is still pending. Open the verification link in your Gmail Inbox (or Spam folder), then click "I\'ve Verified".'
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to refresh verification status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-neutral-950 flex flex-col justify-between">
      <header className="border-b border-neutral-200 px-6 lg:px-10 h-16 flex items-center justify-between">
        <span className="text-lg font-semibold tracking-tight font-display">ExamDesk</span>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="text-xs text-neutral-600 hover:text-neutral-950 cursor-pointer"
        >
          Sign Out
        </button>
      </header>
      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md border border-neutral-200 bg-white p-6 sm:p-8 space-y-5">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-neutral-950">
              Verify Administrator Email
            </h1>
            <p className="text-xs text-neutral-600 mt-1.5 leading-relaxed">
              Signed in as <span className="font-mono text-neutral-950">{firebaseUser?.email}</span>.
              Verify this email once to unlock administrator access. Open the link in your inbox
              (check Spam/Updates if needed) and this page will unlock automatically.
            </p>
          </div>

          {errorMsg && (
            <div className="border border-neutral-900 bg-neutral-50 px-3.5 py-2.5 text-xs text-neutral-900 leading-relaxed">
              {errorMsg}
            </div>
          )}
          {statusMsg && (
            <div className="border border-neutral-300 bg-neutral-50 px-3.5 py-2.5 text-xs text-neutral-800 leading-relaxed">
              {statusMsg}
            </div>
          )}

          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendEmail()}
                className="h-10 border border-neutral-300 bg-white text-neutral-950 text-xs font-medium hover:bg-neutral-50 disabled:opacity-50 cursor-pointer"
              >
                Resend Email Link
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRecheck()}
                className="h-10 bg-neutral-950 text-white text-xs font-medium hover:bg-neutral-800 disabled:opacity-50 cursor-pointer"
              >
                I&apos;ve Verified
              </button>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoogleVerify()}
              className="w-full h-9 border border-neutral-300 bg-white text-neutral-800 text-xs font-medium hover:bg-neutral-50 disabled:opacity-50 cursor-pointer"
            >
              Or Verify with Google Sign-In
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}

function AppRoutes() {
  const { authReady, firebaseUser, role, studentProfile, pendingAdminVerification } = useAuth();

  if (!authReady) {
    return (
      <div className="min-h-screen bg-white text-neutral-950 flex items-center justify-center">
        <div className="text-center space-y-2">
          <p className="text-base font-semibold font-display tracking-tight">ExamDesk</p>
          <p className="text-xs text-neutral-500">Verifying session...</p>
        </div>
      </div>
    );
  }

  if (pendingAdminVerification && firebaseUser) {
    return <AdminVerificationGate />;
  }

  if (!firebaseUser || !role) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  if (role === 'student' && studentProfile?.mustChangePassword) {
    return (
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/force-password-change" element={<ForcePasswordChangePage />} />
          <Route path="*" element={<Navigate to="/force-password-change" replace />} />
        </Routes>
      </Suspense>
    );
  }

  if (role === 'admin') {
    return (
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminOverview />} />
            <Route path="students" element={<AdminStudents />} />
            <Route path="questions" element={<AdminQuestionBank />} />
            <Route path="create-test" element={<AdminCreateTest />} />
            <Route path="edit-test/:testId" element={<AdminCreateTest />} />
            <Route path="tests" element={<AdminManageTests />} />
            <Route path="results" element={<AdminResults />} />
            <Route path="leaderboard" element={<AdminLeaderboard />} />
            <Route path="analytics" element={<AdminAnalytics />} />
            <Route path="audit-logs" element={<AdminAuditLogs />} />
            <Route path="settings" element={<AdminSettings />} />
          </Route>
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/exam/:testId" element={<ExamInterfacePage />} />
        <Route path="/student" element={<StudentLayout />}>
          <Route index element={<StudentDashboard />} />
          <Route path="results" element={<StudentResultPage />} />
          <Route path="results/:attemptId" element={<StudentResultPage />} />
          <Route path="leaderboard" element={<StudentLeaderboardPage />} />
          <Route path="security" element={<StudentSecurityPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/student" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  );
}
