import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

function cleanEnv(value: string | undefined): string {
  return (value || '').trim().replace(/^['"]|['"]$/g, '');
}

const PRIMARY_ADMIN_EMAIL = 'abhiramtekulapalli@gmail.com';
const SIGNING_SECRET_CONFIGURED = Boolean(cleanEnv(process.env.EXAMDESK_SIGNING_SECRET));
const SIGNING_SECRET =
  cleanEnv(process.env.EXAMDESK_SIGNING_SECRET) || crypto.randomBytes(32).toString('hex');
const FIREBASE_PROJECT_ID =
  cleanEnv(process.env.FIREBASE_PROJECT_ID) ||
  cleanEnv(process.env.VITE_FIREBASE_PROJECT_ID) ||
  cleanEnv(process.env.GCLOUD_PROJECT) ||
  cleanEnv(process.env.GOOGLE_CLOUD_PROJECT) ||
  '';

interface VerifiedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

let cachedVerifyIdToken: ((token: string) => Promise<{
  uid: string;
  email?: string;
  email_verified?: boolean;
}>) | null = null;

async function getVerifyIdToken() {
  if (cachedVerifyIdToken) return cachedVerifyIdToken;
  const { getApp, getApps, initializeApp } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  if (!FIREBASE_PROJECT_ID && getApps().length === 0) {
    throw Object.assign(new Error('Server Firebase project ID is not configured'), {
      isConfigError: true,
    });
  }
  const adminApp = getApps().length
    ? getApp()
    : initializeApp({ projectId: FIREBASE_PROJECT_ID });
  const auth = getAuth(adminApp);
  cachedVerifyIdToken = (token: string) => auth.verifyIdToken(token);
  return cachedVerifyIdToken;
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

function buildTimerTokenPayload(
  attemptId: string,
  testId: string,
  uid: string,
  startedAtMs: number,
  expiresAtMs: number
): string {
  return `${attemptId}|${testId}|${uid}|${startedAtMs}|${expiresAtMs}`;
}

async function verifyBearerUser(req: IncomingMessage): Promise<VerifiedUser | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const verify = await getVerifyIdToken();
  const decoded = await verify(token);
  return {
    uid: decoded.uid,
    email: decoded.email || null,
    emailVerified: Boolean(decoded.email_verified),
  };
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
      if (err && typeof err === 'object' && 'isConfigError' in err) {
        sendJson(res, 500, { error: 'Server Firebase project configuration is missing' });
        return;
      }
      const errCode =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
      const errMsg = err instanceof Error ? err.message : String(err);
      console.warn('verifyIdToken failed:', errCode, errMsg);

      if (errMsg.includes('incorrect "aud"') || errMsg.includes('incorrect "iss"')) {
        sendJson(res, 500, {
          error: `Server Firebase project ID mismatch (configured: "${FIREBASE_PROJECT_ID || 'unset'}"). Set FIREBASE_PROJECT_ID in your deployment environment variables to match your Firebase project ID and redeploy.`,
        });
        return;
      }
      if (
        errCode === 'auth/id-token-expired' ||
        errMsg.toLowerCase().includes('expired')
      ) {
        sendJson(res, 401, {
          error: 'Authentication session expired. Please refresh the page or sign in again.',
        });
        return;
      }
      if (
        errMsg.includes('Error fetching public keys') ||
        errMsg.includes('ENOTFOUND') ||
        errMsg.includes('ETIMEDOUT')
      ) {
        sendJson(res, 503, {
          error: 'Unable to reach Google authentication servers to verify your session. Please try again.',
        });
        return;
      }
      sendJson(res, 401, { error: 'Invalid or expired authentication token' });
      return;
    }
    if (!user) {
      sendJson(res, 401, { error: 'Missing Authorization Bearer token' });
      return;
    }

    const isPrimaryAdmin =
      user.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL && user.emailVerified === true;

    if (pathname === '/api/admin/tests/sync-keys' && method === 'POST') {
      if (!isPrimaryAdmin) {
        sendJson(res, 403, { error: 'Administrator privileges required' });
        return;
      }
      sendJson(res, 200, { synced: 0, stateless: true });
      return;
    }

    if (pathname === '/api/admin/pending-evaluations' && method === 'GET') {
      if (!isPrimaryAdmin) {
        sendJson(res, 403, { error: 'Administrator privileges required' });
        return;
      }
      sendJson(res, 200, { items: [], stateless: true });
      return;
    }

    if (pathname === '/api/admin/pending-evaluations/ack' && method === 'POST') {
      if (!isPrimaryAdmin) {
        sendJson(res, 403, { error: 'Administrator privileges required' });
        return;
      }
      sendJson(res, 200, { ok: true, stateless: true });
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

      const timeTakenSeconds =
        startedAtMs > 0 && expiresAtMs >= startedAtMs
          ? Math.max(0, Math.min((expiresAtMs - startedAtMs) / 1000, (now - startedAtMs) / 1000))
          : 0;

      sendJson(res, 200, {
        status: 'pending_evaluation',
        serverTimeMs: now,
        submissionReason,
        timeTakenSeconds: Math.round(timeTakenSeconds),
      });
      return;
    }

    if (pathname.startsWith('/api/exam/result/') && method === 'GET') {
      sendJson(res, 404, { error: 'Result is stored in Firestore after administrator evaluation' });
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
