/**
 * Quem é a pessoa do token, a cada requisição.
 *
 * Painel ligado: só entra quem está no cadastro, e o bloqueio feito pelo gestor
 * vale na hora. AUTHORIZED_EMAILS não abre nada.
 *
 * Painel desligado: só entra quem está em AUTHORIZED_EMAILS. TEAM_EMAILS diz
 * quem é cada um e só restringe. Com Gilmar, Paulo e Luis vinculados, conta sem
 * pessoa é recusada. Antes disso, entra só para consulta, para que a troca não
 * tranque o escritório do lado de fora.
 */
import { getAuthorizedEmails, isAuthorizedEmail } from '../utils/authAllowlist.ts';
import { verifyFirebaseIdTokenAndAllowlist } from '../utils/serverAuth.ts';
import { EQUIPE_INICIAL, pode, type Usuario } from '../flow/dominio.ts';
import type { Fluxo } from './fluxo.ts';

/** Lê "gilmar=a@x.com;luis=b@x.com". Erro para o servidor: vínculo errado é acesso errado. */
export function lerTeamEmails(bruto: string | undefined): Record<string, string> {
  const ids = new Set(EQUIPE_INICIAL.map((u) => u.id));
  const saida: Record<string, string> = {};
  // Só o nome da pessoa: o e-mail não vai para o registro.
  const recusar = (motivo: string): never => {
    throw new Error(`TEAM_EMAILS recusado: ${motivo}.`);
  };
  for (const par of String(bruto ?? '').split(/[;\n,]+/).map((x) => x.trim()).filter(Boolean)) {
    const [id, email = ''] = par.split('=').map((x) => x.trim().toLowerCase());
    if (!ids.has(id)) recusar(`use só ${[...ids].join(', ')} antes do sinal de igual`);
    if (id in saida) recusar(`${id} aparece mais de uma vez`);
    if (!email) continue;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) recusar(`o e-mail de ${id} é inválido`);
    const dono = Object.keys(saida).find((x) => saida[x] === email);
    if (dono) recusar(`${dono} e ${id} estão com o mesmo e-mail`);
    saida[id] = email;
  }
  return saida;
}

const ids = (filtro: (u: (typeof EQUIPE_INICIAL)[number]) => boolean) => EQUIPE_INICIAL.filter(filtro).map((u) => u.id);
const COM_HONORARIOS = ids((u) => pode(u, 'honorarios'));
const exigePessoa = (equipe: Record<string, string>) => COM_HONORARIOS.every((id) => equipe[id]);

/** Retrato das duas listas para o registro do servidor: nomes e contagens, nunca e-mail. */
export function situacaoDasListas(equipe: Record<string, string>, autorizadosEnv?: string) {
  const autorizados = getAuthorizedEmails(autorizadosEnv);
  const vinculados = ids((u) => autorizados.includes(equipe[u.id]));
  const semPessoa = autorizados.length - vinculados.length;
  return {
    entram: vinculados,
    semPessoa,
    semPessoaEntra: semPessoa > 0 && !exigePessoa(equipe),
    foraDaLista: COM_HONORARIOS.filter((id) => !vinculados.includes(id)),
    ok: semPessoa === 0 && vinculados.join() === COM_HONORARIOS.join(),
  };
}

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
    if (exigePessoa(op.equipe ?? {})) {
      return { ok: false, status: 403, error: 'Esta conta não está vinculada a ninguém da equipe. Fale com o Gilmar.' };
    }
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
