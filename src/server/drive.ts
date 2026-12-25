/**
 * Movimentação de pastas no Google Drive.
 *
 * Regras: nunca apaga nada; só cria, renomeia e move; recusa qualquer pasta
 * que não esteja diretamente dentro de uma das pastas de etapa da raiz
 * configurada.
 */
import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import type { EtapaId } from '../flow/dominio.ts';

export interface PastaDrive {
  id: string;
  nome: string;
  paiId: string | null;
  lixeira?: boolean;
}

/** Operações cruas do Drive. A implementação falsa dos testes segue este contrato. */
export interface ApiDrive {
  obter(id: string): Promise<PastaDrive | null>;
  filhas(paiId: string): Promise<PastaDrive[]>;
  trocarPai(id: string, de: string, para: string): Promise<void>;
  criar(nome: string, paiId: string): Promise<PastaDrive>;
  renomear(id: string, nome: string): Promise<void>;
}

export class ErroDrive extends Error {}

const MIME_PASTA = 'application/vnd.google-apps.folder';
const ESCOPO = 'https://www.googleapis.com/auth/drive';

type Env = Record<string, string | undefined>;

/** Conta do escritório (OAuth) quando configurada; senão, a conta de serviço do Cloud Run. */
export function criarObtentorDeToken(env: Env = process.env): () => Promise<string> {
  const id = env.DRIVE_OAUTH_CLIENT_ID?.trim();
  const segredo = env.DRIVE_OAUTH_CLIENT_SECRET?.trim();
  const refresh = env.DRIVE_OAUTH_REFRESH_TOKEN?.trim();
  if (id && segredo && refresh) {
    const cliente = new OAuth2Client(id, segredo);
    cliente.setCredentials({ refresh_token: refresh });
    return async () => {
      const { token } = await cliente.getAccessToken();
      if (!token) throw new ErroDrive('A autorização da conta do escritório no Google expirou.');
      return token;
    };
  }
  const auth = new GoogleAuth({ scopes: [ESCOPO] });
  return async () => {
    const token = await auth.getAccessToken();
    if (!token) throw new ErroDrive('O servidor está sem credencial para acessar o Drive.');
    return token;
  };
}

export class ApiDriveGoogle implements ApiDrive {
  private readonly token: () => Promise<string>;

  constructor(token: () => Promise<string>) {
    this.token = token;
  }

  private async chamar<T>(caminho: string, init: RequestInit = {}): Promise<T | null> {
    const res = await fetch(`https://www.googleapis.com/drive/v3/${caminho}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${await this.token()}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const corpo = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new ErroDrive(`HTTP ${res.status}: ${corpo.error?.message ?? 'sem detalhes'}`);
    }
    return (await res.json()) as T;
  }

  async obter(id: string): Promise<PastaDrive | null> {
    const f = await this.chamar<{ id: string; name: string; mimeType: string; parents?: string[]; trashed?: boolean }>(
      `files/${encodeURIComponent(id)}?fields=id,name,mimeType,parents,trashed&supportsAllDrives=true`
    );
    if (!f || f.mimeType !== MIME_PASTA) return null;
    return { id: f.id, nome: f.name, paiId: f.parents?.[0] ?? null, lixeira: f.trashed === true };
  }

  async filhas(paiId: string): Promise<PastaDrive[]> {
    const saida: PastaDrive[] = [];
    let pagina = '';
    do {
      const q = encodeURIComponent(
        `'${paiId.replace(/['\\]/g, '')}' in parents and mimeType='${MIME_PASTA}' and trashed=false`
      );
      const r = await this.chamar<{ files?: { id: string; name: string }[]; nextPageToken?: string }>(
        `files?q=${q}&fields=nextPageToken,files(id,name)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pagina}`
      );
      for (const f of r?.files ?? []) saida.push({ id: f.id, nome: f.name, paiId });
      pagina = r?.nextPageToken ? `&pageToken=${encodeURIComponent(r.nextPageToken)}` : '';
    } while (pagina);
    return saida;
  }

  async trocarPai(id: string, de: string, para: string): Promise<void> {
    const q = new URLSearchParams({ addParents: para, removeParents: de, supportsAllDrives: 'true', fields: 'id' });
    const r = await this.chamar(`files/${encodeURIComponent(id)}?${q}`, { method: 'PATCH', body: '{}' });
    if (!r) throw new ErroDrive('A pasta do cliente não foi encontrada.');
  }

  async criar(nome: string, paiId: string): Promise<PastaDrive> {
    const r = await this.chamar<{ id: string }>('files?supportsAllDrives=true&fields=id', {
      method: 'POST',
      body: JSON.stringify({ name: nome, mimeType: MIME_PASTA, parents: [paiId] }),
    });
    if (!r) throw new ErroDrive('A pasta de destino não foi encontrada.');
    return { id: r.id, nome, paiId };
  }

  async renomear(id: string, nome: string): Promise<void> {
    const r = await this.chamar(`files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id`, {
      method: 'PATCH',
      body: JSON.stringify({ name: nome }),
    });
    if (!r) throw new ErroDrive('A pasta não foi encontrada para renomear.');
  }
}

/** Só lê. Usada enquanto a mudança de pastas não foi ligada: qualquer escrita é recusada aqui, antes do Google. */
export class ApiDriveSoLeitura implements ApiDrive {
  private readonly api: Pick<ApiDrive, 'obter' | 'filhas'>;

  constructor(api: Pick<ApiDrive, 'obter' | 'filhas'>) {
    this.api = api;
  }
  obter = (id: string) => this.api.obter(id);
  filhas = (paiId: string) => this.api.filhas(paiId);
  trocarPai = () => this.recusar();
  criar = () => this.recusar();
  renomear = () => this.recusar();
  private async recusar(): Promise<never> {
    throw new ErroDrive('O painel só lê o Drive. Faça esta mudança direto na pasta.');
  }
}

/** Drive em memória: testes e demonstração local. */
export class ApiDriveFalsa implements ApiDrive {
  pastas = new Map<string, PastaDrive>();
  movimentos = 0;
  falhar: 'antes' | 'depois' | null = null;
  private seq = 0;

  adicionar(nome: string, paiId: string | null): string {
    const id = `pasta-${++this.seq}`;
    this.pastas.set(id, { id, nome, paiId });
    return id;
  }
  async obter(id: string) {
    const p = this.pastas.get(id);
    return p ? { ...p } : null;
  }
  async filhas(paiId: string) {
    return [...this.pastas.values()].filter((p) => p.paiId === paiId).map((p) => ({ ...p }));
  }
  async trocarPai(id: string, de: string, para: string) {
    const falha = this.falhar;
    this.falhar = null;
    if (falha === 'antes') throw new ErroDrive('Falha simulada do Drive.');
    const p = this.pastas.get(id);
    if (!p || p.paiId !== de) throw new ErroDrive('Pasta fora do lugar.');
    p.paiId = para;
    this.movimentos += 1;
    if (falha === 'depois') throw new ErroDrive('Tempo esgotado simulado.');
  }
  async criar(nome: string, paiId: string) {
    if (this.falhar) {
      this.falhar = null;
      throw new ErroDrive('Falha simulada do Drive.');
    }
    return { id: this.adicionar(nome, paiId), nome, paiId };
  }
  async renomear(id: string, nome: string) {
    const falha = this.falhar;
    this.falhar = null;
    if (falha === 'antes') throw new ErroDrive('Falha simulada do Drive.');
    const p = this.pastas.get(id);
    if (p) p.nome = nome;
    if (falha === 'depois') throw new ErroDrive('Tempo esgotado simulado.');
  }
}

export const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Nomes atuais que devem ser reaproveitados, em vez de criar uma segunda pasta. */
const NOMES_ANTIGOS: Partial<Record<EtapaId, string[]>> = {
  correcao: ['03- Etapa Gilmar/Paulo Henrique Filho'],
  emenda: ['04- Emendas / Protocolos', '04- Emendas'],
  pendente_documentacao: ['Necessitando Documentos'],
};

/** Pasta que só organiza outras, dentro da etapa: "1. Emendas". Nome de cliente não começa com número. */
const ehGrupo = (nome: string) => /^\s*\d+\s*[.)-]/.test(nome);

export class GerenteDePastas {
  readonly raizId: string;
  private readonly api: ApiDrive;
  private cache: { em: number; filhas: PastaDrive[] } | null = null;

  constructor(api: ApiDrive, raizId: string) {
    this.api = api;
    this.raizId = raizId;
  }

  private async pastasDaRaiz(forcar = false): Promise<PastaDrive[]> {
    if (!forcar && this.cache && Date.now() - this.cache.em < 5 * 60_000) return this.cache.filhas;
    const filhas = await this.api.filhas(this.raizId);
    this.cache = { em: Date.now(), filhas };
    return filhas;
  }

  async idDaPasta(nome: string): Promise<string> {
    const alvo = normalizar(nome);
    for (const forcar of [false, true]) {
      const achadas = (await this.pastasDaRaiz(forcar)).filter((p) => normalizar(p.nome) === alvo);
      if (achadas.length > 1) throw new ErroDrive(`Há duas pastas chamadas “${nome}”. Deixe só uma.`);
      if (achadas.length === 1) return achadas[0].id;
    }
    throw new ErroDrive(`A pasta “${nome}” não existe dentro da pasta principal.`);
  }

  /** Só aceita pasta de cliente que esteja em uma pasta da raiz, direto ou dentro de um grupo dela. */
  async pastaDoCliente(id: string): Promise<PastaDrive & { paiId: string }> {
    const p = await this.api.obter(id);
    if (!p || p.lixeira) throw new ErroDrive('A pasta do cliente não foi encontrada ou está na lixeira.');
    const daRaiz = async (alvo: string | null) =>
      alvo !== null &&
      ((await this.pastasDaRaiz()).some((r) => r.id === alvo) || (await this.pastasDaRaiz(true)).some((r) => r.id === alvo));
    let permitido = !ehGrupo(p.nome) && (await daRaiz(p.paiId));
    if (!permitido && p.paiId && !ehGrupo(p.nome)) {
      const grupo = await this.api.obter(p.paiId);
      permitido = grupo !== null && !grupo.lixeira && ehGrupo(grupo.nome) && (await daRaiz(grupo.paiId));
    }
    if (!permitido) {
      throw new ErroDrive('A pasta do cliente está fora de “Clientes Tráfego Pago”. O painel não mexe nela.');
    }
    return p as PastaDrive & { paiId: string };
  }

  /** Onde a pasta está: o grupo, se houver, e a pasta da etapa. */
  async lugar(id: string): Promise<string[]> {
    const { paiId } = await this.pastaDoCliente(id);
    const raiz = await this.pastasDaRaiz();
    const direta = raiz.find((r) => r.id === paiId);
    if (direta) return [direta.nome];
    const grupo = await this.api.obter(paiId);
    const etapa = raiz.find((r) => r.id === grupo?.paiId);
    return [grupo?.nome, etapa?.nome].filter((n): n is string => Boolean(n));
  }

  /** Nomes das pastas de etapa que existem hoje, na ordem do Drive. */
  nomesDasEtapas = async (): Promise<string[]> => (await this.pastasDaRaiz()).map((p) => p.nome);

  /** Move e confirma. Repetir com o mesmo destino não move de novo. Devolve a origem real. */
  async mover(id: string, nomeDestino: string): Promise<{ origemId: string; destinoId: string }> {
    const destinoId = await this.idDaPasta(nomeDestino);
    const { paiId: origemId } = await this.pastaDoCliente(id);
    if (origemId !== destinoId) await this.moverParaId(id, origemId, destinoId);
    return { origemId, destinoId };
  }

  async moverParaId(id: string, origemId: string, destinoId: string): Promise<void> {
    let erro: unknown = null;
    try {
      await this.api.trocarPai(id, origemId, destinoId);
    } catch (e) {
      erro = e; // pode ter movido mesmo assim (tempo esgotado): confere abaixo
    }
    const depois = await this.api.obter(id);
    if (depois?.paiId !== destinoId) {
      throw erro ?? new ErroDrive('O Drive não confirmou a mudança da pasta.');
    }
  }

  /** Devolve a pasta para onde estava, se ela ainda estiver no destino. */
  async desfazerMovimento(id: string, m: { origemId: string; destinoId: string }): Promise<void> {
    if (m.origemId === m.destinoId) return;
    const atual = await this.api.obter(id);
    if (atual?.paiId === m.destinoId) await this.moverParaId(id, m.destinoId, m.origemId);
  }

  async criarPastaDoCliente(nome: string, nomeEtapa: string): Promise<string> {
    return (await this.api.criar(nome, await this.idDaPasta(nomeEtapa))).id;
  }

  /** Troca o nome da pasta de uma etapa. Não cria, não junta e não apaga. */
  async renomearEtapa(de: string, para: string): Promise<void> {
    const raiz = await this.pastasDaRaiz(true);
    const iguais = (nome: string) => raiz.filter((p) => normalizar(p.nome) === normalizar(nome));
    const [atual] = iguais(de);
    const ocupada = iguais(para).find((p) => p.id !== atual?.id);
    if (atual && ocupada) throw new ErroDrive(`Já existe uma pasta chamada “${para}”.`);
    // Alguém já renomeou no Drive: a configuração só acompanha.
    if (!atual && ocupada) return;
    if (!atual) throw new ErroDrive(`A pasta “${de}” não existe dentro da pasta principal.`);
    this.cache = null;
    await this.api.renomear(atual.id, para);
  }

  /** Pastas de cliente por etapa. O conteúdo de um grupo ("1. Emendas") sai à parte, com o grupo informado. */
  async subpastas(): Promise<{ pasta: PastaDrive; grupo?: PastaDrive; clientes: PastaDrive[] }[]> {
    const raiz = await this.pastasDaRaiz(true);
    const lidas = await Promise.all(
      raiz.map(async (pasta) => {
        const filhas = await this.api.filhas(pasta.id);
        const grupos = await Promise.all(
          filhas.filter((f) => ehGrupo(f.nome)).map(async (grupo) => ({ pasta, grupo, clientes: await this.api.filhas(grupo.id) }))
        );
        return [{ pasta, clientes: filhas.filter((f) => !ehGrupo(f.nome)) }, ...grupos];
      })
    );
    return lidas.flat();
  }

  /** Lista (e, se pedido, executa) o que falta para a estrutura ficar igual à das etapas. */
  async prepararEstrutura(
    pastas: Record<EtapaId, string>,
    executar: boolean
  ): Promise<{ acao: 'criar' | 'renomear'; de?: string; para: string }[]> {
    const raiz = await this.pastasDaRaiz(true);
    const plano: { acao: 'criar' | 'renomear'; id?: string; de?: string; para: string }[] = [];
    for (const [etapa, nome] of Object.entries(pastas) as [EtapaId, string][]) {
      if (raiz.some((p) => normalizar(p.nome) === normalizar(nome))) continue;
      const antiga = raiz.find((p) =>
        (NOMES_ANTIGOS[etapa] ?? []).some((n) => normalizar(n) === normalizar(p.nome))
      );
      plano.push(
        antiga
          ? { acao: 'renomear', id: antiga.id, de: antiga.nome, para: nome }
          : { acao: 'criar', para: nome }
      );
    }
    if (executar) {
      for (const p of plano) {
        if (p.id) await this.api.renomear(p.id, p.para);
        else await this.api.criar(p.para, this.raizId);
      }
      this.cache = null;
    }
    return plano.map(({ id: _id, ...p }) => p);
  }
}
