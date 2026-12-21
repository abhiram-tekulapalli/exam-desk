import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
}

// Optional local-only fallback for AI Studio preview (gitignored so it is never pushed to GitHub).
// On Vercel/external builds, config comes strictly from VITE_FIREBASE_* environment variables.
const localConfigModules = import.meta.glob('../../firebase-applet-config.json', {
  eager: true,
  import: 'default',
}) as Record<string, Partial<FirebaseClientConfig>>;
const localConfig: Partial<FirebaseClientConfig> =
  Object.values(localConfigModules)[0] || {};

const cleanEnv = (v?: string): string => (v || '').trim().replace(/^['"]|['"]$/g, '');

export const firebaseConfig: FirebaseClientConfig = {
  apiKey: cleanEnv(import.meta.env.VITE_FIREBASE_API_KEY) || localConfig.apiKey || '',
  authDomain: cleanEnv(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN) || localConfig.authDomain || '',
  projectId: cleanEnv(import.meta.env.VITE_FIREBASE_PROJECT_ID) || localConfig.projectId || '',
  storageBucket: cleanEnv(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET) || localConfig.storageBucket || '',
  messagingSenderId:
    cleanEnv(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID) || localConfig.messagingSenderId || '',
  appId: cleanEnv(import.meta.env.VITE_FIREBASE_APP_ID) || localConfig.appId || '',
  firestoreDatabaseId:
    cleanEnv(import.meta.env.VITE_FIREBASE_DATABASE_ID) || localConfig.firestoreDatabaseId || undefined,
};

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  console.error(
    'Firebase configuration is incomplete. Ensure VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_STORAGE_BUCKET, VITE_FIREBASE_MESSAGING_SENDER_ID, VITE_FIREBASE_APP_ID, and VITE_FIREBASE_DATABASE_ID are set and redeploy.'
  );
}

const app = getApps().some((a) => a.name === '[DEFAULT]')
  ? getApp()
  : initializeApp(firebaseConfig);

export const db = firebaseConfig.firestoreDatabaseId
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);
export const storage = getStorage(app);

let provisionerAuthInstance: Auth | null = null;

/**
 * Secondary Firebase App instance used strictly by the Admin when creating
 * student Auth accounts so the Admin's own session is never replaced.
 */
export function getProvisionerAuth(): Auth {
  if (provisionerAuthInstance) return provisionerAuthInstance;
  const existing = getApps().find((a) => a.name === 'studentProvisioner');
  const secondaryApp = existing || initializeApp(firebaseConfig, 'studentProvisioner');
  provisionerAuthInstance = getAuth(secondaryApp);
  return provisionerAuthInstance;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore connection check failed: client is offline.');
    }
  }
}

void testConnection();
