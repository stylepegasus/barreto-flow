import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { AmbienteTeste } from '../flow/contrato.ts';
import type { Permissao, Usuario } from '../flow/dominio.ts';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Entrar no sistema só pede a identidade. Acesso a planilha, Drive e agenda é
// pedido à parte, por quem usa a conexão manual em Configurações.
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

const workspaceProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  workspaceProvider.addScope(scope);
}
workspaceProvider.setCustomParameters({ prompt: 'select_account' });

export interface Sessao {
  usuario: Usuario;
  permissoes: Permissao[];
  painelLigado: boolean;
  readOnlyMode: boolean;
  /** Preenchido só no ambiente de teste. */
  teste: AmbienteTeste | null;
}

/** Só no servidor de desenvolvimento: /?demo=laura entra como pessoa fictícia. */
const demoId = import.meta.env.DEV
  ? new URLSearchParams(window.location.search).get('demo')
  : null;

let isSigningIn = false;
// Token cached strictly in memory (never localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

type Verificacao =
  | { status: 'authorized'; sessao: Sessao }
  | { status: 'unauthorized'; error?: string }
  | { status: 'error'; error: string };

async function verifySessionWithServer(
  getToken: (forceRefresh: boolean) => Promise<string>
): Promise<Verificacao> {
  const attempt = async (forceRefresh: boolean) => {
    const idToken = await getToken(forceRefresh);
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

    const payload = (await res.json().catch(() => ({}))) as Partial<Sessao> & {
      authorized?: boolean;
      error?: string;
    };

    if (res.ok && payload.authorized === true && payload.usuario) {
      return {
        status: 'authorized',
        sessao: {
          usuario: payload.usuario,
          permissoes: payload.permissoes ?? [],
          painelLigado: payload.painelLigado === true,
          readOnlyMode: payload.readOnlyMode !== false,
          teste: payload.teste ?? null,
        },
      };
    }

    if (res.status === 403) {
      return { status: 'unauthorized', error: payload.error };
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

let reconferir: ((user: User | null) => Promise<void>) | null = null;

export const subscribeAppAuth = (callbacks: {
  onAuthorized: (sessao: Sessao) => void;
  onUnauthorized: (rejectedEmail: string, error?: string) => void;
  onUnauthenticated: () => void;
  onAuthError: (message: string) => void;
}): (() => void) => {
  if (demoId) {
    void verifySessionWithServer(async () => `demo:${demoId}`).then((v) =>
      v.status === 'authorized'
        ? callbacks.onAuthorized(v.sessao)
        : callbacks.onAuthError(v.error ?? 'Demonstração indisponível.')
    );
    return () => undefined;
  }

  let checkSeq = 0;

  const aoMudar = async (user: User | null) => {
    const seq = ++checkSeq;
    if (!user) {
      if (!isSigningIn) {
        cachedAccessToken = null;
        callbacks.onUnauthenticated();
      }
      return;
    }

    const verification = await verifySessionWithServer((f) => user.getIdToken(f));
    if (seq !== checkSeq) return;

    if (verification.status === 'authorized') {
      callbacks.onAuthorized(verification.sessao);
      return;
    }

    if (verification.status === 'unauthorized') {
      const rejected = user.email ?? '';
      cachedAccessToken = null;
      await auth.signOut().catch(() => {});
      callbacks.onUnauthorized(rejected, verification.error);
      return;
    }

    // Servidor fora do ar não derruba o login: a tela mostra o erro e tenta de novo.
    callbacks.onAuthError(verification.error);
  };
  reconferir = aoMudar;
  return onAuthStateChanged(auth, aoMudar);
};

/** Abre o login. O resultado chega por subscribeAppAuth. */
export const signInAppWithGoogle = async (): Promise<void> => {
  // Já conectado, mas o servidor não tinha respondido: confere de novo, sem outra
  // janela. O Firebase não avisa quando a mesma conta entra duas vezes.
  const user = auth.currentUser ?? (await signInWithPopup(auth, provider)).user;
  await reconferir?.(user);
};

export const signInWithGoogleWorkspace = async (): Promise<{
  user: User;
  accessToken: string;
}> => {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, workspaceProvider);
    const verification = await verifySessionWithServer((f) =>
      result.user.getIdToken(f)
    );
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
  if (demoId) return `demo:${demoId}`;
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
