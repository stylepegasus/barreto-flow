/**
 * Quem é a pessoa do token. O cadastro do painel é lido a cada requisição, por
 * isso o bloqueio feito pelo gestor vale na hora. Com o painel ligado, só entra
 * quem está no cadastro. A lista antiga (AUTHORIZED_EMAILS) vale apenas com o
 * painel desligado: ela libera processos e honorários e tem contas padrão quando
 * vazia. Nesse modo, TEAM_EMAILS só restringe: quem está lá como equipe entra
 * sem honorários.
 */
import { isAuthorizedEmail } from '../utils/authAllowlist.ts';
import { verifyFirebaseIdTokenAndAllowlist } from '../utils/serverAuth.ts';
import { EQUIPE_INICIAL, type Usuario } from '../flow/dominio.ts';
import type { Fluxo } from './fluxo.ts';

export type Acesso = { ok: true; usuario: Usuario } | { ok: false; status: 401 | 403 | 503; error: string };

export function criarVerificadorDeAcesso(op: {
  projectId: string;
  fluxo: Fluxo | null;
  certsProvider?: () => Promise<Record<string, string>>;
  allowedEmailsEnv?: string;
  /** Quem é quem com o painel desligado (id → e-mail). */
  equipe?: Record<string, string>;
  nowSeconds?: () => number;
  /** Só na demonstração local: troca o login por um usuário fictício. */
  demo?: boolean;
}) {
  return async (bearer: string | undefined): Promise<Acesso> => {
    let email: string;
    if (op.demo && bearer?.startsWith('Bearer demo:')) {
      email = `${bearer.slice('Bearer demo:'.length)}@demo.local`;
    } else {
      const t = await verifyFirebaseIdTokenAndAllowlist(bearer, {
        projectId: op.projectId,
        certsProvider: op.certsProvider,
        nowSeconds: op.nowSeconds?.(),
        skipAllowlist: true,
      });
      if (!t.ok) return { ok: false, status: t.status === 403 ? 403 : 401, error: t.error ?? 'Acesso não autorizado.' };
      email = t.email as string;
    }

    if (op.fluxo) {
      let u: Usuario | null;
      try {
        u = await op.fluxo.usuarioPorEmail(email);
      } catch {
        return { ok: false, status: 503, error: 'O cadastro da equipe não respondeu. Tente de novo em instantes.' };
      }
      if (u) {
        return u.ativo
          ? { ok: true, usuario: u }
          : { ok: false, status: 403, error: 'Seu acesso está bloqueado. Fale com o Gilmar.' };
      }
      return { ok: false, status: 403, error: 'Esta conta não está no cadastro da equipe. Fale com o Gilmar.' };
    }
    if (!isAuthorizedEmail(email, op.allowedEmailsEnv)) {
      return { ok: false, status: 403, error: 'Acesso não autorizado.' };
    }
    const pessoa = EQUIPE_INICIAL.find((u) => op.equipe?.[u.id] === email.trim().toLowerCase());
    if (pessoa) return { ok: true, usuario: { ...pessoa, email } };
    return {
      ok: true,
      usuario: {
        id: `email:${email}`,
        nome: email.split('@')[0],
        email,
        funcao: '',
        perfil: 'consulta',
        assinaProtocolo: false,
        ativo: true,
      },
    };
  };
}
