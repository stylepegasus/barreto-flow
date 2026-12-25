/**
 * Lista de e-mails autorizados. Só no servidor: nunca importe na tela.
 * Vem de `AUTHORIZED_EMAILS` (vírgula, ponto e vírgula ou quebra de linha).
 * Sem a variável, ninguém entra: não há conta padrão no código.
 */
import { UNAUTHORIZED_USER_MESSAGE } from './authMessages.ts';

export { UNAUTHORIZED_USER_MESSAGE };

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

  return Array.from(new Set(parsed));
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
