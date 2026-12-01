import { redactSensitiveTokens } from './assistantContext.ts';

const FIREBASE_AUTH_ERROR_MAP: Record<string, string> = {
  'auth/popup-closed-by-user': 'Login cancelado antes da conclusão.',
  'auth/cancelled-popup-request': 'Login cancelado antes da conclusão.',
  'auth/popup-blocked':
    'O navegador bloqueou a janela de login do Google. Libere popups para este site e tente novamente.',
  'auth/network-request-failed':
    'Falha de conexão com o serviço de autenticação. Verifique sua internet e tente novamente.',
  'auth/too-many-requests':
    'Muitas tentativas em sequência. Aguarde alguns instantes antes de tentar novamente.',
  'auth/unauthorized-domain':
    'Este domínio não está autorizado para login Google. Contate o administrador do Barreto Flow.',
  'auth/user-disabled': 'Esta conta está desativada para acesso.',
};

const TECHNICAL_ERROR_PATTERNS =
  /\b(?:firebase:\s*error|typeerror|referenceerror|syntaxerror|econnrefused|etimedout|enotfound|stack|at\s+\w+\s+\(|gapi|oauth2|googleapis\.com|script\.google\.com|zapsign_api_token|gemini_api_key|apps_script_secret)\b/i;

/**
 * Converts unknown runtime / Firebase / HTTP errors into safe, concise PT-BR UI messages,
 * never exposing stack traces, internal hostnames, env var names, or raw Firebase codes.
 */
export function toSafeUiErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = String((err as { code?: unknown }).code ?? '').trim();
    if (code && FIREBASE_AUTH_ERROR_MAP[code]) {
      return FIREBASE_AUTH_ERROR_MAP[code];
    }
  }

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : '';

  const trimmed = redactSensitiveTokens(rawMsg).replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length > 260) {
    return fallback;
  }

  if (
    TECHNICAL_ERROR_PATTERNS.test(trimmed) ||
    trimmed.includes('[credencial ocultada]') ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('<')
  ) {
    return fallback;
  }

  return trimmed;
}

/**
 * Removes every `barreto_*` key from both `localStorage` and `sessionStorage`
 * to prevent residual data leakage on logout or account switch.
 */
export function clearBarretoBrowserStorage(
  storages?: Array<Pick<Storage, 'length' | 'key' | 'removeItem'> | null | undefined>
): number {
  const targets =
    storages ??
    (typeof window !== 'undefined'
      ? [window.localStorage, window.sessionStorage]
      : []);

  let removedCount = 0;
  for (const storage of targets) {
    if (!storage) continue;
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const k = storage.key(i);
        if (k && k.startsWith('barreto_')) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        storage.removeItem(k);
        removedCount += 1;
      }
    } catch {
      // ignore restricted storage contexts
    }
  }
  return removedCount;
}
