import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

const PRIMARY_ADMIN_EMAIL = 'abhiramtekulapalli@gmail.com';
const IS_VERCEL = process.env.VERCEL === '1';
const SIGNING_SECRET_CONFIGURED = Boolean(process.env.EXAMDESK_SIGNING_SECRET);
if (IS_VERCEL && !SIGNING_SECRET_CONFIGURED) {
  console.warn(
    'EXAMDESK_SIGNING_SECRET is not set. Set it in Vercel Project Settings → Environment Variables so HMAC timer signatures remain valid across serverless cold starts.'
  );
}
const SIGNING_SECRET =
  process.env.EXAMDESK_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function cleanEnv(value: string | undefined): string {
  return (value || '').trim().replace(/^['"]|['"]$/g, '');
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

interface RegisteredTestKeyItem {
  questionType: QuestionType;
  marks: number;
  negativeMarks: number;
  correctOptions: string[];
  explanation: string;
  questionText?: string;
}

interface RegisteredTestPayload {
  testId: string;
  title: string;
  category: string;
  accessCode: string;
  accessCodeHash: string;
  requireAccessCode: boolean;
  durationMinutes: number;
  passingPercentage: number;
  markingSettings: MarkingSettings;
  resultSettings: ResultSettings;
  keys: Record<string, RegisteredTestKeyItem>;
}

const testRegistry = new Map<string, RegisteredTestPayload>();
const evaluatedResultCache = new Map<string, ExamResult>();
const pendingAdminCommitQueue = new Map<string, ExamResult>();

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

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Unauthenticated' });
    return;
  }
  const isPrimaryAdmin =
    req.user.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL && req.user.emailVerified === true;
  if (!isPrimaryAdmin) {
    res.status(403).json({ error: 'Administrator privileges required' });
    return;
  }
  next();
}

function evaluateAttemptOnServer(params: {
  registered: RegisteredTestPayload;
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
    registered,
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

  const qIds = questionOrder.length > 0 ? questionOrder : Object.keys(registered.keys);

  for (const qId of qIds) {
    const keyItem = registered.keys[qId];
    if (!keyItem) continue;

    const maxMarks = Number(keyItem.marks) || 0;
    const negMarks = Number(keyItem.negativeMarks) || 0;
    totalMarks += maxMarks;

    const rawSelected = Array.isArray(answers[qId]) ? answers[qId] : [];
    const selected = Array.from(new Set(rawSelected.map((s) => String(s).trim().toUpperCase()))).sort();
    const correct = Array.from(
      new Set((keyItem.correctOptions || []).map((s) => String(s).trim().toUpperCase()))
    ).sort();

    const isUnanswered = selected.length === 0;
    let isCorrect = false;
    let marksAwarded = 0;

    if (isUnanswered) {
      unansweredCount += 1;
      marksAwarded = 0;
    } else if (keyItem.questionType === 'multiple_select') {
      const exactMatch =
        selected.length === correct.length && selected.every((v, idx) => v === correct[idx]);
      if (exactMatch) {
        isCorrect = true;
        correctCount += 1;
        marksAwarded = maxMarks;
      } else if (registered.markingSettings?.multipleSelectScoring === 'partial') {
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

  if (registered.markingSettings?.floorAtZero && obtainedMarks < 0) {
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
    registered.markingSettings?.passingPercentage ?? registered.passingPercentage ?? 40
  );
  const passed = percentage >= passingPct;

  const nowIso = new Date().toISOString();
  const releaseAtIso = registered.resultSettings?.releaseAt || '';
  const releaseAtPassed =
    !releaseAtIso || new Date(releaseAtIso).getTime() <= Date.now();
  const released = Boolean(registered.resultSettings?.displayResultsImmediately);

  return {
    attemptId,
    testId: registered.testId,
    testTitle: registered.title,
    testCategory: registered.category,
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
    violationCount,
    questionBreakdown: breakdown,
    released,
    releaseAtIso,
    showLeaderboard: Boolean(registered.resultSettings?.showLeaderboard),
    leaderboardPublished:
      released && releaseAtPassed && Boolean(registered.resultSettings?.showLeaderboard),
    showCorrectAnswers: Boolean(registered.resultSettings?.showCorrectAnswers),
    showExplanations: Boolean(registered.resultSettings?.showExplanations),
    evaluatedAt: nowIso,
    createdAt: nowIso,
  };
}

function sanitizeResultForStudent(result: ExamResult): ExamResult {
  const releaseReady =
    result.released &&
    (!result.releaseAtIso || new Date(result.releaseAtIso).getTime() <= Date.now());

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
    };
  }

  return {
    ...result,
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
      runtime: IS_VERCEL ? 'vercel-serverless' : 'node',
      signingSecretConfigured: SIGNING_SECRET_CONFIGURED,
    });
  });

  app.get('/api/time', (_req, res) => {
    const now = Date.now();
    res.json({ serverTimeMs: now, iso: new Date(now).toISOString() });
  });

  app.post('/api/admin/tests/sync-keys', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    if (IS_VERCEL) {
      res.json({ synced: 0, stateless: true });
      return;
    }
    const body = req.body as { tests?: RegisteredTestPayload[] };
    if (!Array.isArray(body?.tests)) {
      res.status(400).json({ error: 'tests array is required' });
      return;
    }
    let count = 0;
    for (const item of body.tests) {
      if (item && typeof item.testId === 'string' && item.keys && typeof item.keys === 'object') {
        testRegistry.set(item.testId, item);
        count += 1;
      }
    }
    res.json({ synced: count });
  });

  app.get('/api/admin/pending-evaluations', requireAuth, requireAdmin, (_req: AuthedRequest, res: Response) => {
    if (IS_VERCEL) {
      res.json({ items: [], stateless: true });
      return;
    }
    res.json({ items: Array.from(pendingAdminCommitQueue.values()) });
  });

  app.post('/api/admin/pending-evaluations/ack', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
    if (IS_VERCEL) {
      res.json({ ok: true, stateless: true });
      return;
    }
    const body = req.body as { attemptIds?: string[] };
    if (Array.isArray(body?.attemptIds)) {
      for (const id of body.attemptIds) {
        pendingAdminCommitQueue.delete(String(id));
      }
    }
    res.json({ ok: true });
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

    const registered = testRegistry.get(testId);
    if (registered && registered.requireAccessCode && registered.accessCode) {
      const a = Buffer.from(accessCode);
      const b = Buffer.from(registered.accessCode.trim());
      const valid = a.length === b.length && crypto.timingSafeEqual(a, b);
      res.json({ valid });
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
    };

    const attemptId = String(body?.attemptId || '').trim();
    const testId = String(body?.testId || '').trim();
    const rawStarted = Number(body?.startedAtMs);
    const rawExpires = Number(body?.expiresAtMs);
    const startedAtMs = Number.isFinite(rawStarted) ? rawStarted : 0;
    const expiresAtMs = Number.isFinite(rawExpires) ? rawExpires : 0;
    const timerSignature = String(body?.timerSignature || '').trim();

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

    const timeTakenSeconds =
      startedAtMs > 0 && expiresAtMs >= startedAtMs
        ? Math.max(0, Math.min((expiresAtMs - startedAtMs) / 1000, (now - startedAtMs) / 1000))
        : 0;

    const registered = IS_VERCEL ? undefined : testRegistry.get(testId);
    if (!registered) {
      res.json({
        status: 'pending_evaluation',
        serverTimeMs: now,
        submissionReason,
        timeTakenSeconds: Math.round(timeTakenSeconds),
      });
      return;
    }

    const evaluated = evaluateAttemptOnServer({
      registered,
      attemptId,
      studentUid: uid,
      studentProfileId: String(body?.studentProfileId || uid),
      studentUsername: String(body?.studentUsername || 'student'),
      studentName: String(body?.studentName || 'Student'),
      studentGroup: String(body?.studentGroup || ''),
      questionOrder: Array.isArray(body?.questionOrder) ? body.questionOrder : [],
      answers: body?.answers && typeof body.answers === 'object' ? body.answers : {},
      submissionReason,
      violationCount: Number(body?.violationCount || 0),
      timeTakenSeconds,
    });

    evaluatedResultCache.set(`${uid}:${attemptId}`, evaluated);
    pendingAdminCommitQueue.set(attemptId, evaluated);

    res.json({
      status: 'evaluated',
      serverTimeMs: now,
      result: sanitizeResultForStudent(evaluated),
    });
  });

  app.get('/api/exam/result/:attemptId', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.uid;
    const attemptId = String(req.params.attemptId || '').trim();
    const cached = evaluatedResultCache.get(`${uid}:${attemptId}`);
    if (!cached) {
      res.status(404).json({ error: 'Result not in active server evaluation cache' });
      return;
    }
    res.json({ result: sanitizeResultForStudent(cached) });
  });

  return app;
}
