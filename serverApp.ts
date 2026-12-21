import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type {
  ExamResult,
  MarkingSettings,
  QuestionBreakdownItem,
  QuestionType,
  ResultSettings,
} from './src/types/exam.ts';

dotenv.config();

function cleanEnv(value: string | undefined): string {
  return (value || '').trim().replace(/^['"]|['"]$/g, '');
}

const PRIMARY_ADMIN_EMAIL = (
  cleanEnv(process.env.PRIMARY_ADMIN_EMAIL) || 'abhiramtekulapalli@gmail.com'
).toLowerCase();
const SIGNING_SECRET_CONFIGURED = Boolean(cleanEnv(process.env.EXAMDESK_SIGNING_SECRET));
const SIGNING_SECRET =
  cleanEnv(process.env.EXAMDESK_SIGNING_SECRET) || crypto.randomBytes(32).toString('hex');
const SEAL_KEY = crypto.createHash('sha256').update(SIGNING_SECRET).digest();

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

let firebaseProjectId =
  cleanEnv(process.env.FIREBASE_PROJECT_ID) || cleanEnv(process.env.VITE_FIREBASE_PROJECT_ID) || '';
if (!firebaseProjectId) {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(import.meta.dirname, 'firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
      firebaseProjectId = parsed.projectId || '';
      if (firebaseProjectId) break;
    }
  }
}

const adminApp = getApps().length
  ? getApp()
  : initializeApp(firebaseProjectId ? { projectId: firebaseProjectId } : undefined);
const adminAuth = getAuth(adminApp);

interface VerifiedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

interface SealedKeyItem {
  questionType: QuestionType;
  marks: number;
  negativeMarks: number;
  correctOptions: string[];
  explanation: string;
  questionText?: string;
}

interface SealedTestBundle {
  testId: string;
  title: string;
  category: string;
  durationMinutes: number;
  passingPercentage: number;
  markingSettings: MarkingSettings;
  resultSettings: ResultSettings;
  keys: Record<string, SealedKeyItem>;
}

interface SealedResultBundle {
  attemptId: string;
  studentUid: string;
  result: ExamResult;
}

function signHmac(payload: string): string {
  return crypto.createHmac('sha256', SIGNING_SECRET).update(payload).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function sealPayload(data: unknown, aad: string): string {
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(data), 'utf8'));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', SEAL_KEY, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function unsealPayload<T>(token: string, aad: string): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const encrypted = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', SEAL_KEY, iv);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(tag);
    const compressed = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    const raw = zlib.gunzipSync(compressed).toString('utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function buildTimerTokenPayload(
  attemptId: string,
  testId: string,
  uid: string,
  startedAtMs: number,
  expiresAtMs: number
): string {
  return `${attemptId}|${testId}|${uid}|${startedAtMs}|${expiresAtMs}`;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Authorization Bearer token' });
    return;
  }
  const token = header.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Empty token' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = {
      uid: decoded.uid,
      email: decoded.email || null,
      emailVerified: Boolean(decoded.email_verified),
    };
    next();
  } catch (err) {
    const errCode =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
    const errMsg = err instanceof Error ? err.message : String(err);
    console.warn('verifyIdToken failed:', errCode, errMsg);

    if (errMsg.includes('incorrect "aud"') || errMsg.includes('incorrect "iss"')) {
      res.status(500).json({
        error: `Server Firebase project ID mismatch (configured: "${firebaseProjectId || 'unset'}"). Verify FIREBASE_PROJECT_ID matches your Firebase project ID.`,
      });
      return;
    }
    if (errCode === 'auth/id-token-expired' || errMsg.toLowerCase().includes('expired')) {
      res.status(401).json({
        error: 'Authentication session expired. Please refresh the page or sign in again.',
      });
      return;
    }
    if (
      errMsg.includes('Error fetching public keys') ||
      errMsg.includes('ENOTFOUND') ||
      errMsg.includes('ETIMEDOUT')
    ) {
      res.status(503).json({
        error: 'Unable to reach Google authentication servers to verify your session. Please try again.',
      });
      return;
    }
    res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

function isPrimaryAdminUser(user: VerifiedUser | undefined): boolean {
  return Boolean(user && user.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL && user.emailVerified === true);
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthenticated' });
    return;
  }
  if (!isPrimaryAdminUser(req.user)) {
    res.status(403).json({ error: 'Administrator privileges required' });
    return;
  }
  next();
}

function evaluateAttemptFromBundle(params: {
  bundle: SealedTestBundle;
  attemptId: string;
  studentUid: string;
  studentProfileId: string;
  studentUsername: string;
  studentName: string;
  studentGroup: string;
  questionOrder: string[];
  answers: Record<string, string[]>;
  submissionReason: string;
  violationCount: number;
  timeTakenSeconds: number;
}): ExamResult {
  const {
    bundle,
    attemptId,
    studentUid,
    studentProfileId,
    studentUsername,
    studentName,
    studentGroup,
    questionOrder,
    answers,
    submissionReason,
    violationCount,
    timeTakenSeconds,
  } = params;

  let totalMarks = 0;
  let obtainedMarks = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;
  const breakdown: QuestionBreakdownItem[] = [];

  const qIds = questionOrder.length > 0 ? questionOrder : Object.keys(bundle.keys || {});

  for (const qId of qIds) {
    const keyItem = bundle.keys?.[qId];
    if (!keyItem) continue;

    const maxMarks = Number(keyItem.marks) || 0;
    const negMarks = Number(keyItem.negativeMarks) || 0;
    totalMarks += maxMarks;

    const rawSelected = Array.isArray(answers[qId]) ? answers[qId] : [];
    const selected = Array.from(
      new Set(rawSelected.map((s) => String(s).trim().toUpperCase()).filter(Boolean))
    ).sort();
    const correct = Array.from(
      new Set((keyItem.correctOptions || []).map((s) => String(s).trim().toUpperCase()).filter(Boolean))
    ).sort();

    const isUnanswered = selected.length === 0;
    let isCorrect = false;
    let marksAwarded = 0;

    if (isUnanswered) {
      unansweredCount += 1;
    } else if (keyItem.questionType === 'multiple_select') {
      const exactMatch =
        correct.length > 0 &&
        selected.length === correct.length &&
        selected.every((v, idx) => v === correct[idx]);
      if (exactMatch) {
        isCorrect = true;
        correctCount += 1;
        marksAwarded = maxMarks;
      } else if (bundle.markingSettings?.multipleSelectScoring === 'partial') {
        const hasWrong = selected.some((v) => !correct.includes(v));
        if (hasWrong) {
          incorrectCount += 1;
          marksAwarded = -negMarks;
        } else {
          const ratio = correct.length > 0 ? selected.length / correct.length : 0;
          marksAwarded = Number((maxMarks * ratio).toFixed(2));
          if (ratio === 1) {
            isCorrect = true;
            correctCount += 1;
          } else {
            incorrectCount += 1;
          }
        }
      } else {
        incorrectCount += 1;
        marksAwarded = -negMarks;
      }
    } else {
      const exactMatch = selected.length === 1 && correct.length === 1 && selected[0] === correct[0];
      if (exactMatch) {
        isCorrect = true;
        correctCount += 1;
        marksAwarded = maxMarks;
      } else {
        incorrectCount += 1;
        marksAwarded = -negMarks;
      }
    }

    obtainedMarks += marksAwarded;
    breakdown.push({
      questionId: qId,
      questionText: keyItem.questionText || '',
      questionType: keyItem.questionType,
      selectedOptions: selected,
      correctOptions: correct,
      isCorrect,
      isUnanswered,
      marksAwarded: Number(marksAwarded.toFixed(2)),
      maxMarks,
      explanation: keyItem.explanation || '',
    });
  }

  if (bundle.markingSettings?.floorAtZero && obtainedMarks < 0) {
    obtainedMarks = 0;
  }
  obtainedMarks = Number(obtainedMarks.toFixed(2));
  totalMarks = Number(totalMarks.toFixed(2));

  const rawPct = totalMarks > 0 ? (obtainedMarks / totalMarks) * 100 : 0;
  const percentage = Number(Math.max(0, Math.min(100, rawPct)).toFixed(2));
  const attemptedCount = correctCount + incorrectCount;
  const accuracy =
    attemptedCount > 0 ? Number(((correctCount / attemptedCount) * 100).toFixed(2)) : 0;
  const passingPct = Number(
    bundle.markingSettings?.passingPercentage ?? bundle.passingPercentage ?? 40
  );
  const passed = percentage >= passingPct;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const releaseAtIso = bundle.resultSettings?.releaseAt || '';
  const releaseMs = releaseAtIso ? new Date(releaseAtIso).getTime() : 0;
  const releaseAtPassed = !releaseAtIso || !Number.isFinite(releaseMs) || releaseMs <= nowMs;
  const released = Boolean(bundle.resultSettings?.displayResultsImmediately);

  return {
    attemptId,
    testId: bundle.testId,
    testTitle: bundle.title,
    testCategory: bundle.category,
    studentUid,
    studentProfileId,
    studentUsername,
    studentName,
    studentGroup,
    totalMarks,
    obtainedMarks,
    percentage,
    passed,
    correctCount,
    incorrectCount,
    unansweredCount,
    accuracy,
    timeTakenSeconds: Math.max(0, Math.round(timeTakenSeconds)),
    submissionReason,
    violationCount: Math.max(0, Math.min(100, Math.round(violationCount))),
    questionBreakdown: breakdown,
    released,
    releaseAtIso,
    showLeaderboard: Boolean(bundle.resultSettings?.showLeaderboard),
    leaderboardPublished:
      released && releaseAtPassed && Boolean(bundle.resultSettings?.showLeaderboard),
    showCorrectAnswers: Boolean(bundle.resultSettings?.showCorrectAnswers),
    showExplanations: Boolean(bundle.resultSettings?.showExplanations),
    evaluatedAt: nowIso,
    createdAt: nowIso,
  };
}

function sanitizeResultForStudent(result: ExamResult): ExamResult {
  const releaseMs = result.releaseAtIso ? new Date(result.releaseAtIso).getTime() : 0;
  const releaseReady =
    result.released && (!result.releaseAtIso || !Number.isFinite(releaseMs) || releaseMs <= Date.now());

  if (!releaseReady) {
    return {
      ...result,
      obtainedMarks: 0,
      percentage: 0,
      passed: false,
      correctCount: 0,
      incorrectCount: 0,
      unansweredCount: 0,
      accuracy: 0,
      questionBreakdown: [],
      released: false,
      leaderboardPublished: false,
    };
  }

  return {
    ...result,
    leaderboardPublished: Boolean(result.showLeaderboard),
    questionBreakdown: result.questionBreakdown.map((item) => ({
      ...item,
      correctOptions: result.showCorrectAnswers ? item.correctOptions : undefined,
      explanation: result.showExplanations ? item.explanation : undefined,
    })),
  };
}

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      serverTimeMs: Date.now(),
      runtime: 'node',
      signingSecretConfigured: SIGNING_SECRET_CONFIGURED,
      firebaseProjectIdConfigured: Boolean(firebaseProjectId),
    });
  });

  app.get('/api/time', (_req, res) => {
    const now = Date.now();
    res.json({ serverTimeMs: now, iso: new Date(now).toISOString() });
  });

  app.post('/api/admin/seal-keys', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    const body = req.body as Partial<SealedTestBundle>;
    const testId = String(body?.testId || '').trim();
    if (!testId || !body?.keys || typeof body.keys !== 'object' || Array.isArray(body.keys)) {
      res.status(400).json({ error: 'Invalid seal-keys payload' });
      return;
    }

    const bundle: SealedTestBundle = {
      testId,
      title: String(body.title || 'Examination'),
      category: String(body.category || 'General'),
      durationMinutes: Number(body.durationMinutes || 60),
      passingPercentage: Number(body.passingPercentage ?? 40),
      markingSettings:
        body.markingSettings && typeof body.markingSettings === 'object'
          ? body.markingSettings
          : { passingPercentage: 40, multipleSelectScoring: 'all_or_nothing', floorAtZero: true },
      resultSettings:
        body.resultSettings && typeof body.resultSettings === 'object'
          ? body.resultSettings
          : {
              displayResultsImmediately: true,
              releaseAt: '',
              showCorrectAnswers: true,
              showExplanations: true,
              showLeaderboard: true,
              leaderboardAfterAllSubmitted: false,
            },
      keys: body.keys,
    };

    const sealedKeysToken = sealPayload(bundle, 'examdesk-keys');
    res.json({ sealedKeysToken });
  });

  app.post('/api/exam/verify-access-code', requireAuth, (req: AuthedRequest, res: Response) => {
    const body = req.body as { testId?: string; accessCode?: string; expectedHash?: string };
    const testId = String(body?.testId || '').trim();
    const accessCode = String(body?.accessCode || '').trim();
    const expectedHash = String(body?.expectedHash || '').trim();

    if (!testId || !accessCode) {
      res.status(400).json({ valid: false, error: 'Access code is required' });
      return;
    }

    if (expectedHash) {
      const computed = crypto.createHash('sha256').update(`${testId}:${accessCode}`).digest('hex');
      res.json({ valid: safeEqualHex(computed, expectedHash) });
      return;
    }

    res.json({ valid: false });
  });

  app.post('/api/exam/start', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const body = req.body as {
      attemptId?: string;
      testId?: string;
      durationMinutes?: number;
      endTimeIso?: string;
    };

    const attemptId = String(body?.attemptId || '').trim();
    const testId = String(body?.testId || '').trim();
    const durationMinutes = Number(body?.durationMinutes || 0);
    const endTimeIso = String(body?.endTimeIso || '').trim();

    if (!attemptId || !testId || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
      res.status(400).json({ error: 'Invalid start attempt payload' });
      return;
    }

    const startedAtMs = Date.now();
    let expiresAtMs = startedAtMs + durationMinutes * 60_000;

    if (endTimeIso) {
      const windowEndMs = new Date(endTimeIso).getTime();
      if (Number.isFinite(windowEndMs) && windowEndMs > startedAtMs) {
        expiresAtMs = Math.min(expiresAtMs, windowEndMs);
      }
    }

    const payload = buildTimerTokenPayload(attemptId, testId, uid, startedAtMs, expiresAtMs);
    const timerSignature = signHmac(payload);

    res.json({
      startedAtMs,
      expiresAtMs,
      serverTimeMs: startedAtMs,
      timerSignature,
    });
  });

  app.post('/api/exam/validate-time', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const body = req.body as {
      attemptId?: string;
      testId?: string;
      startedAtMs?: number;
      expiresAtMs?: number;
      timerSignature?: string;
    };
    const attemptId = String(body?.attemptId || '').trim();
    const testId = String(body?.testId || '').trim();
    const startedAtMs = Number(body?.startedAtMs);
    const expiresAtMs = Number(body?.expiresAtMs);
    const timerSignature = String(body?.timerSignature || '').trim();

    if (
      !attemptId ||
      !testId ||
      !Number.isFinite(startedAtMs) ||
      !Number.isFinite(expiresAtMs) ||
      startedAtMs <= 0 ||
      expiresAtMs < startedAtMs
    ) {
      res.status(400).json({ error: 'Invalid timer validation payload' });
      return;
    }

    const expectedSig = signHmac(
      buildTimerTokenPayload(attemptId, testId, uid, startedAtMs, expiresAtMs)
    );
    if (!safeEqualHex(timerSignature, expectedSig)) {
      res.status(403).json({ error: 'Invalid timer signature' });
      return;
    }

    const now = Date.now();
    const remainingMs = Math.max(0, expiresAtMs - now);
    res.json({
      valid: true,
      serverTimeMs: now,
      remainingMs,
      expired: now >= expiresAtMs,
    });
  });

  app.post('/api/exam/submit', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const body = req.body as {
      attemptId?: string;
      testId?: string;
      studentProfileId?: string;
      studentUsername?: string;
      studentName?: string;
      studentGroup?: string;
      startedAtMs?: number;
      expiresAtMs?: number;
      timerSignature?: string;
      questionOrder?: string[];
      answers?: Record<string, string[]>;
      submissionReason?: string;
      violationCount?: number;
      sealedKeysToken?: string;
    };

    const attemptId = String(body?.attemptId || '').trim();
    const testId = String(body?.testId || '').trim();
    const rawStarted = Number(body?.startedAtMs);
    const rawExpires = Number(body?.expiresAtMs);
    const startedAtMs = Number.isFinite(rawStarted) ? rawStarted : 0;
    const expiresAtMs = Number.isFinite(rawExpires) ? rawExpires : 0;
    const timerSignature = String(body?.timerSignature || '').trim();
    const sealedKeysToken = String(body?.sealedKeysToken || '').trim();

    if (!attemptId || !testId) {
      res.status(400).json({ error: 'Missing attemptId or testId' });
      return;
    }

    const expectedSig = signHmac(
      buildTimerTokenPayload(attemptId, testId, uid, startedAtMs, expiresAtMs)
    );
    const signatureValid = safeEqualHex(timerSignature, expectedSig);
    const now = Date.now();

    let submissionReason = String(body?.submissionReason || 'MANUAL');
    if (signatureValid && now > expiresAtMs + 15_000 && submissionReason === 'MANUAL') {
      submissionReason = 'TIME_EXPIRED';
    }

    const rawElapsed = startedAtMs > 0 && now >= startedAtMs ? (now - startedAtMs) / 1000 : 0;
    const windowCap = expiresAtMs > startedAtMs ? (expiresAtMs - startedAtMs) / 1000 : rawElapsed;
    const timeTakenSeconds = startedAtMs > 0 ? Math.max(0, Math.min(windowCap, rawElapsed)) : 0;

    if (sealedKeysToken) {
      const bundle = unsealPayload<SealedTestBundle>(sealedKeysToken, 'examdesk-keys');
      if (bundle && bundle.testId === testId) {
        const evaluated = evaluateAttemptFromBundle({
          bundle,
          attemptId,
          studentUid: uid,
          studentProfileId: String(body?.studentProfileId || uid),
          studentUsername: String(body?.studentUsername || 'student'),
          studentName: String(body?.studentName || 'Student'),
          studentGroup: String(body?.studentGroup || 'General'),
          questionOrder: Array.isArray(body?.questionOrder) ? body.questionOrder.map(String) : [],
          answers:
            body?.answers && typeof body.answers === 'object' && !Array.isArray(body.answers)
              ? body.answers
              : {},
          submissionReason,
          violationCount: Number(body?.violationCount || 0),
          timeTakenSeconds,
        });
        const sealedBundle: SealedResultBundle = {
          attemptId,
          studentUid: uid,
          result: evaluated,
        };
        const sealedResultToken = sealPayload(sealedBundle, 'examdesk-result');
        res.json({
          status: 'evaluated',
          serverTimeMs: now,
          submissionReason,
          timeTakenSeconds: evaluated.timeTakenSeconds,
          result: sanitizeResultForStudent(evaluated),
          sealedResultToken,
        });
        return;
      }
    }

    res.json({
      status: 'pending_evaluation',
      serverTimeMs: now,
      submissionReason,
      timeTakenSeconds: Math.round(timeTakenSeconds),
    });
  });

  app.post('/api/exam/verify-result', requireAuth, (req: AuthedRequest, res: Response) => {
    const body = req.body as { attemptId?: string; sealedResultToken?: string };
    const attemptId = String(body?.attemptId || '').trim();
    const sealedResultToken = String(body?.sealedResultToken || '').trim();

    if (!attemptId || !sealedResultToken) {
      res.status(400).json({ error: 'Missing attemptId or sealedResultToken' });
      return;
    }

    const sealed = unsealPayload<SealedResultBundle>(sealedResultToken, 'examdesk-result');
    if (!sealed || sealed.attemptId !== attemptId) {
      res.status(400).json({ error: 'Invalid or corrupted result token' });
      return;
    }

    const isAdmin = isPrimaryAdminUser(req.user);
    if (!isAdmin && sealed.studentUid !== req.user!.uid) {
      res.status(403).json({ error: 'You are not authorized to access this result' });
      return;
    }

    const releaseMs = sealed.result.releaseAtIso
      ? new Date(sealed.result.releaseAtIso).getTime()
      : 0;
    const releaseReady =
      sealed.result.released &&
      (!sealed.result.releaseAtIso || !Number.isFinite(releaseMs) || releaseMs <= Date.now());
    const normalizedResult: ExamResult = {
      ...sealed.result,
      leaderboardPublished: Boolean(releaseReady && sealed.result.showLeaderboard),
    };

    res.json({
      result: isAdmin ? normalizedResult : sanitizeResultForStudent(normalizedResult),
    });
  });

  return app;
}
