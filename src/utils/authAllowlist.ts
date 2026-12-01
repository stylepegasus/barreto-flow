/**
 * Server-side authorization allowlist (NEVER import from browser/frontend code).
 * Primary source: `process.env.AUTHORIZED_EMAILS` (comma, semicolon, or newline separated).
 * Fallback applies strictly on the backend when the environment variable is unset.
 */
import { UNAUTHORIZED_USER_MESSAGE } from './authMessages.ts';

export { UNAUTHORIZED_USER_MESSAGE };

const DEFAULT_SERVER_AUTHORIZED_EMAILS = [
  'stylepegasus.snkrs@gmail.com',
  'barretoadvocacia01@gmail.com',
  'agendabarretoadvocacia@gmail.com',
] as const;

export function normalizeEmail(email: string | null | undefined): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function getAuthorizedEmails(rawEnv?: string): string[] {
  const source =
    rawEnv !== undefined
      ? rawEnv
      : typeof process !== 'undefined' && process.env
        ? process.env.AUTHORIZED_EMAILS ?? ''
        : '';

  const parsed = source
    .split(/[\s,;]+/)
    .map((entry) => normalizeEmail(entry))
    .filter((entry) => entry.length > 3 && entry.includes('@'));

  if (parsed.length > 0) {
    return Array.from(new Set(parsed));
  }

  return [...DEFAULT_SERVER_AUTHORIZED_EMAILS];
}

export function isAuthorizedEmail(
  email: string | null | undefined,
  rawEnv?: string
): boolean {
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  const allowlist = getAuthorizedEmails(rawEnv);
  return allowlist.includes(normalized);
}
