/**
 * Regras do painel de tarefas (seções 3 e 4 da especificação).
 * Módulo puro: usado pelo servidor, que decide, e pela tela, que só exibe.
 */

export type EtapaId =
  | 'contrato'
  | 'minuta'
  | 'execucao'
  | 'correcao'
  | 'protocolo'
  | 'ativo'
  | 'emenda'
  | 'pendente_documentacao'
  | 'encerrado';

export type EtapaTrabalho =
  | 'contrato'
  | 'minuta'
  | 'execucao'
  | 'correcao'
  | 'protocolo'
  | 'emenda';

export type TipoCaso = 'acao_nova' | 'execucao';
export type Rito = 'prisao' | 'penhora';

export type Perfil = 'gestor' | 'socio' | 'visao' | 'equipe' | 'consulta';

export type Permissao =
  | 'usarPainel'
  | 'verTudo'
  | 'verProcessos'
  | 'honorarios'
  | 'verPublicacoes'
  | 'distribuir'
  | 'passarSubstituto'
  | 'abrirExecucao'
  | 'criarCaso'
  | 'decidirSemDocumentos'
  | 'configurar';

export interface Usuario {
  id: string;
  nome: string;
  email: string;
  funcao: string;
  perfil: Perfil;
  assinaProtocolo: boolean;
  ativo: boolean;
  /** Última mudança feita pelo gestor. Daí em diante, TEAM_EMAILS não mexe mais na pessoa. */
  editadoEm?: string;
}

export interface Caso {
  id: string;
  cliente: string;
  telefone?: string;
  assunto: string;
  tipo: TipoCaso;
  etapa: EtapaId;
  etapaOrigem?: EtapaId | null;
  responsavelId: string | null;
  responsavelOrigemId?: string | null;
  substituido: boolean;
  urgente: boolean;
  rito?: Rito | null;
  numeroProcesso?: string | null;
  casoOrigemId?: string | null;
  processoOrigem?: string | null;
  pastaDriveId?: string | null;
  /** Data da assinatura no ZapSign, quando o caso nasceu do contrato assinado. */
  contratoAssinadoEm?: string | null; // YYYY-MM-DD
  entrouNaEtapaEm: string; // YYYY-MM-DD (fuso de São Paulo)
  prazoEm: string | null; // YYYY-MM-DD
  pausado: boolean;
  pausadoEm?: string | null;
  prazoRestante?: number | null;
  faltaDocumento?: string | null;
  motivoDevolucao?: string | null;
  devolvidoPor?: string | null;
  preparadoPor?: string | null;
  prontoParaAssinar?: boolean;
  avisos?: string[];
  notas?: string;
  operacaoId?: string | null;
  operacaoEm?: string | null;
  versao: number;
  criadoEm: string;
  atualizadoEm: string;
}

export type TipoTarefa =
  | 'audiencia'
  | 'decisao'
  | 'emenda'
  | 'outro'
  | 'cobrar_documentos'
  | 'decidir_sem_resposta'
  | 'aviso_caso_parado'
  | 'cobranca_honorarios';

export interface Tarefa {
  id: string;
  casoId: string | null;
  cliente: string;
  numeroProcesso?: string | null;
  tipo: TipoTarefa;
  responsavelId: string;
  descricao: string;
  situacao: 'aberta' | 'concluida' | 'cancelada';
  criadaEm: string;
  prazoEm?: string | null;
  prazoLegal?: string | null;
  concluidaEm?: string | null;
  concluidaPor?: string | null;
  registro?: string | null;
  publicacaoId?: string | null;
}

export type TipoPublicacao = 'emenda' | 'decisao' | 'audiencia' | 'outro';
export const TIPOS_PUBLICACAO: TipoPublicacao[] = [
  'emenda',
  'decisao',
  'audiencia',
  'outro',
];

export type SituacaoPublicacao =
  | 'nova'
  | 'sem_cadastro'
  | 'sem_teor'
  | 'nao_classificada'
  | 'distribuida';

export interface Publicacao {
  id: string;
  numeroProcesso: string;
  casoId: string | null;
  cliente?: string | null;
  tribunal: string;
  orgao?: string;
  dataDisponibilizacao: string;
  teor: string;
  fonte: string;
  link?: string | null;
  tiposSugeridos: TipoPublicacao[];
  trecho?: string | null;
  motivo?: string | null;
  tiposConfirmados: TipoPublicacao[];
  situacao: SituacaoPublicacao;
  confirmadaPor?: string | null;
  confirmadaEm?: string | null;
  capturadaEm: string;
}

export interface DocumentoPendente {
  id: string;
  casoId: string;
  descricao: string;
  solicitadoPor: string;
  solicitadoEm: string; // YYYY-MM-DD, reinicia quando o gestor manda insistir
  limiteEm: string;
  situacao: 'aberto' | 'recebido' | 'dispensado';
  recebidoEm?: string | null;
}

export interface RegistroHistorico {
  id: string;
  casoId: string | null;
  cliente?: string | null;
  usuarioId: string;
  usuarioNome: string;
  acao: string;
  texto: string;
  de?: EtapaId | null;
  para?: EtapaId | null;
  pastaDe?: string | null;
  pastaPara?: string | null;
  diasNaEtapa?: number | null;
  urgente?: boolean;
  criadoEm: string;
  chaveUsuario: string;
}

export interface Aviso {
  id: string;
  usuarioId: string;
  texto: string;
  casoId?: string | null;
  criadoEm: string;
  lido: boolean;
}

export interface Configuracao {
  prazos: Record<EtapaTrabalho, number>;
  prazoUrgente: number;
  limiteDocumentos: number;
  limiteDocumentosUrgente: number;
  responsaveis: Record<EtapaTrabalho, string>;
  substitutos: Record<EtapaTrabalho, string>;
  cobraDocumentos: string;
  avisaCasoParado: string;
  recebeDecisao: string;
  recebeAudiencia: string;
  pastas: Record<EtapaId, string>;
  feriados: string[];
  claudeAutorizadoEm?: string | null;
  claudeAutorizadoPor?: string | null;
}

// ---------------------------------------------------------------- Etapas

export interface DefinicaoEtapa {
  id: EtapaId;
  nome: string;
  cor: string;
  botao?: string;
  feito?: string;
}

export const ETAPAS: DefinicaoEtapa[] = [
  { id: 'contrato', nome: 'Contrato', cor: '#2f9188', botao: 'Concluir contrato', feito: 'Concluiu o contrato' },
  { id: 'minuta', nome: 'Minuta', cor: '#4a80c8', botao: 'Concluir minuta', feito: 'Concluiu a minuta' },
  { id: 'execucao', nome: 'Execução', cor: '#c25a8d', botao: 'Concluir peça', feito: 'Concluiu a peça de execução' },
  { id: 'correcao', nome: 'Correção', cor: '#9269be', botao: 'Aprovar e enviar para protocolo', feito: 'Aprovou a correção' },
  { id: 'protocolo', nome: 'Conferência e protocolo', cor: '#C5A880', botao: 'Registrar protocolo', feito: 'Registrou o protocolo' },
  { id: 'ativo', nome: 'Processo ativo', cor: '#3f9264' },
  { id: 'emenda', nome: 'Emenda', cor: '#cf6249', botao: 'Concluir emenda', feito: 'Concluiu a emenda' },
  { id: 'pendente_documentacao', nome: 'Pendentes documentação', cor: '#8d877a' },
  { id: 'encerrado', nome: 'Encerrados', cor: '#737373' },
];

export function etapa(id: EtapaId): DefinicaoEtapa {
  const found = ETAPAS.find((e) => e.id === id);
  if (!found) throw new Error(`Etapa desconhecida: ${id}`);
  return found;
}

/** Etapas do contrato ao protocolo: aceitam pausa, devolução e urgência. */
export const ETAPAS_ATE_PROTOCOLO: EtapaId[] = [
  'contrato',
  'minuta',
  'execucao',
  'correcao',
  'protocolo',
];

export const ateProtocolo = (id: EtapaId) => ETAPAS_ATE_PROTOCOLO.includes(id);

export const NOME_TAREFA: Record<TipoTarefa, string> = {
  audiencia: 'Audiência',
  decisao: 'Decisão sobre alimentos',
  emenda: 'Emenda',
  outro: 'Providência',
  cobrar_documentos: 'Documentos pendentes',
  decidir_sem_resposta: 'Cliente sem resposta',
  aviso_caso_parado: 'Caso parado por falta de documento',
  cobranca_honorarios: 'Cobrança de honorários',
};

export const NOME_TIPO_PUBLICACAO: Record<TipoPublicacao, string> = {
  emenda: 'Emenda',
  decisao: 'Decisão que fixa alimentos',
  audiencia: 'Audiência',
  outro: 'Outro',
};

// ----------------------------------------------------------- Itens e transições

export interface ItemObrigatorio {
  id: string;
  texto: string;
}

export function itensObrigatorios(caso: Pick<Caso, 'etapa' | 'tipo'>): ItemObrigatorio[] {
  switch (caso.etapa) {
    case 'contrato':
      return [
        { id: 'contrato_assinado', texto: 'Contrato assinado' },
        { id: 'procuracao', texto: 'Procuração salva na pasta' },
        { id: 'hipossuficiencia', texto: 'Declaração de hipossuficiência salva na pasta' },
        { id: 'residencia', texto: 'Declaração de residência salva na pasta' },
      ];
    case 'minuta':
      return [{ id: 'minuta_salva', texto: 'Minuta salva na pasta do cliente' }];
    case 'execucao':
      return [
        { id: 'titulo', texto: 'Título na pasta: acordo, liminar ou sentença' },
        { id: 'debito', texto: 'Planilha do débito atualizada' },
      ];
    case 'correcao':
      return [
        { id: 'qualificacao', texto: 'Qualificação das partes conferida' },
        caso.tipo === 'execucao'
          ? { id: 'calculo_rito', texto: 'Cálculo e rito conferidos' }
          : { id: 'provisorios', texto: 'Pedido de alimentos provisórios conferido' },
      ];
    case 'protocolo':
      return [
        { id: 'numerados', texto: 'Documentos organizados e numerados' },
        { id: 'conferencia', texto: 'Conferência final feita' },
      ];
    case 'emenda':
      return [{ id: 'emenda_protocolada', texto: 'Emenda protocolada' }];
    default:
      return [];
  }
}

export function proximaEtapa(caso: Pick<Caso, 'etapa' | 'tipo'>): EtapaId | null {
  switch (caso.etapa) {
    case 'contrato':
      return caso.tipo === 'execucao' ? 'execucao' : 'minuta';
    case 'minuta':
    case 'execucao':
      return 'correcao';
    case 'correcao':
      return 'protocolo';
    case 'protocolo':
    case 'emenda':
      return 'ativo';
    default:
      return null;
  }
}

export function etapasParaDevolver(
  caso: Pick<Caso, 'etapa' | 'tipo' | 'casoOrigemId'>
): EtapaId[] {
  const execucao = caso.tipo === 'execucao';
  switch (caso.etapa) {
    case 'minuta':
      return ['contrato'];
    case 'execucao':
      return caso.casoOrigemId ? [] : ['contrato'];
    case 'correcao':
      return execucao ? ['execucao'] : ['minuta', 'contrato'];
    case 'protocolo':
      return ['correcao', execucao ? 'execucao' : 'minuta'];
    default:
      return [];
  }
}

const RE_PROCESSO = /^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/;

/** Aceita com ou sem máscara e devolve no formato 0000000-00.0000.0.00.0000. */
export function formatarProcesso(valor: string | null | undefined): string | null {
  const texto = String(valor ?? '').trim();
  if (!/^[\d.\-\s]+$/.test(texto)) return null;
  const d = texto.replace(/\D/g, '');
  if (d.length !== 20) return null;
  const f = `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}`;
  return RE_PROCESSO.test(f) ? f : null;
}

/** Confere os dígitos verificadores (módulo 97, Resolução CNJ 65/2008). */
export function digitoProcessoConfere(numero: string): boolean {
  const d = numero.replace(/\D/g, '');
  if (d.length !== 20) return false;
  const semDigito = d.slice(0, 7) + d.slice(9);
  const resto = Number(BigInt(semDigito + '00') % 97n);
  return 98 - resto === Number(d.slice(7, 9));
}

// ------------------------------------------------------------------- Permissões

const PERMISSOES: Record<Perfil, Permissao[]> = {
  gestor: [
    'usarPainel',
    'verTudo',
    'verProcessos',
    'honorarios',
    'verPublicacoes',
    'distribuir',
    'passarSubstituto',
    'abrirExecucao',
    'criarCaso',
    'decidirSemDocumentos',
    'configurar',
  ],
  socio: ['usarPainel', 'verTudo', 'verProcessos', 'honorarios', 'passarSubstituto', 'abrirExecucao', 'criarCaso'],
  visao: ['usarPainel', 'verTudo', 'verProcessos', 'honorarios', 'verPublicacoes', 'abrirExecucao', 'criarCaso'],
  equipe: ['usarPainel'],
  // Contas da lista antiga (AUTHORIZED_EMAILS), com o painel desligado e sem
  // pessoa vinculada em TEAM_EMAILS.
  consulta: ['verProcessos', 'honorarios'],
};

/**
 * Limites por pessoa. Valem acima do acesso escolhido na tela: nem o gestor dá
 * honorários ou assinatura de protocolo a quem não está aqui. Mudar é decisão
 * do escritório e passa pelo código.
 */
const VEEM_HONORARIOS = ['gilmar', 'paulo', 'luis'];
const SEM_ASSINATURA = ['luis', 'carlos', 'paulo_filho', 'cleide', 'laura'];

export const permissoesDe = (perfil: Perfil): Permissao[] => PERMISSOES[perfil] ?? [];
/** O que a pessoa pode de fato: o papel, menos o que o limite dela tira. */
export const permissoesDaPessoa = (u: Pick<Usuario, 'id' | 'perfil'>): Permissao[] =>
  permissoesDe(u.perfil).filter((p) => p !== 'honorarios' || u.perfil === 'consulta' || VEEM_HONORARIOS.includes(u.id));
export const pode = (u: Pick<Usuario, 'id' | 'perfil'>, p: Permissao) => permissoesDaPessoa(u).includes(p);
export const podeTerAssinatura = (id: string) => !SEM_ASSINATURA.includes(id);
export const assina = (u: Pick<Usuario, 'id' | 'assinaProtocolo'>) => u.assinaProtocolo && podeTerAssinatura(u.id);

export const NOME_PERFIL: Record<Perfil, string> = {
  gestor: 'Gestão: vê e configura tudo',
  socio: 'Sócio: visão geral, sem publicações',
  visao: 'Visão de tudo, sem distribuir',
  equipe: 'Equipe: só as próprias tarefas',
  consulta: 'Só consulta: processos e honorários',
};

/**
 * Referência do escritório: quem é quem e qual o papel. O e-mail não fica aqui
 * porque o repositório pode ser lido por terceiros; ele vem de TEAM_EMAILS.
 */
export const EQUIPE_INICIAL: Omit<Usuario, 'email'>[] = [
  { id: 'gilmar', nome: 'Gilmar', funcao: 'Conferência final, protocolo e publicações', perfil: 'gestor', assinaProtocolo: true, ativo: true },
  { id: 'paulo', nome: 'Paulo', funcao: 'Venda, cobrança e assinatura de protocolo', perfil: 'socio', assinaProtocolo: true, ativo: true },
  { id: 'luis', nome: 'Luis', funcao: 'Contratos e procurações', perfil: 'visao', assinaProtocolo: false, ativo: true },
  { id: 'carlos', nome: 'Carlos', funcao: 'Minutas e cobrança de documentos', perfil: 'equipe', assinaProtocolo: false, ativo: true },
  { id: 'paulo_filho', nome: 'Paulo Filho', funcao: 'Correção e preparo do protocolo', perfil: 'equipe', assinaProtocolo: false, ativo: true },
  { id: 'cleide', nome: 'Dra. Cleide', funcao: 'Emendas e protocolo delas', perfil: 'equipe', assinaProtocolo: false, ativo: true },
  { id: 'laura', nome: 'Laura', funcao: 'Audiências e execuções', perfil: 'equipe', assinaProtocolo: false, ativo: true },
];

/** Pessoas com nota de auditoria: o e-mail deve ser revisto pelo escritório. */
const REVISAR_EMAIL = ['luis'];
const CONTA_PESSOAL = /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|uol|bol|terra)\./i;
export const emailARevisar = (u: { id: string; email?: string }) =>
  REVISAR_EMAIL.includes(u.id) && CONTA_PESSOAL.test(u.email ?? '');

/** O que o gestor precisa conferir no acesso de uma pessoa. Só aponta; nada muda sozinho. */
export function notasDeAcesso(u: Pick<Usuario, 'id' | 'perfil'> & { email?: string }): string[] {
  const papel = EQUIPE_INICIAL.find((x) => x.id === u.id)?.perfil;
  return [
    ...(emailARevisar(u) ? ['Entra com e-mail pessoal. Avaliar um do escritório.'] : []),
    ...(papel && papel !== u.perfil ? [`Fora da referência, que é "${NOME_PERFIL[papel]}".`] : []),
  ];
}

/** Quem enxerga um caso: visão geral, responsável atual ou titular da etapa. */
export function podeVerCaso(u: Usuario, caso: Caso, cfg: Configuracao): boolean {
  if (!pode(u, 'usarPainel')) return false;
  if (pode(u, 'verTudo') || caso.responsavelId === u.id) return true;
  return cfg.responsaveis[caso.etapa as EtapaTrabalho] === u.id;
}

// ---------------------------------------------------------------- Configuração

export const CONFIG_PADRAO: Configuracao = {
  prazos: { contrato: 2, minuta: 3, execucao: 3, correcao: 1, protocolo: 2, emenda: 5 },
  prazoUrgente: 1,
  limiteDocumentos: 10,
  limiteDocumentosUrgente: 3,
  responsaveis: {
    contrato: 'luis',
    minuta: 'carlos',
    execucao: 'laura',
    correcao: 'paulo_filho',
    protocolo: 'gilmar',
    emenda: 'cleide',
  },
  substitutos: {
    contrato: 'laura',
    minuta: 'laura',
    execucao: 'carlos',
    correcao: 'cleide',
    protocolo: 'paulo_filho',
    emenda: 'gilmar',
  },
  cobraDocumentos: 'carlos',
  avisaCasoParado: 'paulo',
  recebeDecisao: 'gilmar',
  recebeAudiencia: 'laura',
  pastas: {
    contrato: '01- Etapa Luis',
    minuta: '02- Etapa Carlos',
    execucao: '05- Execução',
    correcao: '03- Etapa Paulo Filho',
    protocolo: '04- Etapa Gilmar',
    ativo: 'Protocolados / Processo Ativo',
    emenda: 'Emendas',
    pendente_documentacao: 'Pendentes Documentação',
    encerrado: 'ZZ - Encerrados',
  },
  // Pontos facultativos e feriado distrital. Os nacionais são calculados.
  feriados: [
    '2026-02-16', '2026-02-17', '2026-06-04', '2026-11-30',
    '2027-02-08', '2027-02-09', '2027-05-27', '2027-11-30',
  ],
};

// ------------------------------------------------------------------ Dias úteis

export function hojeSP(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(agora);
}

const paraUTC = (iso: string) => new Date(`${iso}T12:00:00Z`);
const paraISO = (d: Date) => d.toISOString().slice(0, 10);

export function dataValida(iso: unknown): iso is string {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = paraUTC(iso);
  return !Number.isNaN(d.getTime()) && paraISO(d) === iso;
}

const cacheFeriados = new Map<number, Set<string>>();

/** Feriados nacionais de data fixa e a Sexta-Feira Santa. */
export function feriadosNacionais(ano: number): Set<string> {
  const guardado = cacheFeriados.get(ano);
  if (guardado) return guardado;
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  const sexta = new Date(Date.UTC(ano, mes - 1, dia - 2, 12));
  const lista = new Set([
    ...['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].map((d) => `${ano}-${d}`),
    paraISO(sexta),
  ]);
  cacheFeriados.set(ano, lista);
  return lista;
}

export function diaUtil(iso: string, feriados: string[]): boolean {
  const semana = paraUTC(iso).getUTCDay();
  if (semana === 0 || semana === 6) return false;
  return !feriados.includes(iso) && !feriadosNacionais(Number(iso.slice(0, 4))).has(iso);
}

/** Soma (ou subtrai) dias úteis. A contagem começa no dia útil seguinte. */
export function somarDiasUteis(iso: string, dias: number, feriados: string[]): string {
  const d = paraUTC(iso);
  const passo = dias < 0 ? -1 : 1;
  let faltam = Math.abs(dias);
  while (faltam > 0) {
    d.setUTCDate(d.getUTCDate() + passo);
    if (diaUtil(paraISO(d), feriados)) faltam -= 1;
  }
  return paraISO(d);
}

/** Dias úteis depois de `de` até `ate`, inclusive. Negativo se `ate` vier antes. */
export function diasUteisEntre(de: string, ate: string, feriados: string[]): number {
  if (de === ate) return 0;
  if (ate < de) return -diasUteisEntre(ate, de, feriados);
  const d = paraUTC(de);
  let n = 0;
  while (paraISO(d) < ate) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (diaUtil(paraISO(d), feriados)) n += 1;
  }
  return n;
}

export function prazoDaEtapa(caso: Pick<Caso, 'etapa' | 'urgente'>, cfg: Configuracao): number | null {
  if (!(caso.etapa in cfg.prazos)) return null;
  if (caso.urgente && ateProtocolo(caso.etapa)) return cfg.prazoUrgente;
  return cfg.prazos[caso.etapa as EtapaTrabalho];
}

/** Dias úteis de atraso: conta a partir do dia útil seguinte ao vencimento. */
export function diasDeAtraso(
  item: { prazoEm?: string | null; pausado?: boolean },
  hoje: string,
  feriados: string[]
): number {
  if (!item.prazoEm || item.pausado || hoje <= item.prazoEm) return 0;
  return diasUteisEntre(item.prazoEm, hoje, feriados);
}

export const limiteDocumentos = (urgente: boolean, cfg: Configuracao) =>
  urgente ? cfg.limiteDocumentosUrgente : cfg.limiteDocumentos;

/** Urgência só vale até o protocolo. */
export const urgenteAgora = (c: Pick<Caso, 'urgente' | 'etapa'>) =>
  c.urgente && (ateProtocolo(c.etapa) || c.etapa === 'pendente_documentacao');

/** Urgentes primeiro; depois, os mais antigos na etapa. */
export function ordenarCasos(a: Caso, b: Caso): number {
  return (
    Number(urgenteAgora(b)) - Number(urgenteAgora(a)) ||
    a.entrouNaEtapaEm.localeCompare(b.entrouNaEtapaEm) ||
    a.criadoEm.localeCompare(b.criadoEm)
  );
}
