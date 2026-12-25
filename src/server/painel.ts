/** Monta o painel a partir das variáveis de ambiente. Cada integração nasce desligada. */
import type { ItemConferencia } from '../utils/controleCobrancas.ts';
import { OAuth2Client } from 'google-auth-library';
import { lerTeamEmails } from './acesso.ts';
import { ambienteDeTeste } from './ambiente.ts';
import { ArmazemFirestore, ArmazemMemoria, type Armazem } from './armazem.ts';
import { ApiDriveFalsa, ApiDriveGoogle, ApiDriveSoLeitura, ErroDrive, GerenteDePastas, criarObtentorDeToken } from './drive.ts';
import { Fluxo } from './fluxo.ts';
import { criarClassificador, criarFonteDJEN } from './publicacoes.ts';
import { Rotina, criarEnvioGmail } from './rotina.ts';

type Env = Record<string, string | undefined>;
type Log = (nivel: 'INFO' | 'WARNING' | 'ERROR', msg: string, extra?: Record<string, unknown>) => void;

export interface Painel {
  fluxo: Fluxo;
  rotina: Rotina;
  demo: boolean;
  /** Ambiente de teste: banco próprio, só com dados fictícios. */
  teste: boolean;
  /** Primeira carga da equipe. Se o banco falhar, a próxima chamada tenta de novo. */
  preparar: () => Promise<void>;
}

export const demoPermitida = (env: Env) =>
  env.PAINEL_DEMO === 'true' && env.NODE_ENV !== 'production' && !env.K_SERVICE;

export async function criarPainel(op: {
  env?: Env;
  projectId: string;
  log?: Log;
  /** Chave só de leitura do Google, a mesma que já lê a planilha e o Drive para Honorários. */
  tokenDeLeitura?: () => Promise<string | null>;
  /** Só nos testes automáticos: troca o banco. */
  db?: Armazem;
  atrasados?: () => Promise<{ clienteId: string; cliente: string; resumo: string }[]>;
  conferencias?: () => Promise<ItemConferencia[]>;
}): Promise<Painel | null> {
  const env = op.env ?? process.env;
  const teste = ambienteDeTeste(env);
  const demo = demoPermitida(env);
  if (!demo && env.PAINEL_ENABLED !== 'true') return null;

  let db: Armazem;
  let pastas: GerenteDePastas | null = null;
  let leitura: GerenteDePastas | null = null;
  if (demo) {
    db = new ArmazemMemoria();
    const api = new ApiDriveFalsa();
    pastas = new GerenteDePastas(api, api.adicionar('Clientes (demonstração)', null));
  } else {
    db = op.db ?? new ArmazemFirestore({
      projectId: env.FIRESTORE_PROJECT_ID?.trim() || op.projectId,
      databaseId: env.FIRESTORE_DATABASE_ID?.trim() || undefined,
    });
    const raiz = env.FLOW_DRIVE_ROOT_FOLDER_ID?.trim();
    if (env.FLOW_DRIVE_ENABLED === 'true' && raiz) {
      pastas = new GerenteDePastas(new ApiDriveGoogle(criarObtentorDeToken(env)), raiz);
    }
    // Sem a mudança de pastas ligada, o painel lê as pastas atuais: mostra e aponta, não mexe.
    const raizLida = env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim();
    const { tokenDeLeitura } = op;
    if (!pastas && !teste && raizLida && tokenDeLeitura) {
      const token = async () => {
        const t = await tokenDeLeitura();
        if (!t) throw new ErroDrive('O servidor está sem credencial para ler o Drive.');
        return t;
      };
      leitura = new GerenteDePastas(new ApiDriveSoLeitura(new ApiDriveGoogle(token)), raizLida);
    }
  }

  const fluxo = new Fluxo({ db, pastas, leitura, log: op.log });
  const rotina = new Rotina({
    fluxo,
    fonte: demo ? null : criarFonteDJEN(env),
    classificar: demo ? null : criarClassificador(env),
    atrasados: env.COBRANCA_TAREFAS === 'true' ? op.atrasados : null,
    conferencias: env.COBRANCA_TAREFAS === 'true' ? op.conferencias : null,
    enviar: env.EMAIL_RESUMO === 'true' && env.DRIVE_OAUTH_REFRESH_TOKEN ? criarEnvioGmail(criarObtentorDeToken(env)) : null,
    appUrl: env.APP_URL?.trim(),
  });

  let pronto: Promise<void> | null = null;
  const preparar = () => {
    pronto ??= (async () => {
      if (demo) await (await import('./demo.ts')).popularDemo(fluxo);
      else await fluxo.semearEquipe(lerTeamEmails(env.TEAM_EMAILS));
      if (teste) await (await import('./demo.ts')).carregarTeste(fluxo);
    })().catch((e: unknown) => {
      pronto = null;
      throw e;
    });
    return pronto;
  };
  return { fluxo, rotina, demo, teste, preparar };
}

/** Confere o token OIDC do Cloud Scheduler: assinatura, destino e conta de serviço. */
export async function chamadaDoAgendador(bearer: string | undefined, env: Env = process.env): Promise<boolean> {
  const audience = env.SCHEDULER_AUDIENCE?.trim();
  const conta = env.SCHEDULER_SERVICE_ACCOUNT?.trim();
  const idToken = bearer?.startsWith('Bearer ') ? bearer.slice(7) : '';
  if (!audience || !conta || !idToken) return false;
  try {
    const p = (await new OAuth2Client().verifyIdToken({ idToken, audience })).getPayload();
    return p?.email === conta && p.email_verified === true;
  } catch {
    return false;
  }
}
