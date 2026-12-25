/**
 * Motor do painel de tarefas (seções 4, 8.1 e 8.2 da especificação).
 *
 * Cada mudança de caso é uma função pura (`Acao`) que recebe o estado atual e
 * devolve o novo, ou recusa. Quando a etapa muda, a função roda duas vezes:
 *   1. valida e trava o caso, com a operação do Drive em `pendente`;
 *   2. a pasta é movida e conferida;
 *   3. roda de novo sobre o estado relido e grava caso, tarefas e histórico na
 *      mesma transação.
 * Se 2 falhar, o caso não muda. Se 3 falhar, a pasta volta para a origem.
 */
import type { ItemConferencia } from '../utils/controleCobrancas.ts';
import crypto from 'node:crypto';
import {
  CONFIG_PADRAO,
  EQUIPE_INICIAL,
  assina,
  ateProtocolo,
  dataValida,
  diasDeAtraso,
  diasUteisEntre,
  digitoProcessoConfere,
  emailARevisar,
  etapa as defEtapa,
  etapasParaDevolver,
  formatarProcesso,
  hojeSP,
  itensObrigatorios,
  limiteDocumentos,
  pode,
  podeTerAssinatura,
  prazoDaEtapa,
  proximaEtapa,
  somarDiasUteis,
  NOME_TAREFA,
  NOME_TIPO_PUBLICACAO,
  TIPOS_PUBLICACAO,
  type Aviso,
  type Caso,
  type Configuracao,
  type DocumentoPendente,
  type EtapaId,
  type EtapaTrabalho,
  type Permissao,
  type Publicacao,
  type RegistroHistorico,
  type Rito,
  type Tarefa,
  type TipoCaso,
  type TipoPublicacao,
  type TipoTarefa,
  type Usuario,
} from '../flow/dominio.ts';
import { destinoNoPainel, type Processo } from '../flow/processos.ts';
import type { Armazem, Transacao } from './armazem.ts';
import type { ContratoAssinado, ContratoNaFila } from '../flow/contrato.ts';
import { criarLocalizadorDePasta } from '../utils/pastaDaCliente.ts';
import { contratosNaFila } from './contratos.ts';
import { GerenteDePastas, normalizar } from './drive.ts';

export class ErroFluxo extends Error {
  readonly status: number;
  readonly codigo?: string;
  constructor(status: number, mensagem: string, codigo?: string) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
  }
}

export const SISTEMA: Usuario = {
  id: 'sistema',
  nome: 'Sistema',
  email: '',
  funcao: '',
  perfil: 'consulta',
  assinaProtocolo: false,
  ativo: true,
};

const TRAVA_EXPIRA_MS = 4 * 60_000;
const DESFAZER_MS = 60_000;
/** A conclusão já foi gravada: o aviso de onde pôr a pasta não pode segurar a resposta. */
const ESPERA_AVISO_PASTA_MS = 4_000;

interface OperacaoDrive {
  id: string;
  casoId: string;
  pastaDriveId: string | null;
  de: EtapaId | null;
  para: EtapaId;
  situacao: 'pendente' | 'concluida' | 'falhou';
  tentativas: number;
  erro?: string | null;
  pastaCriadaId?: string | null;
  criadaEm: string;
}

interface DocDesfazer {
  id: string; // casoId
  usuarioId: string;
  ate: string;
  versaoDepois: number;
  acao: string;
  antes: Caso;
  tarefasAntes: Tarefa[];
  docsAntes: DocumentoPendente[];
  criadas: string[];
}

export interface Contexto {
  caso: Caso;
  cfg: Configuracao;
  usuarios: Usuario[];
  tarefas: Tarefa[]; // só as abertas do caso
  docs: DocumentoPendente[]; // só os abertos do caso
  publicacao: Publicacao | null;
  desfazer: DocDesfazer | null;
  mesmoProcesso: Caso[];
  ator: Usuario;
  hoje: string;
  agora: string;
}

interface Resultado {
  caso: Caso;
  tarefas?: Tarefa[];
  docs?: DocumentoPendente[];
  publicacao?: Publicacao;
  avisos?: { para: string | null; texto: string }[];
  acao: string;
  texto: string;
}

type Acao = (ctx: Contexto) => Resultado;

interface OpcoesExecucao {
  versao?: number;
  publicacaoId?: string;
  numeroProcesso?: string;
  desfazivel?: boolean;
}

export interface RespostaAcao {
  caso: Caso;
  texto: string;
  pastaDe: string | null;
  pastaPara: string | null;
  /** O painel só lê o Drive: nome da pasta de etapa para onde a pessoa deve levar a do cliente. */
  moverPara?: string | null;
  desfazivel: boolean;
}

/** Contratos do ZapSign que já viraram caso ou foram dispensados: código → dia. */
interface ContratosTratados {
  id: string;
  tokens: Record<string, string>;
}

export interface LinhaProcesso {
  id: string;
  numero: string;
  cliente: string;
  classe: string;
  tipo: TipoCaso;
  etapa: EtapaId | null;
  situacao: 'novo' | 'ja_no_painel' | 'conferir';
  motivo?: string;
}

export interface LinhaMigracao {
  pastaDriveId: string;
  nomePasta: string;
  pastaAtual: string;
  cliente: string;
  avisos: string[];
  etapaSugerida: EtapaId | null;
  numeroProcesso: string | null;
  telefone: string | null;
  alertas: string[];
  /** Caso que já está no painel sem pasta: a linha só liga a pasta a ele. */
  casoId: string | null;
}

export interface Divergencia {
  casoId: string;
  cliente: string;
  esperada: string;
  atual: string | null;
}

const novoId = () => crypto.randomUUID();
const idSeguro = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 200);
const texto = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const bloco = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

export class Fluxo {
  readonly db: Armazem;
  /** Move, cria e renomeia. Nulo enquanto a mudança de pastas não foi ligada. */
  readonly pastas: GerenteDePastas | null;
  /** Lê as pastas. Existe mesmo com a mudança desligada. */
  readonly leitor: GerenteDePastas | null;
  private readonly agora: () => Date;
  private readonly log: (nivel: 'INFO' | 'WARNING' | 'ERROR', msg: string, extra?: Record<string, unknown>) => void;
  private cacheListas: { rev: string; casos: Caso[]; tarefas: Tarefa[]; publicacoes: Publicacao[] } | null = null;

  constructor(op: {
    db: Armazem;
    pastas?: GerenteDePastas | null;
    leitura?: GerenteDePastas | null;
    agora?: () => Date;
    log?: (nivel: 'INFO' | 'WARNING' | 'ERROR', msg: string, extra?: Record<string, unknown>) => void;
  }) {
    this.db = op.db;
    this.pastas = op.pastas ?? null;
    this.leitor = this.pastas ?? op.leitura ?? null;
    this.agora = op.agora ?? (() => new Date());
    this.log = op.log ?? (() => undefined);
  }

  hoje = () => hojeSP(this.agora());
  agoraISO = () => this.agora().toISOString();

  // ---------------------------------------------------------- Leitura e cache

  async config(): Promise<Configuracao> {
    const salvo = await this.db.ler<{ id: string } & Partial<Configuracao>>('configuracoes', 'geral');
    if (!salvo) return structuredClone(CONFIG_PADRAO);
    const { id: _id, ...dados } = salvo;
    return {
      ...structuredClone(CONFIG_PADRAO),
      ...dados,
      prazos: { ...CONFIG_PADRAO.prazos, ...dados.prazos },
      responsaveis: { ...CONFIG_PADRAO.responsaveis, ...dados.responsaveis },
      substitutos: { ...CONFIG_PADRAO.substitutos, ...dados.substitutos },
      pastas: { ...CONFIG_PADRAO.pastas, ...dados.pastas },
    };
  }

  usuarios = () => this.db.listar<Usuario>('usuarios');

  /**
   * Casos, tarefas e publicações em aberto. As listas só são relidas do banco
   * quando o marcador muda, então consultar a tela a cada minuto custa uma leitura.
   */
  async listas() {
    const rev = (await this.db.ler<{ id: string; rev: string }>('configuracoes', 'marcador'))?.rev ?? '0';
    if (this.cacheListas?.rev === rev) return this.cacheListas;
    const [casos, tarefas, publicacoes] = await Promise.all([
      this.db.buscar<Caso>('casos', 'aberto', true),
      this.db.buscar<Tarefa>('tarefas', 'situacao', 'aberta'),
      this.db.buscar<Publicacao>('publicacoes', 'pendente', true),
    ]);
    this.cacheListas = { rev, casos, tarefas, publicacoes };
    return this.cacheListas;
  }

  /** Situação da última verificação das pastas. */
  ultimaVerificacao = () =>
    this.db.ler<{ id: string; em: string; divergencias: Divergencia[]; semPasta: number }>('configuracoes', 'verificacao_pastas');

  async usuarioPorEmail(email: string): Promise<Usuario | null> {
    return (await this.db.buscar<Usuario>('usuarios', 'email', email.trim().toLowerCase()))[0] ?? null;
  }

  /**
   * Primeira carga a partir de TEAM_EMAILS: cria quem falta e completa e-mail
   * vazio. Quem o gestor já editou não muda, nem volta a ter o e-mail retirado.
   */
  async semearEquipe(emails: Record<string, string>): Promise<void> {
    for (const base of EQUIPE_INICIAL) {
      await this.db.transacao(async (tx) => {
        const atual = await tx.ler<Usuario>('usuarios', base.id);
        if (atual && (atual.email || atual.editadoEm)) return;
        let email = emails[base.id]?.trim().toLowerCase() ?? '';
        if (email && (await tx.buscar<Usuario>('usuarios', 'email', email)).some((u) => u.id !== base.id)) {
          this.log('WARNING', 'E-mail de TEAM_EMAILS já é de outra pessoa do cadastro.', { pessoa: base.id });
          email = '';
        }
        if (atual && !email) return;
        const novo = { ...(atual ?? base), email };
        if (atual) tx.gravar('usuarios', novo);
        else tx.criar('usuarios', novo);
        if (emailARevisar(novo)) {
          this.historico(tx, SISTEMA, {
            acao: 'auditoria',
            texto: `Auditoria de acesso: ${novo.nome} entra com e-mail pessoal. Avaliar um do escritório. O cadastro não foi alterado.`,
          });
        }
      });
    }
  }

  // --------------------------------------------------------- Escrita comum

  private marcar(tx: Transacao) {
    tx.gravar('configuracoes', { id: 'marcador', rev: novoId() });
  }
  private gravarCaso(tx: Transacao, c: Caso, criar = false) {
    const doc = { ...c, aberto: c.etapa !== 'encerrado' };
    if (criar) tx.criar('casos', doc);
    else tx.gravar('casos', doc);
    this.marcar(tx);
  }
  private gravarPublicacao(tx: Transacao, p: Publicacao) {
    tx.gravar('publicacoes', { ...p, pendente: p.situacao !== 'distribuida' });
    this.marcar(tx);
  }
  private gravarAviso(tx: Transacao, para: string | null, msg: string, casoId: string | null, id: string = novoId()) {
    if (!para || para === SISTEMA.id) return;
    tx.gravar<Aviso>('avisos', { id, usuarioId: para, texto: msg, casoId, criadoEm: this.agoraISO(), lido: false });
  }
  private historico(
    tx: Transacao,
    ator: Usuario,
    r: Partial<RegistroHistorico> & Pick<RegistroHistorico, 'acao' | 'texto'>
  ) {
    const criadoEm = this.agoraISO();
    tx.criar<RegistroHistorico>('historico', {
      id: novoId(),
      casoId: null,
      ...r,
      usuarioId: ator.id,
      usuarioNome: ator.nome,
      criadoEm,
      chaveUsuario: `${ator.id}|${criadoEm}`,
    });
  }

  private exigir(ator: Usuario, p: Permissao, msg = 'Você não tem permissão para fazer isso.') {
    if (!ator.ativo || !pode(ator, p)) throw new ErroFluxo(403, msg);
  }

  novaTarefa(
    ctx: Pick<Contexto, 'agora'>,
    caso: Pick<Caso, 'id' | 'cliente' | 'numeroProcesso'> | null,
    tipo: TipoTarefa,
    responsavelId: string,
    descricao: string,
    extra: Partial<Tarefa> = {}
  ): Tarefa {
    return {
      id: novoId(),
      casoId: caso?.id ?? null,
      cliente: caso?.cliente ?? '',
      numeroProcesso: caso?.numeroProcesso ?? null,
      tipo,
      responsavelId,
      descricao,
      situacao: 'aberta',
      criadaEm: ctx.agora,
      ...extra,
    };
  }

  // ---------------------------------------------------- Execução de uma ação

  async executar(casoId: string, ator: Usuario, acao: Acao, op: OpcoesExecucao = {}): Promise<RespostaAcao> {
    const [cfg, usuarios] = await Promise.all([this.config(), this.usuarios()]);
    await this.recuperarTrava(casoId, cfg);

    const lerContexto = async (tx: Transacao, travaMinha: string | null): Promise<Contexto> => {
      const caso = await tx.ler<Caso>('casos', casoId);
      if (!caso) throw new ErroFluxo(404, 'Caso não encontrado.');
      const [tarefas, docs, publicacao, desfazer, mesmoProcesso] = await Promise.all([
        tx.buscar<Tarefa>('tarefas', 'casoId', casoId),
        tx.buscar<DocumentoPendente>('documentosPendentes', 'casoId', casoId),
        op.publicacaoId ? tx.ler<Publicacao>('publicacoes', op.publicacaoId) : null,
        tx.ler<DocDesfazer>('desfazer', casoId),
        op.numeroProcesso ? tx.buscar<Caso>('casos', 'numeroProcesso', op.numeroProcesso) : [],
      ]);
      if (caso.operacaoId && caso.operacaoId !== travaMinha) {
        throw new ErroFluxo(409, 'Este caso está sendo movido agora. Aguarde alguns segundos.', 'em_andamento');
      }
      if (travaMinha && caso.operacaoId !== travaMinha) {
        throw new ErroFluxo(409, 'O caso mudou durante a operação. Recarregue a tela.', 'versao');
      }
      if (op.versao !== undefined && caso.versao !== op.versao) {
        throw new ErroFluxo(409, 'Outra pessoa alterou este caso. Recarregue a tela.', 'versao');
      }
      return {
        caso,
        cfg,
        usuarios,
        tarefas: tarefas.filter((t) => t.situacao === 'aberta'),
        docs: docs.filter((d) => d.situacao === 'aberto'),
        publicacao,
        desfazer,
        mesmoProcesso: mesmoProcesso.filter((c) => c.id !== casoId && c.etapa !== 'encerrado'),
        ator,
        hoje: this.hoje(),
        agora: this.agoraISO(),
      };
    };

    const gravar = (tx: Transacao, ctx: Contexto, r: Resultado, moveu: boolean): RespostaAcao => {
      const mudouEtapa = r.caso.etapa !== ctx.caso.etapa;
      const novo: Caso = {
        ...r.caso,
        versao: ctx.caso.versao + 1,
        operacaoId: null,
        operacaoEm: null,
        atualizadoEm: ctx.agora,
      };
      const pastaDe = moveu ? cfg.pastas[ctx.caso.etapa] : null;
      const pastaPara = moveu ? cfg.pastas[novo.etapa] : null;
      const idsAntes = new Set(ctx.tarefas.map((t) => t.id));

      this.gravarCaso(tx, novo);
      for (const t of r.tarefas ?? []) tx.gravar('tarefas', t);
      for (const d of r.docs ?? []) tx.gravar('documentosPendentes', d);
      if (r.publicacao) this.gravarPublicacao(tx, r.publicacao);
      for (const a of r.avisos ?? []) {
        if (a.para !== ator.id) this.gravarAviso(tx, a.para, a.texto, novo.id);
      }
      this.historico(tx, ator, {
        casoId: novo.id,
        cliente: novo.cliente,
        acao: r.acao,
        texto: r.texto,
        de: mudouEtapa ? ctx.caso.etapa : null,
        para: mudouEtapa ? novo.etapa : null,
        pastaDe,
        pastaPara,
        diasNaEtapa: mudouEtapa ? diasUteisEntre(ctx.caso.entrouNaEtapaEm, ctx.hoje, cfg.feriados) : null,
        urgente: ctx.caso.urgente,
      });
      const desfazivel = op.desfazivel === true;
      tx.gravar<DocDesfazer>('desfazer', {
        id: novo.id,
        usuarioId: ator.id,
        ate: desfazivel ? new Date(this.agora().getTime() + DESFAZER_MS).toISOString() : '',
        versaoDepois: novo.versao,
        acao: r.texto,
        antes: { ...ctx.caso, operacaoId: null, operacaoEm: null },
        tarefasAntes: ctx.tarefas,
        docsAntes: ctx.docs,
        criadas: (r.tarefas ?? []).filter((t) => !idsAntes.has(t.id)).map((t) => t.id),
      });
      return { caso: novo, texto: r.texto, pastaDe, pastaPara, desfazivel };
    };

    // Passo 1 e 2: valida; se a pasta precisa andar, trava e registra a operação.
    const opId = novoId();
    const inicio = await this.db.transacao(async (tx) => {
      const ctx = await lerContexto(tx, null);
      const r = acao(ctx);
      const precisaMover = this.pastas !== null && r.caso.etapa !== ctx.caso.etapa;
      if (!precisaMover) return { pronto: gravar(tx, ctx, r, false), mudou: r.caso.etapa !== ctx.caso.etapa };
      if (!ctx.caso.pastaDriveId) {
        throw new ErroFluxo(
          409,
          'Este caso ainda não tem pasta do Drive vinculada. Peça ao Gilmar para vincular em “Pastas no Drive”.',
          'sem_pasta'
        );
      }
      tx.criar<OperacaoDrive>('operacoesDrive', {
        id: opId,
        casoId,
        pastaDriveId: ctx.caso.pastaDriveId,
        de: ctx.caso.etapa,
        para: r.caso.etapa,
        situacao: 'pendente',
        tentativas: 1,
        criadaEm: ctx.agora,
      });
      this.gravarCaso(tx, { ...ctx.caso, operacaoId: opId, operacaoEm: ctx.agora });
      return { pastaId: ctx.caso.pastaDriveId, destino: r.caso.etapa };
    });
    if (inicio.pronto) {
      return inicio.mudou ? { ...inicio.pronto, moverPara: await this.moverAMao(inicio.pronto.caso, cfg) } : inicio.pronto;
    }

    // Passo 3: move a pasta e confirma.
    const pastas = this.pastas as GerenteDePastas;
    const pastaId = inicio.pastaId as string;
    let movimento: { origemId: string; destinoId: string };
    try {
      movimento = await pastas.mover(pastaId, cfg.pastas[inicio.destino as EtapaId]);
    } catch (e) {
      const motivo = e instanceof Error ? e.message : String(e);
      await this.liberarTrava(casoId, opId, motivo);
      this.log('ERROR', 'Falha ao mover a pasta no Drive.', { operacao: opId, motivo });
      const avisar = usuarios.filter((u) => u.ativo && (u.perfil === 'gestor' || u.perfil === 'visao')).map((u) => u.id);
      await this.avisar(avisar, 'O Drive falhou ao mover uma pasta. A etapa não foi concluída.', `drive-falha-${this.hoje()}`).catch(() => undefined);
      throw new ErroFluxo(
        502,
        `A etapa não foi concluída porque o Drive não moveu a pasta. ${motivo}`,
        'drive'
      );
    }

    // Passos 4 e 5: caso, tarefas, histórico e operação na mesma transação.
    try {
      return await this.db.transacao(async (tx) => {
        const ctx = await lerContexto(tx, opId);
        const operacao = await tx.ler<OperacaoDrive>('operacoesDrive', opId);
        const r = acao(ctx);
        const resposta = gravar(tx, ctx, r, true);
        if (operacao) tx.gravar('operacoesDrive', { ...operacao, situacao: 'concluida' as const });
        return resposta;
      });
    } catch (e) {
      let motivo = e instanceof Error ? e.message : String(e);
      try {
        await pastas.desfazerMovimento(pastaId, movimento);
      } catch (e2) {
        motivo += ` | A pasta não voltou para a origem: ${e2 instanceof Error ? e2.message : String(e2)}`;
      }
      await this.liberarTrava(casoId, opId, motivo).catch(() => undefined);
      this.log('ERROR', 'Falha ao gravar a etapa depois de mover a pasta.', { operacao: opId, motivo });
      if (e instanceof ErroFluxo) throw e;
      throw new ErroFluxo(500, 'A etapa não foi concluída e a pasta voltou para o lugar. Tente de novo.', 'banco');
    }
  }

  /** Com o Drive só em leitura: a pasta já serve à etapa nova? Se não, para onde vai. */
  private async moverAMao(caso: Caso, cfg: Configuracao): Promise<string | null> {
    const { leitor } = this;
    if (this.pastas || !leitor || !caso.pastaDriveId) return null;
    const conferir = async () => {
      if (serveParaEtapa(await leitor.lugar(caso.pastaDriveId!), caso.etapa, cfg)) return null;
      return nomeNoDrive(await leitor.nomesDasEtapas(), caso.etapa, cfg);
    };
    let relogio: NodeJS.Timeout | undefined;
    const limite = new Promise<null>((ok) => (relogio = setTimeout(() => ok(null), ESPERA_AVISO_PASTA_MS)));
    // Sem resposta do Drive não há aviso agora; a verificação diária aponta a pasta.
    return Promise.race([conferir().catch(() => null), limite]).finally(() => clearTimeout(relogio));
  }

  private liberarTrava(casoId: string, opId: string, erro: string) {
    return this.db.transacao(async (tx) => {
      const caso = await tx.ler<Caso>('casos', casoId);
      const operacao = await tx.ler<OperacaoDrive>('operacoesDrive', opId);
      if (operacao) tx.gravar('operacoesDrive', { ...operacao, situacao: 'falhou' as const, erro: erro.slice(0, 500) });
      if (caso?.operacaoId === opId) this.gravarCaso(tx, { ...caso, operacaoId: null, operacaoEm: null });
    });
  }

  /** Servidor reiniciado no meio de uma mudança: devolve a pasta à etapa registrada e solta o caso. */
  private async recuperarTrava(casoId: string, cfg: Configuracao): Promise<void> {
    const caso = await this.db.ler<Caso>('casos', casoId);
    if (!caso?.operacaoId || !caso.operacaoEm) return;
    if (this.agora().getTime() - Date.parse(caso.operacaoEm) < TRAVA_EXPIRA_MS) return;
    if (this.pastas && caso.pastaDriveId) {
      try {
        await this.pastas.mover(caso.pastaDriveId, cfg.pastas[caso.etapa]);
      } catch (e) {
        throw new ErroFluxo(502, `Uma mudança anterior ficou pela metade e o Drive não respondeu. ${e instanceof Error ? e.message : ''}`, 'drive');
      }
    }
    await this.liberarTrava(casoId, caso.operacaoId, 'Operação interrompida; pasta devolvida à etapa registrada.');
  }

  // --------------------------------------------------- Peças usadas nas ações

  private exigirResponsavel(ctx: Contexto) {
    if (!ctx.ator.ativo || ctx.caso.responsavelId !== ctx.ator.id) {
      throw new ErroFluxo(403, 'Este caso não está com você.');
    }
  }

  private exigirItens(ctx: Contexto, itens: unknown) {
    const marcados = new Set(Array.isArray(itens) ? itens.map(String) : []);
    const falta = itensObrigatorios(ctx.caso).filter((i) => !marcados.has(i.id));
    if (falta.length) throw new ErroFluxo(400, `Falta marcar: ${falta.map((f) => f.texto).join('; ')}.`);
  }

  private irPara(ctx: Contexto, caso: Caso, para: EtapaId): Caso {
    const novo: Caso = {
      ...caso,
      etapa: para,
      etapaOrigem: null,
      responsavelId: ctx.cfg.responsaveis[para as EtapaTrabalho] ?? null,
      responsavelOrigemId: null,
      substituido: false,
      entrouNaEtapaEm: ctx.hoje,
      pausado: false,
      pausadoEm: null,
      prazoRestante: null,
      faltaDocumento: null,
      motivoDevolucao: null,
      devolvidoPor: null,
      prontoParaAssinar: false,
      preparadoPor: para === 'ativo' ? caso.preparadoPor ?? null : null,
    };
    const dias = prazoDaEtapa(novo, ctx.cfg);
    novo.prazoEm = dias === null ? null : somarDiasUteis(ctx.hoje, dias, ctx.cfg.feriados);
    return novo;
  }

  private retomar(ctx: Contexto, caso: Caso): Caso {
    const voltou = caso.etapa === 'pendente_documentacao';
    if (voltou && !caso.etapaOrigem) throw new ErroFluxo(409, 'O caso não tem etapa de origem registrada.');
    return {
      ...caso,
      etapa: voltou ? (caso.etapaOrigem as EtapaId) : caso.etapa,
      etapaOrigem: null,
      responsavelId: voltou ? caso.responsavelOrigemId ?? null : caso.responsavelId,
      responsavelOrigemId: null,
      prazoEm:
        typeof caso.prazoRestante === 'number'
          ? somarDiasUteis(ctx.hoje, caso.prazoRestante, ctx.cfg.feriados)
          : caso.prazoEm,
      pausado: false,
      pausadoEm: null,
      prazoRestante: null,
      faltaDocumento: null,
    };
  }

  private nome = (ctx: Contexto, id: string | null | undefined) =>
    ctx.usuarios.find((u) => u.id === id)?.nome ?? 'ninguém';

  private fechar = (ctx: Contexto, t: Tarefa, situacao: 'concluida' | 'cancelada' = 'concluida', registro?: string): Tarefa => ({
    ...t,
    situacao,
    concluidaEm: ctx.agora,
    concluidaPor: ctx.ator.id,
    registro: registro || null,
  });

  // -------------------------------------------------------------- Ações do caso

  concluir(
    casoId: string,
    ator: Usuario,
    p: { versao: number; itens?: unknown; tipo?: unknown; rito?: unknown; numeroProcesso?: unknown }
  ) {
    const numero = formatarProcesso(p.numeroProcesso as string);
    return this.executar(
      casoId,
      ator,
      (ctx) => {
        this.exigirResponsavel(ctx);
        const caso = { ...ctx.caso };
        if (!ateProtocolo(caso.etapa)) throw new ErroFluxo(409, 'Esta etapa não pode ser concluída por aqui.');
        if (caso.pausado) throw new ErroFluxo(409, 'O caso está pausado aguardando documentos.');
        if (caso.etapa === 'contrato') {
          if (p.tipo !== 'acao_nova' && p.tipo !== 'execucao') throw new ErroFluxo(400, 'Informe o tipo do caso.');
          caso.tipo = p.tipo as TipoCaso;
        }
        if (caso.etapa === 'execucao') {
          if (p.rito !== 'prisao' && p.rito !== 'penhora') {
            throw new ErroFluxo(400, 'Defina o rito: prisão ou penhora.');
          }
          caso.rito = p.rito as Rito;
          if (caso.rito === 'prisao') caso.urgente = true;
        }
        if (caso.etapa === 'protocolo') {
          if (!assina(ctx.ator)) {
            throw new ErroFluxo(403, 'O protocolo só pode ser registrado pelo advogado que assina.');
          }
          if (!numero) throw new ErroFluxo(400, 'Informe o número completo do processo: 0000000-00.0000.0.00.0000.');
          if (!digitoProcessoConfere(numero)) {
            throw new ErroFluxo(400, 'O dígito verificador não confere. Revise o número do processo.');
          }
          const outro = ctx.mesmoProcesso.find((c) => c.id !== caso.casoOrigemId);
          if (outro) throw new ErroFluxo(409, `Este número já está no caso de ${outro.cliente}.`);
          caso.numeroProcesso = numero;
        }
        this.exigirItens(ctx, p.itens);
        const para = proximaEtapa(caso);
        if (!para) throw new ErroFluxo(409, 'Transição não permitida.');
        const novo = this.irPara(ctx, caso, para);
        return {
          caso: novo,
          acao: 'concluir',
          texto: `${defEtapa(ctx.caso.etapa).feito}: ${caso.cliente}`,
          avisos: [{ para: novo.responsavelId, texto: `Caso novo em ${defEtapa(para).nome}: ${caso.cliente}.` }],
        };
      },
      { versao: p.versao, desfazivel: true, ...(numero ? { numeroProcesso: numero } : {}) }
    );
  }

  devolver(casoId: string, ator: Usuario, p: { versao: number; para?: unknown; motivo?: unknown }) {
    const motivo = texto(p.motivo, 500);
    return this.executar(
      casoId,
      ator,
      (ctx) => {
        this.exigirResponsavel(ctx);
        if (!motivo) throw new ErroFluxo(400, 'Escreva o motivo para devolver.');
        if (ctx.caso.pausado) throw new ErroFluxo(409, 'O caso está pausado aguardando documentos.');
        const para = p.para as EtapaId;
        if (!etapasParaDevolver(ctx.caso).includes(para)) throw new ErroFluxo(409, 'Este caso não pode voltar para essa etapa.');
        const novo = this.irPara(ctx, ctx.caso, para);
        novo.motivoDevolucao = motivo;
        novo.devolvidoPor = ctx.ator.nome;
        return {
          caso: novo,
          acao: 'devolver',
          texto: `Devolveu ${novo.cliente}: ${motivo}`,
          avisos: [{ para: novo.responsavelId, texto: `${ctx.ator.nome} devolveu ${novo.cliente}. Motivo: ${motivo}` }],
        };
      },
      { versao: p.versao, desfazivel: true }
    );
  }

  marcarUrgencia(casoId: string, ator: Usuario, p: { versao: number; urgente?: unknown }) {
    return this.executar(
      casoId,
      ator,
      (ctx) => {
        this.exigirResponsavel(ctx);
        if (ctx.caso.etapa !== 'contrato' && ctx.caso.etapa !== 'execucao') {
          throw new ErroFluxo(409, 'A urgência é marcada no contrato ou na execução.');
        }
        const caso = { ...ctx.caso, urgente: p.urgente === true };
        const { feriados } = ctx.cfg;
        const dias = prazoDaEtapa(caso, ctx.cfg);
        if (dias !== null) caso.prazoEm = somarDiasUteis(caso.entrouNaEtapaEm, dias, feriados);
        // Pausado: muda o que resta da etapa e até quando se espera o cliente.
        if (caso.pausado && caso.prazoEm && caso.pausadoEm) caso.prazoRestante = diasUteisEntre(caso.pausadoEm, caso.prazoEm, feriados);
        const espera = limiteDocumentos(caso.urgente, ctx.cfg);
        return {
          caso,
          docs: ctx.docs.map((d) => ({ ...d, limiteEm: somarDiasUteis(d.solicitadoEm, espera, feriados) })),
          acao: 'urgencia',
          texto: `${caso.urgente ? 'Marcou como urgente' : 'Retirou a urgência'}: ${caso.cliente}`,
        };
      },
      { versao: p.versao }
    );
  }

  faltamDocumentos(casoId: string, ator: Usuario, p: { versao: number; descricao?: unknown }) {
    const falta = texto(p.descricao, 500);
    return this.executar(
      casoId,
      ator,
      (ctx) => {
        this.exigirResponsavel(ctx);
        if (!ateProtocolo(ctx.caso.etapa)) throw new ErroFluxo(409, 'O prazo desta etapa não pode ser pausado.');
        if (ctx.caso.pausado) throw new ErroFluxo(409, 'O caso já está aguardando documentos.');
        if (!falta) throw new ErroFluxo(400, 'Escreva o que falta para pedir ao cliente.');
        const caso: Caso = {
          ...ctx.caso,
          pausado: true,
          pausadoEm: ctx.hoje,
          prazoRestante: ctx.caso.prazoEm ? diasUteisEntre(ctx.hoje, ctx.caso.prazoEm, ctx.cfg.feriados) : null,
          faltaDocumento: falta,
        };
        const cobrador = ctx.cfg.cobraDocumentos;
        return {
          caso,
          tarefas: [this.novaTarefa(ctx, caso, 'cobrar_documentos', cobrador, `Pedir ao cliente: ${falta}`)],
          docs: [
            {
              id: novoId(),
              casoId,
              descricao: falta,
              solicitadoPor: ctx.ator.id,
              solicitadoEm: ctx.hoje,
              limiteEm: somarDiasUteis(ctx.hoje, limiteDocumentos(caso.urgente, ctx.cfg), ctx.cfg.feriados),
              situacao: 'aberto',
            },
          ],
          acao: 'faltam_documentos',
          texto: `Pediu documentos de ${caso.cliente}: ${falta}`,
          avisos: [{ para: cobrador, texto: `Cobrar documentos de ${caso.cliente}: ${falta}` }],
        };
      },
      { versao: p.versao, desfazivel: true }
    );
  }

  async passarSubstituto(casoId: string, ator: Usuario, p: { versao: number }) {
    this.exigir(ator, 'passarSubstituto');
    return this.executar(
      casoId,
      ator,
      (ctx) => {
        const et = ctx.caso.etapa as EtapaTrabalho;
        const titular = ctx.cfg.responsaveis[et];
        const substituto = ctx.cfg.substitutos[et];
        if (!titular || !substituto) throw new ErroFluxo(409, 'Esta etapa não tem substituto.');
        const vaiPara = ctx.caso.responsavelId === titular ? substituto : titular;
        const pessoa = ctx.usuarios.find((u) => u.id === vaiPara);
        if (!pessoa?.ativo) throw new ErroFluxo(409, `${pessoa?.nome ?? vaiPara} está sem acesso ao painel.`);
        const caso = { ...ctx.caso, responsavelId: vaiPara, substituido: vaiPara !== titular };
        return {
          caso,
          tarefas: ctx.tarefas.filter((t) => t.tipo === 'emenda').map((t) => ({ ...t, responsavelId: vaiPara })),
          acao: 'passar_substituto',
          texto: `Passou ${caso.cliente} (${defEtapa(et).nome.toLowerCase()}) para ${pessoa.nome}`,
          avisos: [{ para: vaiPara, texto: `${ctx.ator.nome} passou ${caso.cliente} para você.` }],
        };
      },
      { versao: p.versao, desfazivel: true }
    );
  }

  prepararProtocolo(casoId: string, ator: Usuario, p: { versao: number; itens?: unknown; assinaId?: unknown }) {
    return this.executar(
      casoId,
      ator,
      (ctx) => {
        this.exigirResponsavel(ctx);
        if (ctx.caso.etapa !== 'protocolo') throw new ErroFluxo(409, 'O caso não está no protocolo.');
        if (ctx.caso.pausado) throw new ErroFluxo(409, 'O caso está pausado aguardando documentos.');
        this.exigirItens(ctx, p.itens);
        const quem = ctx.usuarios.find((u) => u.id === p.assinaId && u.ativo && assina(u));
        if (!quem) throw new ErroFluxo(400, 'Escolha quem vai assinar.');
        const caso: Caso = {
          ...ctx.caso,
          responsavelId: quem.id,
          substituido: quem.id !== ctx.cfg.responsaveis.protocolo,
          preparadoPor: ctx.ator.nome,
          prontoParaAssinar: true,
        };
        return {
          caso,
          acao: 'preparar_protocolo',
          texto: `Preparou o protocolo de ${caso.cliente} para assinatura de ${quem.nome}`,
          avisos: [{ para: quem.id, texto: `${caso.cliente} está pronto para você assinar.` }],
        };
      },
      { versao: p.versao, desfazivel: true }
    );
  }

  desfazer(casoId: string, ator: Usuario) {
    return this.executar(casoId, ator, (ctx) => {
      const d = ctx.desfazer;
      if (!d || !d.ate || d.usuarioId !== ctx.ator.id || d.ate < ctx.agora || d.versaoDepois !== ctx.caso.versao) {
        throw new ErroFluxo(409, 'Não dá mais para desfazer esta ação.');
      }
      const criadas = ctx.tarefas.filter((t) => d.criadas.includes(t.id));
      const docsAntes = new Set(d.docsAntes.map((x) => x.id));
      return {
        caso: d.antes,
        tarefas: [...d.tarefasAntes, ...criadas.map((t) => this.fechar(ctx, t, 'cancelada'))],
        docs: [
          ...d.docsAntes,
          ...ctx.docs.filter((x) => !docsAntes.has(x.id)).map((x) => ({ ...x, situacao: 'dispensado' as const })),
        ],
        acao: 'desfazer',
        texto: `Desfez: ${d.acao}`,
        avisos: [{ para: ctx.caso.responsavelId, texto: `${ctx.ator.nome} desfez a última mudança em ${ctx.caso.cliente}.` }],
      };
    });
  }

  editar(casoId: string, ator: Usuario, p: Record<string, unknown> & { versao: number }) {
    const numero = p.numeroProcesso ? formatarProcesso(String(p.numeroProcesso)) : null;
    return this.executar(
      casoId,
      ator,
      (ctx) => {
        const geral = pode(ctx.ator, 'verTudo');
        if (!geral) this.exigirResponsavel(ctx);
        const caso = { ...ctx.caso };
        if ('telefone' in p) caso.telefone = texto(p.telefone, 40);
        if ('notas' in p) caso.notas = bloco(p.notas, 4000);
        if ('avisos' in p && Array.isArray(p.avisos)) {
          caso.avisos = p.avisos.map((a) => texto(a, 80)).filter(Boolean).slice(0, 12);
        }
        if ('assunto' in p) caso.assunto = texto(p.assunto, 120) || caso.assunto;
        if (geral && 'cliente' in p) caso.cliente = texto(p.cliente, 160) || caso.cliente;
        if (geral && p.numeroProcesso) {
          if (!numero || !digitoProcessoConfere(numero)) throw new ErroFluxo(400, 'Número do processo inválido.');
          const outro = ctx.mesmoProcesso.find((c) => c.id !== caso.casoOrigemId);
          if (outro) throw new ErroFluxo(409, `Este número já está no caso de ${outro.cliente}.`);
          caso.numeroProcesso = numero;
        }
        return { caso, acao: 'editar', texto: `Atualizou o cadastro de ${caso.cliente}` };
      },
      { versao: p.versao, ...(numero ? { numeroProcesso: numero } : {}) }
    );
  }

  // --------------------------------------------------------------- Caso novo

  /** Cria pasta e caso. A chave impede que dois cliques criem duas pastas. */
  private async criarComPasta(
    chave: string,
    ator: Usuario,
    cliente: string,
    etapaInicial: EtapaId,
    pastaExistente: string | null,
    gravar: (tx: Transacao, pastaId: string | null, cfg: Configuracao) => Promise<Caso>
  ): Promise<Caso> {
    const cfg = await this.config();
    const opId = idSeguro(`criar-${chave}`);
    let pastaId = pastaExistente;
    if (pastaExistente) {
      const leitor = this.exigirLeitura();
      try {
        await leitor.pastaDoCliente(pastaExistente);
      } catch (e) {
        throw new ErroFluxo(400, e instanceof Error ? e.message : 'Pasta inválida.', 'drive');
      }
    }
    const anterior = await this.db.transacao(async (tx) => {
      const op = await tx.ler<OperacaoDrive>('operacoesDrive', opId);
      const agora = this.agoraISO();
      if (op?.situacao === 'concluida') throw new ErroFluxo(409, 'Este caso já foi criado.', 'repetido');
      if (op?.situacao === 'pendente' && Date.parse(agora) - Date.parse(op.criadaEm) < TRAVA_EXPIRA_MS) {
        throw new ErroFluxo(409, 'O caso já está sendo criado.', 'em_andamento');
      }
      tx.gravar<OperacaoDrive>('operacoesDrive', {
        id: opId,
        casoId: idSeguro(chave),
        pastaDriveId: null,
        de: null,
        para: etapaInicial,
        situacao: 'pendente',
        tentativas: (op?.tentativas ?? 0) + 1,
        pastaCriadaId: op?.pastaCriadaId ?? null,
        criadaEm: agora,
      });
      return op;
    });
    const anotar = (m: Partial<OperacaoDrive>) =>
      this.db.transacao(async (tx) => {
        const op = await tx.ler<OperacaoDrive>('operacoesDrive', opId);
        if (op) tx.gravar('operacoesDrive', { ...op, ...m });
      });
    if (!pastaId && this.pastas) {
      pastaId = anterior?.pastaCriadaId ?? null;
      if (!pastaId) {
        try {
          pastaId = await this.pastas.criarPastaDoCliente(cliente, cfg.pastas[etapaInicial]);
        } catch (e) {
          const motivo = e instanceof Error ? e.message : String(e);
          await anotar({ situacao: 'falhou', erro: motivo.slice(0, 500) });
          throw new ErroFluxo(502, `O caso não foi criado porque o Drive falhou. ${motivo}`, 'drive');
        }
        await anotar({ pastaCriadaId: pastaId });
      }
    }
    try {
      const caso = await this.db.transacao((tx) => gravar(tx, pastaId, cfg));
      await anotar({ situacao: 'concluida', pastaDriveId: pastaId });
      return caso;
    } catch (e) {
      await anotar({ situacao: 'falhou', erro: (e instanceof Error ? e.message : String(e)).slice(0, 500) }).catch(() => undefined);
      throw e;
    }
  }

  private casoBase(p: { id: string; cliente: string; etapa: EtapaId; cfg: Configuracao; hoje: string } & Partial<Caso>): Caso {
    const { cfg, hoje, ...dados } = p;
    const agora = this.agoraISO();
    const c: Caso = {
      assunto: 'Alimentos',
      tipo: 'acao_nova',
      responsavelId: cfg.responsaveis[p.etapa as EtapaTrabalho] ?? null,
      substituido: false,
      urgente: false,
      entrouNaEtapaEm: hoje,
      prazoEm: null,
      pausado: false,
      versao: 1,
      criadoEm: agora,
      atualizadoEm: agora,
      ...dados,
    };
    const dias = prazoDaEtapa(c, cfg);
    if (c.prazoEm === null && dias !== null) c.prazoEm = somarDiasUteis(hoje, dias, cfg.feriados);
    return c;
  }

  async criarCaso(
    ator: Usuario,
    p: { chave?: unknown; cliente?: unknown; telefone?: unknown; assunto?: unknown; tipo?: unknown; urgente?: unknown; pastaDriveId?: unknown; notas?: unknown },
    /** Contrato lido do ZapSign pelo servidor. Nunca vem da tela. */
    contrato: ContratoAssinado | null = null
  ): Promise<Caso> {
    this.exigir(ator, 'criarCaso');
    const cliente = texto(p.cliente, 160);
    if (cliente.length < 3) throw new ErroFluxo(400, 'Informe o nome do cliente.');
    // O mesmo contrato aberto por duas pessoas vira um caso só.
    const chave = idSeguro(contrato ? `zap-${contrato.token}` : texto(p.chave, 80));
    if (chave.length < 8) throw new ErroFluxo(400, 'Pedido inválido. Recarregue a tela.');
    return this.criarComPasta(chave, ator, cliente, 'contrato', idDePasta(p.pastaDriveId), async (tx, pastaId, cfg) => {
      const usada = pastaId ? await tx.buscar<Caso>('casos', 'pastaDriveId', pastaId) : [];
      if (usada.length) throw new ErroFluxo(409, `Esta pasta já é do caso de ${usada[0].cliente}.`);
      const caso = this.casoBase({
        id: chave,
        cliente,
        telefone: texto(p.telefone, 40),
        assunto: texto(p.assunto, 120) || 'Alimentos',
        notas: bloco(p.notas, 4000),
        tipo: p.tipo === 'execucao' ? 'execucao' : 'acao_nova',
        urgente: p.urgente === true,
        etapa: 'contrato',
        pastaDriveId: pastaId,
        contratoAssinadoEm: contrato?.assinadoEm ?? null,
        cfg,
        hoje: this.hoje(),
      });
      const tratados = contrato ? await tx.ler<ContratosTratados>('configuracoes', 'contratos_tratados') : null;
      this.gravarCaso(tx, caso, true);
      if (contrato) this.marcarContrato(tx, tratados, contrato);
      this.historico(tx, ator, { casoId: caso.id, cliente, acao: 'criar', texto: `Abriu o caso de ${cliente}`, para: 'contrato', pastaPara: pastaId ? cfg.pastas.contrato : null });
      if (caso.responsavelId !== ator.id) this.gravarAviso(tx, caso.responsavelId, `Contrato novo: ${cliente}.`, caso.id);
      return caso;
    });
  }

  // ------------------------------------------------ Contratos assinados

  private marcarContrato(tx: Transacao, atual: ContratosTratados | null, c: ContratoAssinado) {
    const hoje = this.hoje();
    // Só os recentes interessam: os antigos já saem da fila pela data.
    const limite = hojeSP(new Date(this.agora().getTime() - 120 * 86_400_000));
    const tokens = Object.fromEntries(Object.entries(atual?.tokens ?? {}).filter(([, dia]) => dia >= limite));
    for (const t of c.tokens) tokens[t] = hoje;
    tx.gravar<ContratosTratados>('configuracoes', { id: 'contratos_tratados', tokens });
  }

  /** Contratos assinados que ainda não têm caso. */
  async contratosParaAbrir(ator: Usuario, contratos: ContratoAssinado[]): Promise<ContratoNaFila[]> {
    this.exigir(ator, 'criarCaso');
    const [{ casos }, tratados] = await Promise.all([
      this.listas(),
      this.db.ler<ContratosTratados>('configuracoes', 'contratos_tratados'),
    ]);
    return contratosNaFila(contratos, casos, new Set(Object.keys(tratados?.tokens ?? {})), this.hoje());
  }

  /** Tira da fila um contrato que não é caso novo. O contrato no ZapSign não muda. */
  async dispensarContrato(ator: Usuario, contrato: ContratoAssinado): Promise<void> {
    this.exigir(ator, 'criarCaso');
    await this.db.transacao(async (tx) => {
      const tratados = await tx.ler<ContratosTratados>('configuracoes', 'contratos_tratados');
      if (tratados?.tokens[contrato.token]) throw new ErroFluxo(409, 'Este contrato já saiu da fila.');
      this.marcarContrato(tx, tratados, contrato);
      this.historico(tx, ator, { cliente: contrato.cliente, acao: 'dispensar_contrato', texto: `Dispensou o contrato assinado de ${contrato.cliente}: não é caso novo` });
    });
  }

  async abrirExecucao(casoId: string, ator: Usuario, p: { versao: number; confirmar?: unknown }): Promise<Caso> {
    this.exigir(ator, 'abrirExecucao');
    const conferir = async (ler: Pick<Transacao, 'ler' | 'buscar'>) => {
      const origem = await ler.ler<Caso>('casos', casoId);
      const irmas = await ler.buscar<Caso>('casos', 'casoOrigemId', casoId);
      if (!origem) throw new ErroFluxo(404, 'Caso não encontrado.');
      if (origem.etapa !== 'ativo') throw new ErroFluxo(409, 'A execução só pode ser aberta a partir de um processo ativo.');
      if (origem.versao !== p.versao) throw new ErroFluxo(409, 'Outra pessoa alterou este caso. Recarregue a tela.', 'versao');
      if (irmas.some((c) => c.etapa !== 'encerrado') && !(p.confirmar === true && pode(ator, 'configurar'))) {
        throw new ErroFluxo(409, 'Já existe uma execução aberta para este processo. Só o Gilmar pode abrir outra.', 'execucao_existente');
      }
      return origem;
    };
    const previa = await conferir(this.db);
    return this.criarComPasta(`exec-${casoId}-${p.versao}`, ator, previa.cliente, 'execucao', null, async (tx, pastaId, cfg) => {
      const origem = await conferir(tx);
      const caso = this.casoBase({
        id: novoId(),
        cliente: origem.cliente,
        telefone: origem.telefone ?? '',
        assunto: 'Execução de alimentos',
        tipo: 'execucao',
        etapa: 'execucao',
        casoOrigemId: origem.id,
        processoOrigem: origem.numeroProcesso ?? null,
        pastaDriveId: pastaId,
        cfg,
        hoje: this.hoje(),
      });
      this.gravarCaso(tx, caso, true);
      this.gravarCaso(tx, { ...origem, versao: origem.versao + 1, atualizadoEm: this.agoraISO() });
      this.historico(tx, ator, {
        casoId: caso.id,
        cliente: caso.cliente,
        acao: 'abrir_execucao',
        texto: `Abriu a execução de ${caso.cliente}`,
        para: 'execucao',
        pastaPara: pastaId ? cfg.pastas.execucao : null,
      });
      this.gravarAviso(tx, caso.responsavelId, `Execução nova: ${caso.cliente}.`, caso.id);
      return caso;
    });
  }

  // ----------------------------------------------------------------- Tarefas

  private async tarefaAberta(id: string, ator: Usuario): Promise<Tarefa> {
    const t = await this.db.ler<Tarefa>('tarefas', id);
    if (!t) throw new ErroFluxo(404, 'Tarefa não encontrada.');
    if (!ator.ativo || t.responsavelId !== ator.id) throw new ErroFluxo(403, 'Esta tarefa não está com você.');
    if (t.situacao !== 'aberta') throw new ErroFluxo(409, 'Esta tarefa já foi concluída.');
    return t;
  }

  async concluirTarefa(id: string, ator: Usuario, p: { itens?: unknown; registro?: unknown }): Promise<RespostaAcao | null> {
    const t = await this.tarefaAberta(id, ator);
    const registro = texto(p.registro, 1000);
    if (t.tipo === 'decidir_sem_resposta') throw new ErroFluxo(400, 'Escolha uma das três opções.');
    if (!t.casoId) {
      await this.db.transacao(async (tx) => {
        const atual = await tx.ler<Tarefa>('tarefas', id);
        if (atual?.situacao !== 'aberta') throw new ErroFluxo(409, 'Esta tarefa já foi concluída.');
        tx.gravar<Tarefa>('tarefas', { ...atual, situacao: 'concluida', concluidaEm: this.agoraISO(), concluidaPor: ator.id, registro: registro || null });
        this.marcar(tx);
        this.historico(tx, ator, { cliente: t.cliente, acao: 'tarefa', texto: `Concluiu ${NOME_TAREFA[t.tipo].toLowerCase()}: ${t.cliente}${registro ? ` (${registro})` : ''}` });
      });
      return null;
    }
    return this.executar(
      t.casoId,
      ator,
      (ctx) => {
        const tarefa = ctx.tarefas.find((x) => x.id === id);
        if (!tarefa) throw new ErroFluxo(409, 'Esta tarefa já foi concluída.');
        const fechada = this.fechar(ctx, tarefa, 'concluida', registro);
        const base = `Concluiu ${NOME_TAREFA[tarefa.tipo].toLowerCase()}: ${ctx.caso.cliente}`;

        if (tarefa.tipo === 'cobrar_documentos') {
          const caso = this.retomar(ctx, ctx.caso);
          const ligadas = ctx.tarefas.filter((x) => x.tipo === 'decidir_sem_resposta' || x.tipo === 'aviso_caso_parado');
          return {
            caso,
            tarefas: [fechada, ...ligadas.map((x) => this.fechar(ctx, x, 'cancelada'))],
            docs: ctx.docs.map((d) => ({ ...d, situacao: 'recebido' as const, recebidoEm: ctx.hoje })),
            acao: 'documentos_recebidos',
            texto: `Recebeu os documentos de ${caso.cliente}`,
            avisos: [{ para: caso.responsavelId, texto: `Documentos de ${caso.cliente} chegaram. O prazo voltou a contar.` }],
          };
        }

        if (tarefa.tipo === 'emenda') {
          if (!Array.isArray(p.itens) || !p.itens.includes('emenda_protocolada')) {
            throw new ErroFluxo(400, 'Marque que a emenda foi protocolada.');
          }
          const restantes = ctx.tarefas.filter((x) => x.tipo === 'emenda' && x.id !== id);
          const prazos = restantes.map((x) => x.prazoEm).filter((x): x is string => Boolean(x)).sort();
          return {
            caso: restantes.length
              ? { ...ctx.caso, prazoEm: prazos[0] ?? ctx.caso.prazoEm }
              : ctx.caso.etapa === 'emenda'
                ? this.irPara(ctx, ctx.caso, 'ativo')
                : ctx.caso,
            tarefas: [fechada],
            acao: 'concluir_emenda',
            texto: `Concluiu a emenda: ${ctx.caso.cliente}${restantes.length ? ` (falta${restantes.length > 1 ? 'm' : ''} ${restantes.length})` : ''}`,
          };
        }
        return { caso: ctx.caso, tarefas: [fechada], acao: 'tarefa', texto: registro ? `${base} (${registro})` : base };
      },
      { desfazivel: true }
    );
  }

  async decidir(id: string, ator: Usuario, opcao: unknown): Promise<RespostaAcao> {
    this.exigir(ator, 'decidirSemDocumentos');
    const t = await this.tarefaAberta(id, ator);
    if (t.tipo !== 'decidir_sem_resposta' || !t.casoId) throw new ErroFluxo(400, 'Esta tarefa não pede decisão.');
    return this.executar(
      t.casoId,
      ator,
      (ctx) => {
        const tarefa = ctx.tarefas.find((x) => x.id === id);
        if (!tarefa || ctx.caso.etapa !== 'pendente_documentacao') throw new ErroFluxo(409, 'Este caso já teve decisão.');
        const cliente = ctx.caso.cliente;
        if (opcao === 'insistir') {
          const dias = limiteDocumentos(ctx.caso.urgente, ctx.cfg);
          return {
            caso: ctx.caso,
            tarefas: [this.fechar(ctx, tarefa)],
            docs: ctx.docs.map((d) => ({ ...d, solicitadoEm: ctx.hoje, limiteEm: somarDiasUteis(ctx.hoje, dias, ctx.cfg.feriados) })),
            acao: 'insistir',
            texto: `Mandou insistir com ${cliente} por mais ${dias} dias úteis`,
            avisos: [{ para: ctx.cfg.cobraDocumentos, texto: `Continue cobrando os documentos de ${cliente}.` }],
          };
        }
        const docs = ctx.docs.map((d) => ({ ...d, situacao: 'dispensado' as const }));
        const tarefas = ctx.tarefas.map((x) => this.fechar(ctx, x, x.id === id ? 'concluida' : 'cancelada'));
        if (opcao === 'seguir') {
          // Só fecha o que nasceu da falta de documento; audiência e decisão continuam.
          const daFalta: TipoTarefa[] = ['cobrar_documentos', 'aviso_caso_parado', 'decidir_sem_resposta'];
          const caso = this.retomar(ctx, ctx.caso);
          return {
            caso,
            docs,
            tarefas: tarefas.filter((x) => daFalta.includes(x.tipo)),
            acao: 'seguir_sem_documento',
            texto: `Mandou seguir sem o documento: ${cliente}`,
            avisos: [{ para: caso.responsavelId, texto: `${cliente} voltou para você. Siga sem o documento.` }],
          };
        }
        if (opcao === 'encerrar') {
          return { caso: this.irPara(ctx, ctx.caso, 'encerrado'), docs, tarefas, acao: 'encerrar', texto: `Encerrou o caso de ${cliente}` };
        }
        throw new ErroFluxo(400, 'Escolha insistir, seguir ou encerrar.');
      },
      { desfazivel: true }
    );
  }

  // ------------------------------------------------------------- Publicações

  /** Guarda publicação nova. A mesma publicação buscada duas vezes entra uma vez. */
  async receberPublicacao(
    p: Pick<Publicacao, 'numeroProcesso' | 'tribunal' | 'dataDisponibilizacao' | 'teor' | 'fonte'> & {
      idFonte?: string | null;
      orgao?: string;
      link?: string | null;
    },
    ator: Usuario = SISTEMA
  ): Promise<Publicacao | null> {
    const numero = formatarProcesso(p.numeroProcesso) ?? texto(p.numeroProcesso, 60);
    const teor = bloco(p.teor, 60_000);
    const chave = p.idFonte
      ? `${p.fonte}:${p.idFonte}`
      : `${numero}|${p.dataDisponibilizacao}|${normalizar(teor)}`;
    const id = crypto.createHash('sha256').update(chave).digest('hex').slice(0, 40);
    return this.db.transacao(async (tx) => {
      if (await tx.ler<Publicacao>('publicacoes', id)) return null;
      const casos = (await tx.buscar<Caso>('casos', 'numeroProcesso', numero)).sort(
        (a, b) => Number(a.etapa === 'encerrado') - Number(b.etapa === 'encerrado') || a.criadoEm.localeCompare(b.criadoEm)
      );
      const caso = casos[0] ?? null;
      const pub: Publicacao = {
        id,
        numeroProcesso: numero,
        casoId: caso?.id ?? null,
        cliente: caso?.cliente ?? null,
        tribunal: texto(p.tribunal, 40),
        orgao: texto(p.orgao, 160),
        dataDisponibilizacao: p.dataDisponibilizacao,
        teor,
        fonte: texto(p.fonte, 40),
        link: p.link?.startsWith('https://') ? p.link.slice(0, 500) : null,
        tiposSugeridos: [],
        tiposConfirmados: [],
        situacao: !caso ? 'sem_cadastro' : semTeor(teor) ? 'sem_teor' : 'nova',
        capturadaEm: this.agoraISO(),
      };
      this.gravarPublicacao(tx, pub);
      if (ator !== SISTEMA) this.historico(tx, ator, { casoId: pub.casoId, cliente: pub.cliente ?? null, acao: 'publicacao_manual', texto: `Registrou publicação do processo ${numero}` });
      return pub;
    });
  }

  /** Grava a sugestão do Claude. Sem sugestão, a publicação vai para a fila separada. */
  sugerir(id: string, s: { tipos: TipoPublicacao[]; trecho: string; motivo: string } | null) {
    return this.db.transacao(async (tx) => {
      const p = await tx.ler<Publicacao>('publicacoes', id);
      if (!p || p.situacao === 'distribuida') return;
      if (s) this.gravarPublicacao(tx, { ...p, tiposSugeridos: s.tipos, trecho: s.trecho.slice(0, 600), motivo: s.motivo.slice(0, 400) });
      else if (p.situacao === 'nova') this.gravarPublicacao(tx, { ...p, situacao: 'nao_classificada' });
    });
  }

  async vincularPublicacao(id: string, ator: Usuario, casoId: unknown): Promise<void> {
    this.exigir(ator, 'distribuir');
    await this.db.transacao(async (tx) => {
      const p = await tx.ler<Publicacao>('publicacoes', id);
      const caso = await tx.ler<Caso>('casos', idSeguro(String(casoId ?? '')) || '-');
      if (!p) throw new ErroFluxo(404, 'Publicação não encontrada.');
      if (p.situacao === 'distribuida') throw new ErroFluxo(409, 'Esta publicação já foi distribuída.');
      if (!caso) throw new ErroFluxo(400, 'Escolha o caso.');
      if (caso.operacaoId) throw new ErroFluxo(409, 'Este caso está sendo movido agora. Aguarde alguns segundos.');
      if (caso.numeroProcesso && caso.numeroProcesso !== p.numeroProcesso) {
        throw new ErroFluxo(409, `${caso.cliente} já tem outro número de processo: ${caso.numeroProcesso}.`);
      }
      this.gravarPublicacao(tx, {
        ...p,
        casoId: caso.id,
        cliente: caso.cliente,
        situacao: semTeor(p.teor) ? 'sem_teor' : p.tiposSugeridos.length ? 'nova' : 'nao_classificada',
      });
      if (!caso.numeroProcesso) {
        this.gravarCaso(tx, { ...caso, numeroProcesso: p.numeroProcesso, versao: caso.versao + 1, atualizadoEm: this.agoraISO() });
      }
      this.historico(tx, ator, { casoId: caso.id, cliente: caso.cliente, acao: 'vincular', texto: `Vinculou o processo ${p.numeroProcesso} a ${caso.cliente}` });
    });
  }

  async distribuir(
    id: string,
    ator: Usuario,
    p: { tipos?: unknown; prazoLegal?: unknown; outroResponsavelId?: unknown; providencia?: unknown }
  ): Promise<RespostaAcao> {
    this.exigir(ator, 'distribuir', 'Só o Gilmar distribui publicações.');
    const pub = await this.db.ler<Publicacao>('publicacoes', id);
    if (!pub) throw new ErroFluxo(404, 'Publicação não encontrada.');
    if (pub.situacao === 'distribuida') throw new ErroFluxo(409, 'Esta publicação já foi distribuída.');
    if (!pub.casoId) throw new ErroFluxo(409, 'Vincule a publicação a um caso antes de distribuir.');
    const tipos = TIPOS_PUBLICACAO.filter((t) => Array.isArray(p.tipos) && p.tipos.includes(t));
    if (!tipos.length) throw new ErroFluxo(400, 'Escolha pelo menos um tipo.');
    const temEmenda = tipos.includes('emenda');
    if (temEmenda && !dataValida(p.prazoLegal)) throw new ErroFluxo(400, 'Informe a data do prazo legal da emenda.');
    if (temEmenda && (p.prazoLegal as string) < pub.dataDisponibilizacao) {
      throw new ErroFluxo(400, 'O prazo legal não pode ser anterior à publicação.');
    }
    const providencia = texto(p.providencia, 600);

    return this.executar(
      pub.casoId,
      ator,
      (ctx) => {
        const atual = ctx.publicacao;
        if (!atual || atual.situacao === 'distribuida') throw new ErroFluxo(409, 'Esta publicação já foi distribuída.');
        const resumo = providencia || atual.teor.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500);
        let caso = ctx.caso;
        const tarefas: Tarefa[] = [];
        const criar = (tipo: TipoTarefa, quem: string, extra: Partial<Tarefa> = {}) => {
          if (!ctx.usuarios.some((u) => u.id === quem && u.ativo)) {
            throw new ErroFluxo(400, `${this.nome(ctx, quem)} está sem acesso ao painel.`);
          }
          tarefas.push(this.novaTarefa(ctx, { ...caso, numeroProcesso: atual.numeroProcesso }, tipo, quem, resumo, { publicacaoId: id, ...extra }));
        };

        if (temEmenda) {
          if (caso.etapa !== 'ativo' && caso.etapa !== 'emenda') {
            throw new ErroFluxo(409, `Só processo ativo vai para emenda. Este caso está em ${defEtapa(caso.etapa).nome}.`);
          }
          const legal = p.prazoLegal as string;
          const interno = somarDiasUteis(ctx.hoje, ctx.cfg.prazos.emenda, ctx.cfg.feriados);
          const prazoEm = legal < interno ? legal : interno;
          if (caso.etapa === 'ativo') caso = { ...this.irPara(ctx, caso, 'emenda'), prazoEm };
          else caso = { ...caso, prazoEm: caso.prazoEm && caso.prazoEm < prazoEm ? caso.prazoEm : prazoEm };
          criar('emenda', caso.responsavelId ?? ctx.cfg.responsaveis.emenda, { prazoLegal: legal, prazoEm });
        }
        if (tipos.includes('decisao')) criar('decisao', ctx.cfg.recebeDecisao);
        if (tipos.includes('audiencia')) criar('audiencia', ctx.cfg.recebeAudiencia);
        if (tipos.includes('outro')) criar('outro', String(p.outroResponsavelId || ctx.ator.id));

        const quem = [...new Set(tarefas.map((t) => this.nome(ctx, t.responsavelId)))].join(' e ');
        return {
          caso,
          tarefas,
          publicacao: { ...atual, situacao: 'distribuida', tiposConfirmados: tipos, confirmadaPor: ctx.ator.id, confirmadaEm: ctx.agora },
          acao: 'distribuir',
          texto: `Distribuiu publicação de ${caso.cliente} para ${quem} (${tipos.map((t) => NOME_TIPO_PUBLICACAO[t].toLowerCase()).join(', ')})`,
          avisos: tarefas.map((t) => ({ para: t.responsavelId, texto: `${NOME_TAREFA[t.tipo]}: ${caso.cliente}.` })),
        };
      },
      { publicacaoId: id }
    );
  }

  // ------------------------------------------------------- Pastas e migração

  private exigirDrive(): GerenteDePastas {
    if (!this.pastas) throw new ErroFluxo(409, 'O painel ainda não mexe no Drive. Faça a mudança direto na pasta.');
    return this.pastas;
  }
  private exigirLeitura(): GerenteDePastas {
    if (!this.leitor) throw new ErroFluxo(409, 'O Drive ainda não está conectado ao painel.');
    return this.leitor;
  }

  /** Pasta com o nome do cliente, se houver uma só e ela estiver livre. */
  private async acharPasta(leitor: GerenteDePastas, caso: Caso, cfg: Configuracao): Promise<string> {
    const alvo = normalizar(caso.cliente);
    const iguais = (await leitor.subpastas()).flatMap(({ pasta, grupo, clientes }) =>
      clientes
        .filter((c) => normalizar(c.nome) === alvo || normalizar(separarAvisos(c.nome).cliente) === alvo)
        .map((c) => ({ id: c.id, naEtapa: serveParaEtapa(lugarDe(pasta, grupo), caso.etapa, cfg) }))
    );
    const daEtapa = iguais.filter((x) => x.naEtapa);
    const [unica, ...outras] = daEtapa.length ? daEtapa : iguais;
    if (!unica) throw new ErroFluxo(404, `Não achei no Drive uma pasta com o nome ${caso.cliente}. Cole o link dela.`);
    if (outras.length) throw new ErroFluxo(409, `Há mais de uma pasta com o nome ${caso.cliente}. Cole o link da certa.`);
    return unica.id;
  }

  async vincularPasta(casoId: string, ator: Usuario, pasta: unknown, avisos: string[] = []): Promise<void> {
    // Quem abre caso também liga a primeira pasta. Trocar a que já está ligada é do gestor.
    this.exigir(ator, 'criarCaso');
    const pastas = this.exigirLeitura();
    const caso = await this.db.ler<Caso>('casos', casoId);
    if (!caso) throw new ErroFluxo(404, 'Caso não encontrado.');
    if (caso.pastaDriveId) this.exigir(ator, 'configurar', 'Este caso já tem pasta. Quem troca é o Gilmar.');
    if (texto(pasta, 500) && !idDePasta(pasta)) throw new ErroFluxo(400, 'O link não é de uma pasta do Drive.');
    const cfg = await this.config();
    let id = idDePasta(pasta);
    try {
      if (id) await pastas.pastaDoCliente(id);
      else if (caso.pastaDriveId) throw new ErroFluxo(409, 'Este caso já tem pasta.');
      else if (this.pastas) id = await this.pastas.criarPastaDoCliente(caso.cliente, cfg.pastas[caso.etapa]);
      else id = await this.acharPasta(pastas, caso, cfg);
    } catch (e) {
      if (e instanceof ErroFluxo) throw e;
      throw new ErroFluxo(502, e instanceof Error ? e.message : 'Falha no Drive.', 'drive');
    }
    await this.db.transacao(async (tx) => {
      const atual = await tx.ler<Caso>('casos', casoId);
      const usada = (await tx.buscar<Caso>('casos', 'pastaDriveId', id as string)).filter((c) => c.id !== casoId);
      if (!atual) throw new ErroFluxo(404, 'Caso não encontrado.');
      if (atual.operacaoId) throw new ErroFluxo(409, 'Este caso está sendo movido agora.');
      if (atual.pastaDriveId !== caso.pastaDriveId) throw new ErroFluxo(409, 'Outra pessoa acabou de ligar uma pasta a este caso.');
      if (usada.length) throw new ErroFluxo(409, `Esta pasta já é do caso de ${usada[0].cliente}.`);
      // O que estava escrito à mão no nome da pasta segue com o caso.
      const juntos = [...new Set([...(atual.avisos ?? []), ...avisos])].slice(0, 12);
      this.gravarCaso(tx, { ...atual, pastaDriveId: id, avisos: juntos, versao: atual.versao + 1, atualizadoEm: this.agoraISO() });
      this.historico(tx, ator, { casoId, cliente: atual.cliente, acao: 'vincular_pasta', texto: `Vinculou a pasta de ${atual.cliente}` });
    });
  }

  /** Compara cada pasta com a etapa registrada. Só avisa; não corrige sozinho. */
  async verificarPastas(): Promise<{ em: string; divergencias: Divergencia[]; semPasta: number }> {
    const pastas = this.exigirLeitura();
    const cfg = await this.config();
    const { casos } = await this.listas();
    const onde = new Map<string, string[]>();
    const lidas = await pastas.subpastas();
    for (const { pasta, grupo, clientes } of lidas) {
      for (const c of clientes) onde.set(c.id, lugarDe(pasta, grupo));
    }
    const etapas = [...new Set(lidas.map((l) => l.pasta.nome))];
    const divergencias: Divergencia[] = [];
    for (const c of casos) {
      if (!c.pastaDriveId || c.operacaoId) continue;
      const lugar = onde.get(c.pastaDriveId) ?? null;
      const atual = lugar?.[0] ?? null;
      if (this.pastas) {
        const esperada = cfg.pastas[c.etapa];
        if (!atual || normalizar(atual) !== normalizar(esperada)) divergencias.push({ casoId: c.id, cliente: c.cliente, esperada, atual });
        continue;
      }
      // Só leitura: vale a pasta que o escritório usa hoje para a etapa, mesmo com o nome antigo ou dividida.
      if (lugar && serveParaEtapa(lugar, c.etapa, cfg)) continue;
      const esperada = nomeNoDrive(etapas, c.etapa, cfg);
      // Etapa que ainda não tem pasta no Drive não gera cobrança.
      if (esperada || !atual) divergencias.push({ casoId: c.id, cliente: c.cliente, esperada: esperada ?? cfg.pastas[c.etapa], atual });
    }
    const r = { em: this.agoraISO(), divergencias, semPasta: casos.filter((c) => !c.pastaDriveId).length };
    await this.db.transacao(async (tx) => tx.gravar('configuracoes', { id: 'verificacao_pastas', ...r }));
    return r;
  }

  async corrigirPasta(casoId: string, ator: Usuario): Promise<void> {
    this.exigir(ator, 'configurar');
    const pastas = this.exigirDrive();
    const cfg = await this.config();
    const caso = await this.db.ler<Caso>('casos', casoId);
    if (!caso?.pastaDriveId) throw new ErroFluxo(409, 'Este caso não tem pasta vinculada.');
    if (caso.operacaoId) throw new ErroFluxo(409, 'Este caso está sendo movido agora.');
    const destino = cfg.pastas[caso.etapa];
    try {
      await pastas.mover(caso.pastaDriveId, destino);
    } catch (e) {
      throw new ErroFluxo(502, `O Drive não moveu a pasta. ${e instanceof Error ? e.message : ''}`, 'drive');
    }
    await this.db.transacao(async (tx) => {
      const v = await tx.ler<{ id: string; divergencias: Divergencia[] }>('configuracoes', 'verificacao_pastas');
      if (v) tx.gravar('configuracoes', { ...v, divergencias: v.divergencias.filter((d) => d.casoId !== casoId) });
      this.historico(tx, ator, { casoId, cliente: caso.cliente, acao: 'corrigir_pasta', texto: `Corrigiu a pasta de ${caso.cliente}`, pastaPara: destino });
    });
  }

  /** Lista as pastas atuais com a etapa sugerida. Não move nem grava nada. */
  async simularMigracao(
    ator: Usuario,
    honorarios: { nome: string; processo?: string; telefone?: string }[] = []
  ): Promise<LinhaMigracao[]> {
    this.exigir(ator, 'configurar');
    const pastas = this.exigirLeitura();
    const cfg = await this.config();
    const casos = await this.db.listar<Caso>('casos');
    const cadastradas = new Set(casos.map((c) => c.pastaDriveId));
    const porNome = new Map(honorarios.map((h) => [normalizar(h.nome), h]));
    const linhas: LinhaMigracao[] = [];
    const lidas = await pastas.subpastas();
    const parecidos = casosPorPastaParecida(
      casos.filter((c) => c.etapa !== 'encerrado'),
      lidas.flatMap((l) => l.clientes).filter((c) => !cadastradas.has(c.id))
    );
    for (const { pasta, grupo, clientes } of lidas) {
      const lugar = etapaDoLugar(lugarDe(pasta, grupo), cfg);
      for (const c of clientes) {
        if (cadastradas.has(c.id)) continue;
        const { cliente, avisos } = separarAvisos(c.nome);
        // Na pasta que junta correção e protocolo, "corrigida" quer dizer que a correção acabou.
        const corrigida = lugar.dividida && avisos.some((a) => /corrigid/i.test(a));
        const etapa = corrigida ? 'protocolo' : lugar.etapa;
        const h = porNome.get(normalizar(cliente));
        const alertas: string[] = [];
        if (!etapa) alertas.push(`Pasta “${pasta.nome}” não corresponde a uma etapa.`);
        if (corrigida) alertas.push('O nome diz “corrigida”: sugeri protocolo. Confirme.');
        else if (lugar.dividida) alertas.push(`Esta pasta junta duas etapas: confirme se é ${etapa ? defEtapa(etapa).nome.toLowerCase() : 'a certa'} ou protocolo.`);
        if (grupo && !etapaDaPasta(grupo.nome, cfg).etapa) alertas.push(`Está dentro de “${grupo.nome}”: confirme a etapa.`);
        const mesmos = casos.filter((x) => x.etapa !== 'encerrado' && normalizar(x.cliente) === normalizar(cliente));
        const parecido = mesmos.length ? undefined : parecidos.get(c.id);
        const semPasta = parecido ?? (mesmos.length === 1 && !mesmos[0].pastaDriveId ? mesmos[0] : null);
        if (parecido) alertas.push(`No painel há ${parecido.cliente}: confirme que é a mesma pessoa.`);
        if (mesmos.length && !semPasta) alertas.push('Já há caso desta pessoa no painel: confira se é outro.');
        if (semPasta && etapa && semPasta.etapa !== etapa) alertas.push(`No painel o caso está em ${defEtapa(semPasta.etapa).nome}; a pasta, em ${defEtapa(etapa).nome}.`);
        if (!h && !semPasta && honorarios.length) alertas.push('Não achei na planilha de honorários.');
        const processo = semPasta?.numeroProcesso ?? formatarProcesso(h?.processo ?? '');
        if (etapa === 'ativo' && !processo) alertas.push('Processo ativo sem número.');
        if (etapa === 'ativo' && avisos.length && !semPasta) alertas.push('Pendência dentro de Processo Ativo.');
        linhas.push({
          pastaDriveId: c.id,
          nomePasta: c.nome,
          pastaAtual: grupo ? `${pasta.nome} / ${grupo.nome}` : pasta.nome,
          cliente,
          avisos,
          casoId: semPasta?.id ?? null,
          etapaSugerida: etapa,
          numeroProcesso: processo,
          telefone: h?.telefone ?? null,
          alertas,
        });
      }
    }
    const vezes = new Map<string, number>();
    for (const l of linhas) vezes.set(normalizar(l.cliente), (vezes.get(normalizar(l.cliente)) ?? 0) + 1);
    for (const l of linhas) if ((vezes.get(normalizar(l.cliente)) ?? 0) > 1) l.alertas.push('Cliente repetido.');
    return linhas.sort((a, b) => a.pastaAtual.localeCompare(b.pastaAtual) || a.cliente.localeCompare(b.cliente));
  }

  /** Grava os casos aprovados. Não move pastas: a verificação aponta o que ficou fora do lugar. */
  async aplicarMigracao(ator: Usuario, linhas: unknown): Promise<{ criados: number; ligados: number; ignorados: number }> {
    this.exigir(ator, 'configurar');
    const pastas = this.exigirLeitura();
    if (!Array.isArray(linhas) || !linhas.length || linhas.length > 50) throw new ErroFluxo(400, 'Envie de 1 a 50 casos por vez.');
    const cfg = await this.config();
    const hoje = this.hoje();
    let criados = 0;
    let ligados = 0;
    let ignorados = 0;
    for (const bruta of linhas as Record<string, unknown>[]) {
      const pastaDriveId = idDePasta(bruta.pastaDriveId);
      const cliente = texto(bruta.cliente, 160);
      const avisos = Array.isArray(bruta.avisos) ? bruta.avisos.map((a) => texto(a, 80)).slice(0, 12) : [];
      const etapa = String(bruta.etapa ?? '') as EtapaId;
      if (!pastaDriveId || !cliente || !(etapa in cfg.pastas)) throw new ErroFluxo(400, `Linha incompleta: ${cliente || 'sem nome'}.`);
      const numero = bruta.numeroProcesso ? formatarProcesso(String(bruta.numeroProcesso)) : null;
      // Pasta que só entra em caso existente: o número já está no caso.
      if (!bruta.casoId && bruta.numeroProcesso && (!numero || !digitoProcessoConfere(numero))) {
        throw new ErroFluxo(400, `Número de processo inválido em ${cliente}.`);
      }
      await pastas.pastaDoCliente(pastaDriveId).catch((e: Error) => {
        throw new ErroFluxo(400, `${cliente}: ${e.message}`, 'drive');
      });
      if (bruta.casoId) {
        // O caso já está no painel: a pasta entra nele, sem criar outro nem mudar a etapa.
        const id = texto(bruta.casoId, 200);
        const livre = !(await this.db.ler<Caso>('casos', id))?.pastaDriveId;
        if (livre) await this.vincularPasta(id, ator, pastaDriveId, avisos);
        if (livre) ligados += 1;
        else ignorados += 1;
        continue;
      }
      const pendente = etapa === 'pendente_documentacao';
      const caso = this.casoBase({
        id: idSeguro(`m-${pastaDriveId}`),
        cliente,
        telefone: texto(bruta.telefone, 40),
        etapa,
        tipo: etapa === 'execucao' || bruta.tipo === 'execucao' ? 'execucao' : 'acao_nova',
        urgente: bruta.urgente === true,
        numeroProcesso: numero,
        pastaDriveId,
        avisos,
        ...(pendente
          ? {
              etapaOrigem: 'contrato' as const,
              responsavelOrigemId: cfg.responsaveis.contrato,
              pausado: true,
              pausadoEm: hoje,
              prazoRestante: cfg.prazos.contrato,
              faltaDocumento: 'conferir na pasta o que falta',
            }
          : {}),
        cfg,
        hoje,
      });
      const criou = await this.db.transacao(async (tx) => {
        if (await tx.ler('casos', caso.id)) return false;
        const ctx = { agora: this.agoraISO() };
        this.gravarCaso(tx, caso, true);
        if (pendente) {
          tx.gravar<Tarefa>('tarefas', this.novaTarefa(ctx, caso, 'cobrar_documentos', cfg.cobraDocumentos, 'Caso migrado: conferir na pasta o que falta e cobrar o cliente.'));
          tx.gravar<DocumentoPendente>('documentosPendentes', {
            id: novoId(),
            casoId: caso.id,
            descricao: 'conferir na pasta o que falta',
            solicitadoPor: ator.id,
            solicitadoEm: hoje,
            limiteEm: somarDiasUteis(hoje, limiteDocumentos(caso.urgente, cfg), cfg.feriados),
            situacao: 'aberto',
          });
        }
        if (etapa === 'emenda') {
          tx.gravar<Tarefa>('tarefas', this.novaTarefa(ctx, caso, 'emenda', cfg.responsaveis.emenda, 'Caso migrado: conferir a determinação e o prazo legal no processo.', { prazoEm: caso.prazoEm }));
        }
        this.historico(tx, ator, { casoId: caso.id, cliente, acao: 'migrar', texto: `Cadastrou ${cliente} a partir da pasta existente`, para: etapa });
        return true;
      });
      if (criou) criados += 1;
      else ignorados += 1;
    }
    return { criados, ligados, ignorados };
  }

  // ------------------------------------------- Planilha de processos → painel

  /** Mostra o que entraria no painel. Não grava nada. */
  async simularProcessos(ator: Usuario, processos: Processo[]): Promise<LinhaProcesso[]> {
    this.exigir(ator, 'configurar');
    const casos = await this.db.listar<Caso>('casos');
    const numeros = new Set(casos.map((c) => c.numeroProcesso).filter(Boolean));
    const semNumero = new Set(casos.filter((c) => !c.numeroProcesso && c.etapa !== 'encerrado').map((c) => normalizar(c.cliente)));
    const vistos = new Set<string>();
    return processos.map((p) => {
      const { etapa, tipo, motivo } = destinoNoPainel(p);
      const linha = { id: p.id, numero: p.numero, cliente: p.cliente, classe: p.classe, tipo };
      if (p.numero && numeros.has(p.numero)) return { ...linha, etapa: null, situacao: 'ja_no_painel' as const };
      if (!etapa) return { ...linha, etapa: null, situacao: 'conferir' as const, motivo };
      if (vistos.has(p.numero)) return { ...linha, etapa: null, situacao: 'conferir' as const, motivo: 'Número repetido na planilha.' };
      vistos.add(p.numero);
      if (semNumero.has(normalizar(p.cliente))) {
        return { ...linha, etapa: null, situacao: 'conferir' as const, motivo: 'Este cliente já tem um caso sem número no painel. Informe o número lá.' };
      }
      return { ...linha, etapa, situacao: 'novo' as const };
    });
  }

  /** Cadastra os processos aprovados. Relê a planilha no servidor: a tela só manda quais. */
  async importarProcessos(ator: Usuario, processos: Processo[], ids: unknown): Promise<{ criados: number; ignorados: number }> {
    this.exigir(ator, 'configurar');
    if (!Array.isArray(ids) || !ids.length || ids.length > 50) throw new ErroFluxo(400, 'Envie de 1 a 50 processos por vez.');
    const pedidos = new Set(ids.map(String));
    const novos = (await this.simularProcessos(ator, processos)).filter((l) => l.situacao === 'novo' && pedidos.has(l.id));
    const cfg = await this.config();
    const hoje = this.hoje();
    let criados = 0;
    for (const l of novos) {
      const caso = this.casoBase({
        id: idSeguro(`p-${l.numero.replace(/\D/g, '')}`),
        cliente: texto(l.cliente, 160),
        telefone: '',
        assunto: texto(l.classe, 120) || 'Alimentos',
        etapa: l.etapa!,
        tipo: l.tipo,
        numeroProcesso: l.numero,
        pastaDriveId: null,
        cfg,
        hoje,
      });
      const criou = await this.db.transacao(async (tx) => {
        if (await tx.ler('casos', caso.id)) return false;
        if ((await tx.buscar<Caso>('casos', 'numeroProcesso', l.numero)).length) return false;
        this.gravarCaso(tx, caso, true);
        this.historico(tx, ator, { casoId: caso.id, cliente: caso.cliente, acao: 'migrar', texto: `Cadastrou ${caso.cliente} a partir da planilha de processos`, para: l.etapa });
        return true;
      });
      if (criou) criados += 1;
    }
    return { criados, ignorados: pedidos.size - criados };
  }

  // ------------------------------------------------------------- Rotina diária

  /** Prazos de documento, atrasos e emendas perto do fim. Rodar de novo não duplica nada. */
  async rotinaDePrazos(): Promise<{ parados: number; avisos: number; falhas: string[] }> {
    const cfg = await this.config();
    const hoje = this.hoje();
    const falhas: string[] = [];
    let parados = 0;
    let avisos = 0;
    const gestores = (await this.usuarios()).filter((u) => u.ativo && u.perfil === 'gestor').map((u) => u.id);

    for (const doc of await this.db.buscar<DocumentoPendente>('documentosPendentes', 'situacao', 'aberto')) {
      if (hoje < doc.limiteEm) continue;
      try {
        await this.executar(doc.casoId, SISTEMA, (ctx) => {
          const d = ctx.docs.find((x) => x.id === doc.id);
          if (!d || ctx.hoje < d.limiteEm || !ctx.caso.pausado) throw new ErroFluxo(409, 'nada a fazer', 'nada');
          if (ctx.tarefas.some((t) => t.tipo === 'decidir_sem_resposta')) throw new ErroFluxo(409, 'nada a fazer', 'nada');
          const jaParado = ctx.caso.etapa === 'pendente_documentacao';
          const caso: Caso = jaParado
            ? ctx.caso
            : {
                ...ctx.caso,
                etapa: 'pendente_documentacao',
                etapaOrigem: ctx.caso.etapa,
                responsavelOrigemId: ctx.caso.responsavelId,
                responsavelId: null,
              };
          const dias = diasUteisEntre(d.solicitadoEm, ctx.hoje, ctx.cfg.feriados);
          const gestor = gestores[0];
          if (!gestor) throw new ErroFluxo(409, 'Não há gestor ativo para decidir.');
          const tarefas = [
            this.novaTarefa(ctx, caso, 'decidir_sem_resposta', gestor, `Falta: ${d.descricao}. O caso não anda até você decidir.`),
          ];
          if (!ctx.tarefas.some((t) => t.tipo === 'aviso_caso_parado')) {
            tarefas.push(
              this.novaTarefa(ctx, caso, 'aviso_caso_parado', ctx.cfg.avisaCasoParado, `Falta: ${d.descricao}. Avalie a cobrança das parcelas enquanto a ação não é ajuizada.`)
            );
          }
          return {
            caso,
            tarefas,
            acao: 'sem_resposta',
            texto: `Cliente ${caso.cliente} sem resposta há ${dias} dias úteis`,
            avisos: tarefas.map((t) => ({ para: t.responsavelId, texto: `${caso.cliente} está sem responder há ${dias} dias úteis.` })),
          };
        });
        parados += 1;
      } catch (e) {
        if (!(e instanceof ErroFluxo && e.codigo === 'nada')) falhas.push(`Documento pendente: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const { casos, tarefas } = await this.listas();
    const lista: { id: string; para: string; texto: string; casoId: string }[] = [];
    const paraTodos = (ids: (string | null | undefined)[], id: string, msg: string, casoId: string) => {
      for (const para of new Set(ids)) if (para) lista.push({ id: idSeguro(`${id}-${para}`), para, texto: msg, casoId });
    };
    for (const c of casos) {
      const n = diasDeAtraso(c, hoje, cfg.feriados);
      if (n > 0) paraTodos([c.responsavelId, ...gestores], `venc-${c.id}-${c.prazoEm}`, `Prazo interno vencido em ${defEtapa(c.etapa).nome}: ${c.cliente}.`, c.id);
    }
    for (const t of tarefas) {
      if (t.tipo !== 'emenda' || !t.prazoLegal || !t.casoId) continue;
      const faltam = diasUteisEntre(hoje, t.prazoLegal, cfg.feriados);
      if (faltam <= 3) {
        const quando = faltam < 0 ? 'VENCIDO' : faltam === 0 ? 'vence HOJE' : `faltam ${faltam} dias úteis`;
        paraTodos([t.responsavelId, ...gestores], `legal-${t.id}-${hoje}`, `Prazo legal da emenda de ${t.cliente}: ${quando}.`, t.casoId);
      }
    }
    for (const a of lista) {
      await this.db.transacao(async (tx) => {
        if (await tx.ler('avisos', a.id)) return;
        this.gravarAviso(tx, a.para, a.texto, a.casoId, a.id);
        avisos += 1;
      });
    }
    return { parados, avisos, falhas };
  }

  /** Uma tarefa de cobrança por cliente e por mês, a partir da planilha de honorários. */
  async tarefasDeCobranca(atrasados: { clienteId: string; cliente: string; resumo: string }[]): Promise<number> {
    const cfg = await this.config();
    let n = 0;
    for (const a of atrasados) {
      const id = idSeguro(`cob-${a.clienteId}-${this.hoje().slice(0, 7)}`);
      await this.db.transacao(async (tx) => {
        if (await tx.ler('tarefas', id)) return;
        tx.criar<Tarefa>('tarefas', {
          ...this.novaTarefa({ agora: this.agoraISO() }, null, 'cobranca_honorarios', cfg.avisaCasoParado, a.resumo),
          id,
          cliente: a.cliente,
        });
        this.marcar(tx);
        n += 1;
      });
    }
    return n;
  }

  /**
   * Conferência pedida na planilha de controle: contrato para quem cuida de
   * contratos, ação para quem cuida de minutas. Uma por cliente, motivo e mês.
   * O texto não leva valor nem parcela: a equipe não tem acesso a honorários.
   */
  async tarefasDeConferencia(itens: ItemConferencia[]): Promise<number> {
    const cfg = await this.config();
    const destino = {
      contrato: { quem: cfg.responsaveis.contrato, texto: 'Conferir o contrato na pasta da cliente e anotar o resultado.' },
      acao: { quem: cfg.responsaveis.minuta, texto: 'Conferir se há ação da cliente no painel e anotar o número do processo.' },
    };
    let n = 0;
    for (const item of itens) {
      for (const motivo of item.motivos) {
        const id = idSeguro(`conf-${motivo}-${item.clienteId}-${this.hoje().slice(0, 7)}`);
        await this.db.transacao(async (tx) => {
          if (await tx.ler('tarefas', id)) return;
          tx.criar<Tarefa>('tarefas', {
            ...this.novaTarefa({ agora: this.agoraISO() }, null, 'outro', destino[motivo].quem, destino[motivo].texto),
            id,
            cliente: item.cliente,
          });
          this.marcar(tx);
          n += 1;
        });
      }
    }
    return n;
  }

  avisar(para: string[], msg: string, id: string) {
    return this.db.transacao(async (tx) => {
      const existentes = await Promise.all(para.map((p) => tx.ler('avisos', idSeguro(`${id}-${p}`))));
      para.forEach((p, i) => {
        if (!existentes[i]) this.gravarAviso(tx, p, msg, null, idSeguro(`${id}-${p}`));
      });
    });
  }

  // ----------------------------------------------------- Equipe e configuração

  async salvarUsuario(ator: Usuario, id: string, p: Record<string, unknown>): Promise<Usuario> {
    this.exigir(ator, 'configurar');
    const email = texto(p.email, 160).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ErroFluxo(400, 'E-mail inválido.');
    const perfis = ['gestor', 'socio', 'visao', 'equipe'];
    const slug = normalizar(id).replace(/ /g, '_').slice(0, 40);
    if (!slug || slug === SISTEMA.id) throw new ErroFluxo(400, 'Nome inválido.');
    return this.db.transacao(async (tx) => {
      const atual = await tx.ler<Usuario>('usuarios', slug);
      if (p.nova === true && atual) throw new ErroFluxo(409, `Já existe ${atual.nome} na equipe. Use outro nome ou edite o acesso.`);
      const mesmos = email ? await tx.buscar<Usuario>('usuarios', 'email', email) : [];
      if (mesmos.some((u) => u.id !== slug)) throw new ErroFluxo(409, `Este e-mail já é de ${mesmos.find((u) => u.id !== slug)?.nome}.`);
      const novo: Usuario = {
        id: slug,
        nome: texto(p.nome, 60) || atual?.nome || id,
        email,
        funcao: texto(p.funcao, 120) || atual?.funcao || '',
        perfil: perfis.includes(String(p.perfil)) ? (p.perfil as Usuario['perfil']) : atual?.perfil ?? 'equipe',
        assinaProtocolo: typeof p.assinaProtocolo === 'boolean' ? p.assinaProtocolo : atual?.assinaProtocolo ?? false,
        ativo: typeof p.ativo === 'boolean' ? p.ativo : atual?.ativo ?? true,
        editadoEm: this.agoraISO(),
      };
      if (novo.assinaProtocolo && !podeTerAssinatura(slug)) {
        throw new ErroFluxo(409, `${novo.nome} não registra protocolo. Só Gilmar e Paulo assinam.`);
      }
      if (slug === ator.id && (!novo.ativo || novo.perfil !== 'gestor' || novo.email !== ator.email)) {
        throw new ErroFluxo(409, 'Você não pode tirar o próprio acesso.');
      }
      tx.gravar('usuarios', novo);
      this.historico(tx, ator, {
        acao: 'usuario',
        texto: `${atual ? 'Alterou' : 'Cadastrou'} o acesso de ${novo.nome}${atual && atual.ativo !== novo.ativo ? (novo.ativo ? ' (liberado)' : ' (bloqueado)') : ''}`,
      });
      return novo;
    });
  }

  async salvarConfig(ator: Usuario, p: Record<string, unknown>): Promise<Configuracao> {
    this.exigir(ator, 'configurar');
    const [atual, usuarios] = await Promise.all([this.config(), this.usuarios()]);
    const nova: Configuracao = structuredClone(atual);
    const dias = (v: unknown, padrao: number) => {
      const n = Number(v);
      return Number.isInteger(n) && n >= 1 && n <= 60 ? n : padrao;
    };
    const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
    const pessoa = (v: unknown, padrao: string) => (usuarios.some((u) => u.id === v) ? String(v) : padrao);
    for (const e of Object.keys(nova.prazos) as EtapaTrabalho[]) {
      nova.prazos[e] = dias(obj(p.prazos)[e], nova.prazos[e]);
      nova.responsaveis[e] = pessoa(obj(p.responsaveis)[e], nova.responsaveis[e]);
      nova.substitutos[e] = pessoa(obj(p.substitutos)[e], nova.substitutos[e]);
      if (nova.responsaveis[e] === nova.substitutos[e]) throw new ErroFluxo(400, `${defEtapa(e).nome}: o substituto não pode ser o próprio responsável.`);
    }
    nova.prazoUrgente = dias(p.prazoUrgente, nova.prazoUrgente);
    nova.limiteDocumentos = dias(p.limiteDocumentos, nova.limiteDocumentos);
    nova.limiteDocumentosUrgente = dias(p.limiteDocumentosUrgente, nova.limiteDocumentosUrgente);
    for (const k of ['cobraDocumentos', 'avisaCasoParado', 'recebeDecisao', 'recebeAudiencia'] as const) nova[k] = pessoa(p[k], nova[k]);
    // Esta pessoa recebe a cobrança de honorários, com o nome de quem está devendo.
    const cobra = usuarios.find((u) => u.id === nova.avisaCasoParado);
    if (cobra && !pode(cobra, 'honorarios')) {
      throw new ErroFluxo(400, `${cobra.nome} não vê honorários e não pode receber a cobrança.`);
    }
    const trocas: { de: string; para: string }[] = [];
    for (const e of Object.keys(nova.pastas) as EtapaId[]) {
      const nome = texto(obj(p.pastas)[e], 80);
      if (!nome || nome === nova.pastas[e]) continue;
      trocas.push({ de: nova.pastas[e], para: nome });
      nova.pastas[e] = nome;
    }
    if (new Set(Object.values(nova.pastas).map(normalizar)).size < Object.keys(nova.pastas).length) {
      throw new ErroFluxo(400, 'Cada etapa precisa de uma pasta com nome próprio.');
    }
    if (Array.isArray(p.feriados)) nova.feriados = [...new Set(p.feriados.filter(dataValida))].sort();
    if (typeof p.claudeAutorizado === 'boolean' && p.claudeAutorizado !== Boolean(atual.claudeAutorizadoEm)) {
      nova.claudeAutorizadoEm = p.claudeAutorizado ? this.agoraISO() : null;
      nova.claudeAutorizadoPor = p.claudeAutorizado ? ator.id : null;
    }
    const claude = Boolean(nova.claudeAutorizadoEm) !== Boolean(atual.claudeAutorizadoEm);
    const mudou = descreverMudancas(atual, nova);
    // O nome muda primeiro no Drive: se ele falhar, a configuração fica como está.
    const desfazer = await this.renomearPastas(trocas);
    try {
      await this.db.transacao(async (tx) => {
        tx.gravar('configuracoes', { id: 'geral', ...nova });
        this.historico(tx, ator, {
          acao: 'configuracao',
          texto: claude
            ? `${nova.claudeAutorizadoEm ? 'Autorizou' : 'Suspendeu'} o envio de publicações ao Claude`
            : `Alterou as regras do painel${mudou.length ? `: ${mudou.join('; ')}` : ''}`,
        });
      });
    } catch (e) {
      await desfazer();
      throw e;
    }
    return nova;
  }

  /** Renomeia pastas de etapa no Drive e devolve como voltar atrás. */
  private async renomearPastas(trocas: { de: string; para: string }[]): Promise<() => Promise<void>> {
    const { pastas } = this;
    const feitas: { de: string; para: string }[] = [];
    const desfazer = async () => {
      for (const t of feitas.reverse()) await pastas!.renomearEtapa(t.para, t.de).catch(() => undefined);
    };
    if (!pastas) return desfazer;
    try {
      for (const t of trocas) {
        // Antes da chamada: se o tempo esgotar depois de o Drive renomear, também volta.
        feitas.push(t);
        await pastas.renomearEtapa(t.de, t.para);
      }
    } catch (e) {
      await desfazer();
      throw new ErroFluxo(502, `As regras não foram salvas porque o Drive não renomeou a pasta. ${e instanceof Error ? e.message : ''}`.trim(), 'drive');
    }
    return desfazer;
  }
}

// ------------------------------------------------------------------- Auxiliares

/** O que mudou na configuração, para o histórico dizer mais do que "alterou". */
function descreverMudancas(antes: Configuracao, depois: Configuracao): string[] {
  const saida: string[] = [];
  for (const e of Object.keys(depois.prazos) as EtapaTrabalho[]) {
    const nome = defEtapa(e).nome;
    if (antes.responsaveis[e] !== depois.responsaveis[e]) saida.push(`responsável de ${nome}`);
    if (antes.substitutos[e] !== depois.substitutos[e]) saida.push(`substituto de ${nome}`);
    if (antes.prazos[e] !== depois.prazos[e]) saida.push(`prazo de ${nome} de ${antes.prazos[e]} para ${depois.prazos[e]}`);
  }
  for (const e of Object.keys(depois.pastas) as EtapaId[]) {
    if (antes.pastas[e] !== depois.pastas[e]) saida.push(`pasta “${antes.pastas[e]}” para “${depois.pastas[e]}”`);
  }
  if (antes.prazoUrgente !== depois.prazoUrgente) saida.push('prazo urgente');
  if (antes.limiteDocumentos !== depois.limiteDocumentos || antes.limiteDocumentosUrgente !== depois.limiteDocumentosUrgente) saida.push('espera por documentos');
  if (antes.cobraDocumentos !== depois.cobraDocumentos) saida.push('quem cobra documentos');
  if (antes.avisaCasoParado !== depois.avisaCasoParado) saida.push('quem avalia caso parado');
  if (antes.recebeDecisao !== depois.recebeDecisao) saida.push('quem recebe decisão');
  if (antes.recebeAudiencia !== depois.recebeAudiencia) saida.push('quem recebe audiência');
  if (antes.feriados.join() !== depois.feriados.join()) saida.push('feriados');
  return saida;
}

const semTeor = (t: string) =>
  t.replace(/<[^>]+>/g, '').trim().length < 15 ||
  (t.length < 400 && /segredo de justi[cç]a|teor indispon[ií]vel|conte[uú]do indispon[ií]vel/i.test(t));

/** Aceita o ID ou o link da pasta. */
export function idDePasta(v: unknown): string | null {
  const s = String(v ?? '').trim();
  const m = s.match(/\/folders\/([A-Za-z0-9_-]{5,})/) ?? s.match(/^([A-Za-z0-9_-]{5,})$/);
  return m ? m[1] : null;
}

const RE_AVISO =
  /\b(corrigid[ao]|ok|devolvid[ao]|urgente|pronto|pronta|protocolad[ao]|carlos|luis|luís|laura|gilmar|cleide|falta(?:m|ndo)?\s+[^-–()/,]+)\b/gi;

/** "Fazer ligação de retorno", "precisa assinar de novo": providência, não sobrenome. */
const RE_PROVIDENCIA = /^(fazer|precisa|aguarda|aguardando|esperando|verificar|conferir|pedir|cobrar|dar entrada)\b/i;

/** Separa do nome da pasta os avisos escritos à mão. */
export function separarAvisos(nome: string): { cliente: string; avisos: string[] } {
  const avisos: string[] = [];
  // Primeiro nome igual ao de alguém da equipe não é aviso: só olha depois do primeiro separador.
  const m = nome.match(/^([^-–()/,_]+)([-–()/,_].*)?$/);
  const base = (m?.[1] ?? nome).trim();
  const resto = (m?.[2] ?? '').replace(/^[-–()/,_\s]+/, '');
  let cliente = base.replace(/\s+(corrigid[ao]|ok|devolvid[ao]|urgente|falta(?:m|ndo)?\s+.+)$/i, (tudo) => {
    avisos.push(tudo.trim());
    return '';
  });
  if (resto) {
    for (const parte of resto.split(/[-–()/,_]+/).map((x) => x.trim()).filter(Boolean)) {
      RE_AVISO.lastIndex = 0;
      if (RE_AVISO.test(parte) || RE_PROVIDENCIA.test(parte) || parte.split(/\s+/).length <= 2) avisos.push(parte);
      else cliente = `${cliente} - ${parte}`;
    }
  }
  return { cliente: cliente.trim() || nome.trim(), avisos };
}

function etapaDaPasta(nome: string, cfg: Configuracao): { etapa: EtapaId | null; dividida: boolean } {
  const n = normalizar(nome);
  for (const [e, p] of Object.entries(cfg.pastas) as [EtapaId, string][]) {
    if (normalizar(p) === n) return { etapa: e, dividida: false };
  }
  if (n.includes('gilmar') && n.includes('paulo')) return { etapa: 'correcao', dividida: true };
  if (n.includes('emenda')) return { etapa: 'emenda', dividida: n.includes('protocolo') };
  if (/\bprotocolos?\b/.test(n)) return { etapa: 'protocolo', dividida: false };
  if (n.includes('necessitando') || n.includes('pendente')) return { etapa: 'pendente_documentacao', dividida: false };
  return { etapa: null, dividida: false };
}

/** Pasta e caso com nomes quase iguais ("Ana Souza" e "Ana Lima Souza"). Na dúvida entre dois, não liga nenhum. */
function casosPorPastaParecida(casos: Caso[], pastas: { id: string; nome: string }[]): Map<string, Caso> {
  const achar = criarLocalizadorDePasta(casos.map((c) => c.cliente), pastas.map((p) => ({ nomePasta: p.nome, etapa: '', urlPasta: p.id })));
  const porPasta = new Map<string, Caso[]>();
  for (const c of casos) {
    const r = achar(c.cliente);
    const id = r && !r.repetidas.length ? r.pasta.urlPasta : undefined;
    if (id) porPasta.set(id, [...(porPasta.get(id) ?? []), c]);
  }
  return new Map([...porPasta].flatMap(([id, donos]) => (donos.length === 1 && !donos[0].pastaDriveId ? [[id, donos[0]] as const] : [])));
}

/** Do mais próximo ao mais distante: o grupo, se houver, e a pasta da etapa. */
const lugarDe = (pasta: { nome: string }, grupo?: { nome: string }) => [...(grupo ? [grupo.nome] : []), pasta.nome];

/** O grupo decide quando o nome dele diz a etapa ("2. Protocolos"); senão, decide a pasta em que ele está. */
function etapaDoLugar(lugar: string[], cfg: Configuracao) {
  return lugar.map((n) => etapaDaPasta(n, cfg)).find((r) => r.etapa) ?? { etapa: null, dividida: false };
}
const serveParaEtapa = (lugar: string[], etapa: EtapaId, cfg: Configuracao) => {
  const r = etapaDoLugar(lugar, cfg);
  return r.etapa === etapa || (r.dividida && etapa === 'protocolo');
};
/** Pasta que o Drive tem hoje para a etapa: a de nome igual ou, sem ela, a que faz esse papel. */
const nomeNoDrive = (nomes: string[], etapa: EtapaId, cfg: Configuracao): string | null =>
  nomes.find((n) => normalizar(n) === normalizar(cfg.pastas[etapa])) ??
  [...nomes].sort((a, b) => a.localeCompare(b)).find((n) => serveParaEtapa([n], etapa, cfg)) ??
  null;
