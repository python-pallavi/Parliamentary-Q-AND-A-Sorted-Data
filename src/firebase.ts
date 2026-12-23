import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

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
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function getFriendlyFirestoreMessage(
  error: unknown,
  fallback = 'Something went wrong while saving. Please try again.',
): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  let inner = raw;

  // Unwrap structured FirestoreErrorInfo JSON so raw authInfo/operationType/path never appear in UI
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        inner = parsed.error;
      }
    } catch {
      inner = raw;
    }
  }

  const lower = inner.toLowerCase();
  if (lower.includes('sign in')) {
    return 'Please sign in with Google to save stories and notes.';
  }
  if (lower.includes('permission') || lower.includes('insufficient')) {
    if (!auth.currentUser) {
      return 'Please sign in with Google to save stories and notes.';
    }
    return "Couldn't save your changes. Please sign out, sign back in, and try again.";
  }
  if (lower.includes('unauthenticated')) {
    return 'Your session expired. Please sign in with Google again.';
  }
  if (lower.includes('quota') || lower.includes('resource-exhausted')) {
    return 'Daily database limit reached. Please try again later.';
  }
  if (lower.includes('offline') || lower.includes('unavailable') || lower.includes('network')) {
    return 'Connection lost. Please check your internet and try again.';
  }
  if (raw.includes('authInfo') || raw.includes('operationType')) {
    return fallback;
  }
  return inner.length > 0 && inner.length <= 140 ? inner : fallback;
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
}

// Run startup connectivity probe once
void testConnection();
