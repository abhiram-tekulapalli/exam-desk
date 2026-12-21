import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import zlib from 'node:zlib';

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
const FIREBASE_PROJECT_ID =
  cleanEnv(process.env.FIREBASE_PROJECT_ID) ||
  cleanEnv(process.env.VITE_FIREBASE_PROJECT_ID) ||
  cleanEnv(process.env.GCLOUD_PROJECT) ||
  cleanEnv(process.env.GOOGLE_CLOUD_PROJECT) ||
  '';

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface VerifiedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

interface MarkingSettingsPayload {
  passingPercentage?: number;
  multipleSelectScoring?: 'all_or_nothing' | 'partial';
  floorAtZero?: boolean;
}

interface ResultSettingsPayload {
  displayResultsImmediately?: boolean;
  releaseAt?: string;
  showCorrectAnswers?: boolean;
  showExplanations?: boolean;
  showLeaderboard?: boolean;
}

interface SealedKeyItem {
  questionType: 'single_choice' | 'multiple_select' | 'true_false';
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
  markingSettings: MarkingSettingsPayload;
  resultSettings: ResultSettingsPayload;
  keys: Record<string, SealedKeyItem>;
}

interface QuestionBreakdownItem {
  questionId: string;
  questionText: string;
  questionType: 'single_choice' | 'multiple_select' | 'true_false';
  selectedOptions: string[];
  correctOptions?: string[];
  isCorrect: boolean;
  isUnanswered: boolean;
  marksAwarded: number;
  maxMarks: number;
  explanation?: string;
}

interface EvaluatedResultPayload {
  attemptId: string;
  testId: string;
  testTitle: string;
  testCategory: string;
  studentUid: string;
  studentProfileId: string;
  studentUsername: string;
  studentName: string;
  studentGroup: string;
  totalMarks: number;
  obtainedMarks: number;
  percentage: number;
  passed: boolean;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  accuracy: number;
  timeTakenSeconds: number;
  submissionReason: string;
  violationCount: number;
  questionBreakdown: QuestionBreakdownItem[];
  released: boolean;
  releaseAtIso: string;
  showLeaderboard: boolean;
  leaderboardPublished: boolean;
  showCorrectAnswers: boolean;
  showExplanations: boolean;
  evaluatedAt: string;
  createdAt: string;
}

interface SealedResultBundle {
  attemptId: string;
  studentUid: string;
  result: EvaluatedResultPayload;
}

class TokenVerifyError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

let cachedCerts: Record<string, string> | null = null;
let cachedCertsExpiresAt = 0;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_SECURETOKEN_CERTS_URL);
  if (!resp.ok) {
    throw new TokenVerifyError(
      `Unable to reach Google authentication servers (HTTP ${resp.status}). Please try again.`,
      503
    );
  }
  const certs = (await resp.json()) as Record<string, string>;
  let maxAgeSec = 3600;
  const cacheControl = resp.headers.get('cache-control') || '';
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) maxAgeSec = parsed;
  }
  cachedCerts = certs;
  cachedCertsExpiresAt = now + maxAgeSec * 1000;
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const json = Buffer.from(padded, 'base64').toString('utf8');
  return JSON.parse(json) as T;
}

async function verifyFirebaseIdToken(token: string): Promise<VerifiedUser> {
  if (!FIREBASE_PROJECT_ID) {
    throw new TokenVerifyError('Server Firebase project configuration is missing', 500);
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new TokenVerifyError('Invalid or expired authentication token (malformed JWT)', 401);
  }
  const [headerB64, payloadB64, signatureB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    throw new TokenVerifyError('Invalid or expired authentication token (decode failed)', 401);
  }

  if (header.alg !== 'RS256' || !header.kid || typeof header.kid !== 'string') {
    throw new TokenVerifyError('Invalid or expired authentication token (invalid header)', 401);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new TokenVerifyError(
      'Authentication session expired. Please refresh the page or sign in again.',
      401
    );
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new TokenVerifyError('Invalid or expired authentication token (future iat)', 401);
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    throw new TokenVerifyError('Invalid or expired authentication token (future auth_time)', 401);
  }
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new TokenVerifyError(
      `Server Firebase project ID mismatch (configured: "${FIREBASE_PROJECT_ID}", token audience: "${payload.aud || 'unknown'}"). Set FIREBASE_PROJECT_ID in your deployment environment variables to match your Firebase project ID and redeploy.`,
      500
    );
  }
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.iss !== expectedIssuer) {
    throw new TokenVerifyError(
      `Server Firebase project ID mismatch (expected issuer "${expectedIssuer}", got "${payload.iss || 'unknown'}").`,
      500
    );
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new TokenVerifyError('Invalid or expired authentication token (missing subject)', 401);
  }

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new TokenVerifyError(
      'Invalid or expired authentication token (unknown signing key)',
      401
    );
  }

  const sigPadded = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
  const signatureBuf = Buffer.from(sigPadded, 'base64');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const validSig = verifier.verify(certPem, signatureBuf);
  if (!validSig) {
    throw new TokenVerifyError('Invalid or expired authentication token (invalid signature)', 401);
  }

  return {
    uid: payload.sub,
    email: payload.email || null,
    emailVerified: Boolean(payload.email_verified),
  };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const maybeBody = (req as IncomingMessage & { body?: unknown }).body;
  if (maybeBody && typeof maybeBody === 'object' && !Buffer.isBuffer(maybeBody)) {
    return maybeBody as Record<string, unknown>;
  }
  if (typeof maybeBody === 'string') {
    try {
      return JSON.parse(maybeBody) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        resolve({});
      }
    });
    req.on('error', reject);
  });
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
}): EvaluatedResultPayload {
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

function sanitizeResultForStudent(result: EvaluatedResultPayload): EvaluatedResultPayload {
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

async function verifyBearerUser(req: IncomingMessage): Promise<VerifiedUser | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  return verifyFirebaseIdToken(token);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const method = (req.method || 'GET').toUpperCase();
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';

    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        serverTimeMs: Date.now(),
        runtime: 'vercel-serverless',
        signingSecretConfigured: SIGNING_SECRET_CONFIGURED,
        firebaseProjectIdConfigured: Boolean(FIREBASE_PROJECT_ID),
      });
      return;
    }

    if (pathname === '/api/time' && method === 'GET') {
      const now = Date.now();
      sendJson(res, 200, { serverTimeMs: now, iso: new Date(now).toISOString() });
      return;
    }

    let user: VerifiedUser | null = null;
    try {
      user = await verifyBearerUser(req);
    } catch (err) {
      if (err instanceof TokenVerifyError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn('verifyFirebaseIdToken unexpected error:', errMsg);
      sendJson(res, 401, { error: `Authentication verification failed: ${errMsg}` });
      return;
    }
    if (!user) {
      sendJson(res, 401, { error: 'Missing Authorization Bearer token' });
      return;
    }

    const isPrimaryAdmin =
      user.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL && user.emailVerified === true;

    if (pathname === '/api/admin/seal-keys' && method === 'POST') {
      if (!isPrimaryAdmin) {
        sendJson(res, 403, { error: 'Administrator privileges required' });
        return;
      }
      const body = await readJsonBody(req);
      const testId = String(body.testId || '').trim();
      const rawKeys = body.keys;
      if (!testId || !rawKeys || typeof rawKeys !== 'object' || Array.isArray(rawKeys)) {
        sendJson(res, 400, { error: 'Invalid seal-keys payload' });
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
            ? (body.markingSettings as MarkingSettingsPayload)
            : {},
        resultSettings:
          body.resultSettings && typeof body.resultSettings === 'object'
            ? (body.resultSettings as ResultSettingsPayload)
            : {},
        keys: rawKeys as Record<string, SealedKeyItem>,
      };
      const sealedKeysToken = sealPayload(bundle, 'examdesk-keys');
      sendJson(res, 200, { sealedKeysToken });
      return;
    }

    if (pathname === '/api/exam/verify-access-code' && method === 'POST') {
      const body = await readJsonBody(req);
      const testId = String(body.testId || '').trim();
      const accessCode = String(body.accessCode || '').trim();
      const expectedHash = String(body.expectedHash || '').trim();

      if (!testId || !accessCode) {
        sendJson(res, 400, { valid: false, error: 'Access code is required' });
        return;
      }
      if (expectedHash) {
        const computed = crypto.createHash('sha256').update(`${testId}:${accessCode}`).digest('hex');
        sendJson(res, 200, { valid: safeEqualHex(computed, expectedHash) });
        return;
      }
      sendJson(res, 200, { valid: false });
      return;
    }

    if (pathname === '/api/exam/start' && method === 'POST') {
      const body = await readJsonBody(req);
      const attemptId = String(body.attemptId || '').trim();
      const testId = String(body.testId || '').trim();
      const durationMinutes = Number(body.durationMinutes || 0);
      const endTimeIso = String(body.endTimeIso || '').trim();

      if (!attemptId || !testId || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
        sendJson(res, 400, { error: 'Invalid start attempt payload' });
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

      const timerSignature = signHmac(
        buildTimerTokenPayload(attemptId, testId, user.uid, startedAtMs, expiresAtMs)
      );
      sendJson(res, 200, {
        startedAtMs,
        expiresAtMs,
        serverTimeMs: startedAtMs,
        timerSignature,
      });
      return;
    }

    if (pathname === '/api/exam/validate-time' && method === 'POST') {
      const body = await readJsonBody(req);
      const attemptId = String(body.attemptId || '').trim();
      const testId = String(body.testId || '').trim();
      const startedAtMs = Number(body.startedAtMs);
      const expiresAtMs = Number(body.expiresAtMs);
      const timerSignature = String(body.timerSignature || '').trim();

      if (
        !attemptId ||
        !testId ||
        !Number.isFinite(startedAtMs) ||
        !Number.isFinite(expiresAtMs) ||
        startedAtMs <= 0 ||
        expiresAtMs < startedAtMs
      ) {
        sendJson(res, 400, { error: 'Invalid timer validation payload' });
        return;
      }

      const expectedSig = signHmac(
        buildTimerTokenPayload(attemptId, testId, user.uid, startedAtMs, expiresAtMs)
      );
      if (!safeEqualHex(timerSignature, expectedSig)) {
        sendJson(res, 403, { error: 'Invalid timer signature' });
        return;
      }

      const now = Date.now();
      sendJson(res, 200, {
        valid: true,
        serverTimeMs: now,
        remainingMs: Math.max(0, expiresAtMs - now),
        expired: now >= expiresAtMs,
      });
      return;
    }

    if (pathname === '/api/exam/submit' && method === 'POST') {
      const body = await readJsonBody(req);
      const attemptId = String(body.attemptId || '').trim();
      const testId = String(body.testId || '').trim();
      const rawStarted = Number(body.startedAtMs);
      const rawExpires = Number(body.expiresAtMs);
      const startedAtMs = Number.isFinite(rawStarted) ? rawStarted : 0;
      const expiresAtMs = Number.isFinite(rawExpires) ? rawExpires : 0;
      const timerSignature = String(body.timerSignature || '').trim();
      const sealedKeysToken = String(body.sealedKeysToken || '').trim();

      if (!attemptId || !testId) {
        sendJson(res, 400, { error: 'Missing attemptId or testId' });
        return;
      }

      const expectedSig = signHmac(
        buildTimerTokenPayload(attemptId, testId, user.uid, startedAtMs, expiresAtMs)
      );
      const signatureValid = safeEqualHex(timerSignature, expectedSig);
      const now = Date.now();

      let submissionReason = String(body.submissionReason || 'MANUAL');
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
            studentUid: user.uid,
            studentProfileId: String(body.studentProfileId || user.uid),
            studentUsername: String(body.studentUsername || 'student'),
            studentName: String(body.studentName || 'Student'),
            studentGroup: String(body.studentGroup || 'General'),
            questionOrder: Array.isArray(body.questionOrder) ? body.questionOrder.map(String) : [],
            answers:
              body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers)
                ? (body.answers as Record<string, string[]>)
                : {},
            submissionReason,
            violationCount: Number(body.violationCount || 0),
            timeTakenSeconds,
          });
          const sealedBundle: SealedResultBundle = {
            attemptId,
            studentUid: user.uid,
            result: evaluated,
          };
          const sealedResultToken = sealPayload(sealedBundle, 'examdesk-result');
          sendJson(res, 200, {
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

      sendJson(res, 200, {
        status: 'pending_evaluation',
        serverTimeMs: now,
        submissionReason,
        timeTakenSeconds: Math.round(timeTakenSeconds),
      });
      return;
    }

    if (pathname === '/api/exam/verify-result' && method === 'POST') {
      const body = await readJsonBody(req);
      const attemptId = String(body.attemptId || '').trim();
      const sealedResultToken = String(body.sealedResultToken || '').trim();
      if (!attemptId || !sealedResultToken) {
        sendJson(res, 400, { error: 'Missing attemptId or sealedResultToken' });
        return;
      }

      const sealed = unsealPayload<SealedResultBundle>(sealedResultToken, 'examdesk-result');
      if (!sealed || sealed.attemptId !== attemptId) {
        sendJson(res, 400, { error: 'Invalid or corrupted result token' });
        return;
      }
      if (!isPrimaryAdmin && sealed.studentUid !== user.uid) {
        sendJson(res, 403, { error: 'You are not authorized to access this result' });
        return;
      }

      const releaseMs = sealed.result.releaseAtIso
        ? new Date(sealed.result.releaseAtIso).getTime()
        : 0;
      const releaseReady =
        sealed.result.released &&
        (!sealed.result.releaseAtIso || !Number.isFinite(releaseMs) || releaseMs <= Date.now());
      const normalizedResult: EvaluatedResultPayload = {
        ...sealed.result,
        leaderboardPublished: Boolean(releaseReady && sealed.result.showLeaderboard),
      };

      sendJson(res, 200, {
        result: isPrimaryAdmin ? normalizedResult : sanitizeResultForStudent(normalizedResult),
      });
      return;
    }

    sendJson(res, 404, { error: 'API route not found' });
  } catch (err) {
    console.error('API invocation error:', err);
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Internal server error',
    });
  }
}
