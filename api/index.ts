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

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface VerifiedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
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
