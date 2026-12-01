import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({
  prompt: 'select_account',
});

let isSigningIn = false;
// Token cached strictly in memory (never localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

async function verifySessionWithServer(
  user: User
): Promise<
  | { status: 'authorized'; email: string; readOnlyMode: boolean }
  | { status: 'unauthorized' }
  | { status: 'error'; error: string }
> {
  const attempt = async (forceRefresh: boolean) => {
    const idToken = await user.getIdToken(forceRefresh);
    return fetch('/api/auth/session', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
  };

  try {
    let res = await attempt(false);
    if (res.status === 401) {
      res = await attempt(true);
    }

    const payload = (await res.json().catch(() => ({}))) as {
      authorized?: boolean;
      email?: string;
      readOnlyMode?: boolean;
      error?: string;
    };

    if (res.ok && payload.authorized === true) {
      return {
        status: 'authorized',
        email: payload.email ?? user.email ?? '',
        readOnlyMode: payload.readOnlyMode !== false,
      };
    }

    if (res.status === 403 || res.status === 401) {
      return { status: 'unauthorized' };
    }

    return {
      status: 'error',
      error:
        payload.error ||
        'Não foi possível validar sua sessão no servidor. Tente novamente.',
    };
  } catch {
    return {
      status: 'error',
      error:
        'Falha de conexão ao validar sua sessão no servidor. Tente novamente.',
    };
  }
}

export const subscribeAppAuth = (callbacks: {
  onAuthorized: (
    user: User,
    workspaceToken: string | null,
    meta?: { serverReadOnlyMode: boolean }
  ) => void;
  onUnauthorized: (rejectedEmail: string) => void;
  onUnauthenticated: () => void;
  onAuthError?: (message: string) => void;
}) => {
  let checkSeq = 0;

  return onAuthStateChanged(auth, async (user: User | null) => {
    const seq = ++checkSeq;
    if (!user) {
      if (!isSigningIn) {
        cachedAccessToken = null;
        callbacks.onUnauthenticated();
      }
      return;
    }

    const verification = await verifySessionWithServer(user);
    if (seq !== checkSeq) return;

    if (verification.status === 'authorized') {
      callbacks.onAuthorized(user, cachedAccessToken, {
        serverReadOnlyMode: verification.readOnlyMode,
      });
      return;
    }

    if (verification.status === 'unauthorized') {
      const rejected = user.email ?? '';
      cachedAccessToken = null;
      await auth.signOut().catch(() => {});
      callbacks.onUnauthorized(rejected);
      return;
    }

    cachedAccessToken = null;
    callbacks.onAuthError?.(verification.error);
    callbacks.onUnauthenticated();
  });
};

export const signInAppWithGoogle = async (): Promise<
  | {
      authorized: true;
      user: User;
      accessToken: string | null;
      serverReadOnlyMode: boolean;
    }
  | { authorized: false; rejectedEmail: string; error?: string }
> => {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const email = result.user.email ?? '';

    const verification = await verifySessionWithServer(result.user);
    if (verification.status !== 'authorized') {
      cachedAccessToken = null;
      await auth.signOut().catch(() => {});
      return {
        authorized: false,
        rejectedEmail: verification.status === 'unauthorized' ? email : '',
        error: verification.status === 'error' ? verification.error : undefined,
      };
    }

    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedAccessToken = credential?.accessToken ?? null;
    return {
      authorized: true,
      user: result.user,
      accessToken: cachedAccessToken,
      serverReadOnlyMode: verification.readOnlyMode,
    };
  } finally {
    isSigningIn = false;
  }
};

export const signInWithGoogleWorkspace = async (): Promise<{
  user: User;
  accessToken: string;
}> => {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const verification = await verifySessionWithServer(result.user);
    if (verification.status !== 'authorized') {
      cachedAccessToken = null;
      await auth.signOut().catch(() => {});
      throw new Error(
        verification.status === 'error'
          ? verification.error
          : 'Esta conta Google não está autorizada a acessar o Barreto Flow.'
      );
    }
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Não foi possível obter a permissão de acesso ao Google Workspace.'
      );
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getWorkspaceAccessToken = (): string | null => {
  return cachedAccessToken;
};

export const getFirebaseIdToken = async (
  forceRefresh = false
): Promise<string | null> => {
  const user = auth.currentUser;
  if (!user) return null;
  return await user.getIdToken(forceRefresh);
};

export const revokeGoogleOAuthToken = async (
  accessToken: string | null | undefined
): Promise<boolean> => {
  const token = String(accessToken ?? '').trim();
  if (!token) return false;
  try {
    const res = await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    });
    return res.ok;
  } catch {
    return false;
  }
};

export const signOutGoogleWorkspace = async (): Promise<void> => {
  const tokenToRevoke = cachedAccessToken;
  cachedAccessToken = null;
  await Promise.allSettled([
    revokeGoogleOAuthToken(tokenToRevoke),
    auth.signOut(),
  ]);
};
