import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { apiRequest } from '../lib/api';
import { normalizeUsername } from '../lib/utils';
import type { ExamResult, ExamTest, ExamTestPrivateConfig, StudentAccount, UserRole } from '../types/exam';

const PRIMARY_ADMIN_EMAIL = 'abhiramtekulapalli@gmail.com';

interface AuthContextValue {
  firebaseUser: User | null;
  role: UserRole | null;
  studentProfile: StudentAccount | null;
  authReady: boolean;
  pendingAdminVerification: boolean;
  verificationEmailSent: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInAdminWithGoogle: () => Promise<void>;
  signInAdminWithCredentials: (email: string, password: string) => Promise<void>;
  sendAdminPasswordReset: (email: string) => Promise<void>;
  verifyAdminWithGoogle: () => Promise<void>;
  sendAdminVerificationEmail: () => Promise<void>;
  recheckAdminVerification: () => Promise<boolean>;
  signInStudentWithUsername: (username: string, password: string) => Promise<void>;
  completeFirstLoginPasswordChange: (newPassword: string) => Promise<void>;
  changeOwnPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);
  const [studentProfile, setStudentProfile] = useState<StudentAccount | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [pendingAdminVerification, setPendingAdminVerification] = useState(false);
  const [verificationEmailSent, setVerificationEmailSent] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const syncPublishedTestsToServer = useCallback(async () => {
    try {
      const health = await apiRequest<{ runtime?: string }>('/api/health').catch(() => null);
      if (health?.runtime === 'vercel-serverless') {
        return;
      }

      const testsSnap = await getDocs(query(collection(db, 'tests'), limit(100)));
      const syncPayload: unknown[] = [];

      for (const testDoc of testsSnap.docs) {
        const testData = testDoc.data() as ExamTest;
        if (['published', 'active', 'completed'].includes(testData.status)) {
          const privRef = doc(db, 'tests', testDoc.id, 'private', 'answerKeys');
          const privSnap = await getDoc(privRef);
          if (privSnap.exists()) {
            const priv = privSnap.data() as ExamTestPrivateConfig;
            const qSnap = await getDocs(collection(db, 'tests', testDoc.id, 'questions'));
            const qTextMap = new Map<string, string>();
            qSnap.forEach((qd) => {
              const qdData = qd.data() as { questionId: string; questionText: string };
              qTextMap.set(qdData.questionId, qdData.questionText);
            });
            const enrichedKeys: Record<string, unknown> = {};
            for (const [kId, kVal] of Object.entries(priv.keys || {})) {
              enrichedKeys[kId] = {
                ...kVal,
                questionText: qTextMap.get(kId) || '',
              };
            }
            syncPayload.push({
              testId: testDoc.id,
              title: testData.title,
              category: testData.category,
              accessCode: priv.accessCode || '',
              accessCodeHash: testData.accessCodeHash || '',
              requireAccessCode: testData.requireAccessCode,
              durationMinutes: testData.durationMinutes,
              passingPercentage: testData.passingPercentage,
              markingSettings: testData.markingSettings,
              resultSettings: testData.resultSettings,
              keys: enrichedKeys,
            });
          }
        }
      }

      if (syncPayload.length > 0) {
        await apiRequest('/api/admin/tests/sync-keys', {
          method: 'POST',
          body: { tests: syncPayload },
        });
      }

      // Also commit any pending server-evaluated results into Firestore
      const pending = await apiRequest<{ items: ExamResult[] }>('/api/admin/pending-evaluations');
      if (pending.items && pending.items.length > 0) {
        const committedIds: string[] = [];
        const touchedProfiles = new Map<string, string>();
        for (const item of pending.items) {
          try {
            await setDoc(doc(db, 'results', item.attemptId), {
              ...item,
              evaluatedAt: serverTimestamp(),
              createdAt: serverTimestamp(),
            });
            await updateDoc(doc(db, 'attempts', item.attemptId), {
              status: 'evaluated',
              updatedAt: serverTimestamp(),
            });
            committedIds.push(item.attemptId);
            if (item.studentProfileId) {
              touchedProfiles.set(item.studentProfileId, item.studentUid || '');
            } else if (item.studentUid) {
              touchedProfiles.set(`uid:${item.studentUid}`, item.studentUid);
            }
          } catch (err) {
            console.error('Failed committing pending result:', err);
          }
        }
        for (const [key, fallbackUid] of touchedProfiles.entries()) {
          try {
            const isFallbackUid = key.startsWith('uid:');
            const sRes = await getDocs(
              isFallbackUid
                ? query(collection(db, 'results'), where('studentUid', '==', fallbackUid), limit(100))
                : query(collection(db, 'results'), where('studentProfileId', '==', key), limit(100))
            );
            const scores = sRes.docs.map((d) => (d.data() as ExamResult).percentage);
            if (scores.length > 0) {
              const avg = Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2));
              const best = Number(Math.max(...scores).toFixed(2));
              if (!isFallbackUid) {
                const sDocs = await getDocs(
                  query(collection(db, 'students'), where('profileId', '==', key), limit(10))
                );
                const active = sDocs.docs.filter(
                  (d) => (d.data() as StudentAccount).status !== 'superseded'
                );
                const targets = active.length > 0 ? active : sDocs.docs;
                for (const td of targets) {
                  await updateDoc(td.ref, {
                    totalAttempts: scores.length,
                    averageScore: avg,
                    bestScore: best,
                    updatedAt: serverTimestamp(),
                  });
                }
              } else if (fallbackUid) {
                await updateDoc(doc(db, 'students', fallbackUid), {
                  totalAttempts: scores.length,
                  averageScore: avg,
                  bestScore: best,
                  updatedAt: serverTimestamp(),
                });
              }
            }
          } catch (err) {
            console.warn('Failed updating aggregate student stats:', err);
          }
        }
        if (committedIds.length > 0) {
          await apiRequest('/api/admin/pending-evaluations/ack', {
            method: 'POST',
            body: { attemptIds: committedIds },
          });
        }
      }
    } catch (err) {
      console.warn('Admin server sync skipped or incomplete:', err);
    }
  }, []);

  const resolveUserRole = useCallback(
    async (user: User | null) => {
      if (!user) {
        setFirebaseUser(null);
        setRole(null);
        setStudentProfile(null);
        setPendingAdminVerification(false);
        setAuthReady(true);
        return;
      }

      try {
        const matchesPrimaryAddress = user.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL;
        if (matchesPrimaryAddress && !user.emailVerified) {
          setFirebaseUser(user);
          setRole(null);
          setStudentProfile(null);
          setPendingAdminVerification(true);
          setAuthError(null);
          setAuthReady(true);
          return;
        }

        setPendingAdminVerification(false);
        const isPrimaryEmail = matchesPrimaryAddress && user.emailVerified;

        const adminRef = doc(db, 'admins', user.uid);
        let adminSnap = await getDoc(adminRef);

        if (!adminSnap.exists() && isPrimaryEmail) {
          try {
            await setDoc(adminRef, {
              uid: user.uid,
              email: user.email || PRIMARY_ADMIN_EMAIL,
              displayName: user.displayName || 'Primary Administrator',
              role: 'admin',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            adminSnap = await getDoc(adminRef);
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `admins/${user.uid}`);
          }
        }

        if (adminSnap.exists() || isPrimaryEmail) {
          setFirebaseUser(user);
          setRole('admin');
          setStudentProfile(null);
          setAuthError(null);
          setAuthReady(true);
          void syncPublishedTestsToServer();
          return;
        }

        const studentRef = doc(db, 'students', user.uid);
        const studentSnap = await getDoc(studentRef);
        if (studentSnap.exists()) {
          const data = studentSnap.data() as StudentAccount;
          if (data.status !== 'active') {
            await signOut(auth);
            setFirebaseUser(null);
            setRole(null);
            setStudentProfile(null);
            setAuthError(
              data.status === 'superseded'
                ? 'Your credentials were reset by the administrator. Please sign in with your new temporary password.'
                : 'Your student account is currently inactive. Contact your administrator.'
            );
            setAuthReady(true);
            return;
          }

          setFirebaseUser(user);
          setRole('student');
          setStudentProfile(data);
          setAuthError(null);
          setAuthReady(true);
          return;
        }

        // Unregistered user — ExamDesk has no public self-registration
        await signOut(auth);
        setFirebaseUser(null);
        setRole(null);
        setStudentProfile(null);
        setAuthError(
          'Access denied. ExamDesk is a private portal; accounts must be provisioned by the administrator.'
        );
        setAuthReady(true);
      } catch (err) {
        console.error('Role resolution failed:', err);
        setFirebaseUser(null);
        setRole(null);
        setStudentProfile(null);
        setAuthError(
          err instanceof Error ? err.message : 'Unable to verify account permissions.'
        );
        setAuthReady(true);
      }
    },
    [syncPublishedTestsToServer]
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      void resolveUserRole(user);
    });
    return unsub;
  }, [resolveUserRole]);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await resolveUserRole(auth.currentUser);
    }
  }, [resolveUserRole]);

  const signInAdminWithGoogle = useCallback(async () => {
    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await signInWithPopup(auth, provider);
  }, []);

  const signInAdminWithCredentials = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        cleanEmail === PRIMARY_ADMIN_EMAIL &&
        (msg.includes('auth/invalid-credential') || msg.includes('auth/user-not-found'))
      ) {
        try {
          const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
          try {
            await sendEmailVerification(cred.user);
            setVerificationEmailSent(true);
          } catch {
            // Non-blocking; user can request resend from verification gate
          }
          return;
        } catch (createErr) {
          const createMsg = createErr instanceof Error ? createErr.message : String(createErr);
          if (createMsg.includes('auth/email-already-in-use')) {
            throw new Error(
              'Incorrect password for abhiramtekulapalli@gmail.com, or this account does not have a password set yet. Click "Send Password Reset Email" below to set your password and verify your email.'
            );
          }
          throw createErr;
        }
      }
      throw err;
    }
  }, []);

  const sendAdminPasswordReset = useCallback(async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail !== PRIMARY_ADMIN_EMAIL) {
      throw new Error('Password reset is restricted to the primary administrator email.');
    }
    await sendPasswordResetEmail(auth, cleanEmail);
  }, []);

  const verifyAdminWithGoogle = useCallback(async () => {
    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account', login_hint: PRIMARY_ADMIN_EMAIL });
    if (auth.currentUser) {
      try {
        await linkWithPopup(auth.currentUser, provider);
        await auth.currentUser.reload();
        await auth.currentUser.getIdToken(true);
        await resolveUserRole(auth.currentUser);
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          !msg.includes('auth/credential-already-in-use') &&
          !msg.includes('auth/provider-already-linked')
        ) {
          throw err;
        }
      }
    }
    await signInWithPopup(auth, provider);
  }, [resolveUserRole]);

  const sendAdminVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) {
      throw new Error('No active session.');
    }
    await sendEmailVerification(auth.currentUser);
    setVerificationEmailSent(true);
  }, []);

  const recheckAdminVerification = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) {
      return false;
    }
    await auth.currentUser.reload();
    if (!auth.currentUser.emailVerified) {
      return false;
    }
    await auth.currentUser.getIdToken(true);
    await resolveUserRole(auth.currentUser);
    return true;
  }, [resolveUserRole]);

  const signInStudentWithUsername = useCallback(async (username: string, password: string) => {
    setAuthError(null);
    const clean = normalizeUsername(username);
    if (!clean) {
      throw new Error('Please enter a valid username.');
    }

    const dirRef = doc(db, 'usernameDirectory', clean);
    let dirSnap;
    try {
      dirSnap = await getDoc(dirRef);
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `usernameDirectory/${clean}`);
    }

    if (!dirSnap.exists()) {
      throw new Error('Invalid username or password.');
    }

    const dirData = dirSnap.data() as { authEmail: string; status: string };
    if (dirData.status !== 'active') {
      throw new Error('This student account is currently deactivated. Contact your administrator.');
    }

    const cred = await signInWithEmailAndPassword(auth, dirData.authEmail, password);
    try {
      await updateDoc(doc(db, 'students', cred.user.uid), {
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const logId = `login_${cred.user.uid}_${Date.now()}`;
      await setDoc(doc(db, 'auditLogs', logId), {
        id: logId,
        actorUid: cred.user.uid,
        actorLabel: clean,
        actorRole: 'student',
        action: 'STUDENT_LOGIN',
        targetType: 'student',
        targetId: cred.user.uid,
        details: `Student ${clean} signed in.`,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking audit/timestamp update
    }
  }, []);

  const completeFirstLoginPasswordChange = useCallback(
    async (newPassword: string) => {
      const user = auth.currentUser;
      if (!user || !studentProfile) {
        throw new Error('No active student session.');
      }
      try {
        await updatePassword(user, newPassword);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('auth/requires-recent-login')) {
          throw new Error('For security, please sign out and sign back in before setting your new password.');
        }
        throw err;
      }
      try {
        await updateDoc(doc(db, 'students', user.uid), {
          mustChangePassword: false,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `students/${user.uid}`);
      }
      try {
        const logId = `pwd_${user.uid}_${Date.now()}`;
        await setDoc(doc(db, 'auditLogs', logId), {
          id: logId,
          actorUid: user.uid,
          actorLabel: studentProfile.username,
          actorRole: 'student',
          action: 'PASSWORD_CHANGED',
          targetType: 'student',
          targetId: user.uid,
          details: `Student ${studentProfile.username} completed mandatory initial password update.`,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking audit log write
      }
      await resolveUserRole(user);
    },
    [resolveUserRole, studentProfile]
  );

  const changeOwnPassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const user = auth.currentUser;
      if (!user || !user.email) {
        throw new Error('No authenticated user found.');
      }
      try {
        const credential = EmailAuthProvider.credential(user.email, currentPassword);
        await reauthenticateWithCredential(user, credential);
        await updatePassword(user, newPassword);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password')) {
          throw new Error('Current password is incorrect.');
        }
        if (msg.includes('auth/requires-recent-login')) {
          throw new Error('For security, please sign out and sign back in before changing your password.');
        }
        if (msg.includes('auth/too-many-requests')) {
          throw new Error('Too many failed attempts. Please wait a few minutes and try again.');
        }
        throw err;
      }
      if (studentProfile) {
        try {
          const logId = `pwd_${user.uid}_${Date.now()}`;
          await setDoc(doc(db, 'auditLogs', logId), {
            id: logId,
            actorUid: user.uid,
            actorLabel: studentProfile.username,
            actorRole: 'student',
            action: 'PASSWORD_CHANGED',
            targetType: 'student',
            targetId: user.uid,
            details: `Student ${studentProfile.username} updated password.`,
            createdAt: serverTimestamp(),
          });
        } catch {
          // Non-blocking audit log write
        }
      }
    },
    [studentProfile]
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    setPendingAdminVerification(false);
    setVerificationEmailSent(false);
    await signOut(auth);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        role,
        studentProfile,
        authReady,
        pendingAdminVerification,
        verificationEmailSent,
        authError,
        clearAuthError,
        signInAdminWithGoogle,
        signInAdminWithCredentials,
        sendAdminPasswordReset,
        verifyAdminWithGoogle,
        sendAdminVerificationEmail,
        recheckAdminVerification,
        signInStudentWithUsername,
        completeFirstLoginPasswordChange,
        changeOwnPassword,
        refreshProfile,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
