/**
 * Conferência da carteira numa lista só: o que está conferido, o que falta
 * fazer e o que já foi tratado. Prevalece Planilha oficial > Controle Bambu >
 * Drive > Calendar. Um item some sozinho quando a origem dele é corrigida.
 */
import type { PortfolioHealthReport, RowParseIssue } from './appsScriptMapper.ts';
import { agruparAuditoriaAgenda, descreverNomeDivergente } from './agendaCobrancas.ts';
import { avisoControle, descreverConferencia, type CodigoAlertaControle, type ItemControle } from './controleCobrancas.ts';

/** Parcela sem evento só vira pendência perto do vencimento. */
const DIAS_PARA_LANCAR = 30;

/** Último vencimento que já deveria estar na agenda. */
export const limiteParaLancar = (hojeISO: string) =>
  new Date(Date.parse(`${hojeISO}T00:00:00Z`) + DIAS_PARA_LANCAR * 86_400_000).toISOString().slice(0, 10);

export interface EstadoConferencia {
  id: 'controle' | 'drive' | 'agenda';
  nome: string;
  ok: boolean;
  /** Por que não está conferido. Fica sempre visível. */
  motivo?: string;
  /** O que a leitura achou. */
  achado?: string;
}
export interface ItemConferido {
  texto: string;
  /** Linhas reunidas neste item. */
  detalhes?: string[];
  /** Aparece para planejar; não conta como pendência. */
  depois?: boolean;
}
export interface GrupoConferido {
  id: string;
  titulo: string;
  /** Uma linha curta, sempre visível. */
  nota?: string;
  /** Regra mais longa, atrás do "!". */
  dica?: string;
  /** Substitui a contagem de itens no título. */
  total?: string;
  itens: ItemConferido[];
}
export interface Conferencia {
  estados: EstadoConferencia[];
  fazer: GrupoConferido[];
  tratado: GrupoConferido[];
  /** Quantos itens faltam fazer agora. */
  pendencias: number;
}

const parcelas = (n: number) => `${n} ${n === 1 ? 'parcela' : 'parcelas'}`;
const dataBR = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const itens = (textos: string[]): ItemConferido[] => textos.map((texto) => ({ texto }));

function reunir<T>(lista: T[], chave: (x: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const x of lista) m.set(chave(x), [...(m.get(chave(x)) ?? []), x]);
  return [...m];
}

/** Dez parcelas da mesma cliente ocupam uma linha, com as dez dentro. */
const porCliente = (lista: ItemControle[]): ItemConferido[] =>
  reunir(lista, (i) => i.clienteId).map(([, x]) =>
    x.length === 1
      ? { texto: x[0].texto }
      : { texto: `${x[0].cliente}: ${x.length} parcelas.`, detalhes: x.map((i) => i.texto) }
  );

const DAR_BAIXA = new Set<CodigoAlertaControle>(['PAGA_SEM_PARCELA', 'PAGA_SEM_DATA']);
const NA_OFICIAL = new Set<CodigoAlertaControle>(['CANCELAR_NA_OFICIAL', 'CONTRATO_SEM_CADASTRO']);

export function montarConferencia(
  r: PortfolioHealthReport,
  hojeISO: string,
  celulas: RowParseIssue[] = r.parseIssues
): Conferencia {
  const c = r.controle;
  const agenda = agruparAuditoriaAgenda(r.calendarAudit, hojeISO);
  const agendaLida = Boolean(r.calendarAudit?.verificavel);
  const motivoControle = avisoControle(c);

  const semEvento = agendaLida ? [...agenda.parcelasSemEvento].sort((a, b) => a.vencimento.localeCompare(b.vencimento)) : [];
  const estados: EstadoConferencia[] = [
    { id: 'controle', nome: motivoControle ? 'Bambu não conferido' : 'Bambu conferido', ok: !motivoControle, motivo: motivoControle },
    {
      id: 'drive',
      nome: r.driveUnavailable ? 'Drive não conferido' : 'Drive conferido',
      ok: !r.driveUnavailable,
      motivo: r.driveUnavailable,
    },
    {
      id: 'agenda',
      nome: agendaLida ? 'Agenda conferida' : 'Agenda não conferida',
      ok: agendaLida,
      motivo: agendaLida ? undefined : (agenda.naoConferida ?? 'Esta leitura não trouxe a agenda.'),
      achado: semEvento.length ? `${parcelas(semEvento.length)} sem evento` : undefined,
    },
  ];

  const alertas = c?.alertas ?? [];
  const doControle = (serve: (codigo: CodigoAlertaControle) => boolean) =>
    itens(alertas.filter((a) => serve(a.codigo)).map((a) => a.mensagem));

  // Agenda lida só para diagnóstico não aponta pendência nenhuma.
  const eventos = agendaLida ? [...agenda.eventosSemCasamento, ...agenda.dadosDivergentes] : [];
  const pedeAcao = (a: (typeof eventos)[number]) =>
    a.codigo === 'PAGO_SO_NA_AGENDA' ||
    (a.severidade === 'warning' && (!a.evento.dataISO || a.evento.dataISO >= hojeISO));

  const limite = limiteParaLancar(hojeISO);
  const lancar: ItemConferido[] = reunir(semEvento, (p) => p.vencimento).map(([dia, x]) => ({
    texto: `${dataBR(dia)}: ${parcelas(x.length)}.`,
    detalhes: x.map((p) => `${p.clienteNome}, parcela ${p.numero}/${p.total}`),
    ...(dia > limite ? { depois: true } : {}),
  }));

  const semPasta = r.driveUnavailable
    ? []
    : Object.values(r.healthByClientId)
        .filter((h) => h.warnings.some((w) => w.code === 'MISSING_DRIVE_FOLDER' || w.code === 'INVALID_DRIVE_URL'))
        .map((h) => h.clientName)
        .sort((a, b) => a.localeCompare(b));

  const repetidas = r.driveUnavailable
    ? []
    : Object.values(r.healthByClientId)
        .flatMap((h) => h.warnings.filter((w) => w.code === 'DUPLICATE_DRIVE_FOLDER').map((w) => w.message))
        .sort((a, b) => a.localeCompare(b));

  const comItens = (g: GrupoConferido[]) => g.filter((x) => x.itens.length > 0);
  const fazer = comItens([
    {
      id: 'baixa',
      titulo: 'Dar baixa na planilha oficial',
      nota: 'Pagas no Bambu. Já saíram da cobrança.',
      itens: [...itens((c?.aguardandoBaixa ?? []).map((i) => i.texto)), ...doControle((x) => DAR_BAIXA.has(x))],
    },
    { id: 'oficial', titulo: 'Atualizar a planilha oficial', nota: 'Desistência ou contrato novo que só está no Bambu.', itens: doControle((x) => NA_OFICIAL.has(x)) },
    {
      id: 'controle',
      titulo: 'Acertar no Bambu',
      nota: 'A linha não bate com a planilha oficial.',
      itens: doControle((x) => !DAR_BAIXA.has(x) && !NA_OFICIAL.has(x)),
    },
    { id: 'contratos', titulo: 'Conferir contrato ou ação', nota: 'Não suspende a cobrança.', itens: itens((c?.conferencia ?? []).map(descreverConferencia)) },
    {
      id: 'agenda-lancar',
      titulo: 'Lançar na agenda',
      nota: 'Parcelas sem evento, reunidas por vencimento.',
      dica: `Conta como pendência o que já venceu ou vence em ${DIAS_PARA_LANCAR} dias. O resto aparece para você planejar.`,
      total: `${parcelas(semEvento.length)} em ${lancar.length} ${lancar.length === 1 ? 'data' : 'datas'}`,
      itens: lancar,
    },
    { id: 'agenda-corrigir', titulo: 'Corrigir na agenda', nota: 'Vale a planilha oficial.', itens: itens(eventos.filter(pedeAcao).map((a) => a.mensagem)) },
    {
      id: 'nomes',
      titulo: 'Acertar o nome',
      nota: 'Vale a grafia da planilha oficial.',
      itens: itens(agenda.nomesDivergentes.filter((n) => n.severidade === 'warning').map(descreverNomeDivergente)),
    },
    { id: 'drive', titulo: 'Sem pasta válida no Drive', nota: 'Falta o link ou a pasta não foi encontrada.', itens: itens(semPasta) },
    { id: 'drive-repetidas', titulo: 'Mais de uma pasta no Drive', nota: 'Vale a da etapa em andamento. Reúna os arquivos nela.', itens: itens(repetidas) },
    {
      id: 'celulas',
      titulo: 'Corrigir célula na planilha oficial',
      nota: 'Ficam fora da conta até a correção.',
      itens: itens(celulas.map((x) => `${x.clientName}, ${x.scope}, campo ${x.field}: "${x.rawValue || 'vazio'}". ${x.reason}`)),
    },
  ]);
  const tratado = comItens([
    { id: 'realinhadas', titulo: 'Realinhadas', nota: 'Cobrar só na nova data. O contrato não mudou.', itens: porCliente(c?.realinhadas ?? []) },
    { id: 'fora', titulo: 'Fora da cobrança', nota: 'Protesto, arquivada ou desistência. O saldo segue no total oficial.', itens: itens((c?.foraDaCobranca ?? []).map((i) => i.texto)) },
    {
      id: 'baixas-ok',
      titulo: 'Baixas confirmadas',
      itens: c?.baixasConfirmadas ? itens([`${c.baixasConfirmadas} pagamentos do Bambu já estão na planilha oficial.`]) : [],
    },
    { id: 'agenda-passada', titulo: 'Agenda, sem ação', nota: 'Eventos que já passaram ou só informam.', itens: itens(eventos.filter((a) => !pedeAcao(a)).map((a) => a.mensagem)) },
    { id: 'nomes-acento', titulo: 'Nome com acento diferente', itens: itens(agenda.nomesDivergentes.filter((n) => n.severidade === 'info').map(descreverNomeDivergente)) },
  ]);

  return { estados, fazer, tratado, pendencias: fazer.reduce((n, g) => n + g.itens.filter((i) => !i.depois).length, 0) };
}
