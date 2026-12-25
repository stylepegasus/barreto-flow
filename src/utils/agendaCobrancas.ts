/**
 * Conciliação determinística da agenda de cobranças.
 *
 * Ordem obrigatória: 1º Planilha oficial, 2º Google Drive, 3º Google Calendar.
 * A planilha manda; Drive e Calendar só confirmam ou divergem.
 *
 * Regras desta conciliação:
 * - todo evento lido termina em exatamente uma situação; nenhum é descartado;
 * - um evento cobre no máximo uma parcela;
 * - parcela só é dada como "sem evento" se a agenda foi lida por inteiro e o
 *   vencimento cai dentro do período lido;
 * - nada aqui grava em planilha, Drive ou Calendar.
 */
import type {
  AgendaLeitura,
  AppsScriptCalendarEventRow,
  AppsScriptDriveEtapaRow,
  ClientCase,
  Installment,
} from '../types/honorarios.ts';
import { dataDeCobranca } from './honorariosLogic.ts';
import {
  normalizeText,
  parseBRLAmountStrict,
  parseFlexibleDateStrict,
  toCents,
} from './sheetArchitecture.ts';

const FUSO_ESCRITORIO = 'America/Sao_Paulo';
const DIA_MS = 86_400_000;

/** Período mínimo lido em volta de hoje e limite máximo, em dias. */
export const AGENDA_DIAS_ATRAS = 60;
export const AGENDA_DIAS_A_FRENTE = 180;
const AGENDA_MAX_DIAS_ATRAS = 730;
const AGENDA_MAX_DIAS_A_FRENTE = 1_095;
const MARGEM_JANELA_DIAS = 10;

/** Tolerâncias para reconhecer o evento de uma parcela em dia diferente. */
const MAX_DIAS_MESMA_PARCELA = 45;
const MAX_DIAS_PROXIMIDADE = 7;

export type ClasseEvento = 'cobranca' | 'indefinido' | 'outro';

export interface EventoAgenda {
  /** Identificador estável dentro desta leitura (id do Google + início). */
  chave: string;
  id?: string;
  titulo: string;
  descricao: string;
  inicio: string;
  fim: string;
  /** Data local em São Paulo (AAAA-MM-DD). Ausente se o início for ilegível. */
  dataISO?: string;
  /** Hora local em São Paulo (HH:MM). Ausente em evento de dia inteiro. */
  hora?: string;
  diaInteiro: boolean;
  classe: ClasseEvento;
  marcadoPago: boolean;
  nomeNoEvento?: string;
  valor?: number;
  valores: number[];
  parcelaNumero?: number;
  parcelaTotal?: number;
  /**
   * Linha de um evento que reúne as cobranças do dia. O evento do Google é de
   * várias clientes: nunca pode ser alterado como se fosse de uma só.
   */
  linhaDoGrupo?: number;
}

export type SituacaoEvento =
  | 'conciliado'
  | 'conciliado_com_divergencia'
  | 'sem_parcela'
  | 'so_no_drive'
  | 'nao_consta'
  | 'ambiguo'
  | 'sem_nome'
  | 'sem_data'
  | 'indefinido'
  | 'outro_compromisso';

export type CodigoAlertaAgenda =
  | 'NOME_DIVERGENTE'
  | 'DATA_DIVERGENTE'
  | 'VALOR_DIVERGENTE'
  | 'PARCELA_DIVERGENTE'
  | 'PAGO_SO_NA_AGENDA'
  | 'PARCELA_JA_PAGA'
  | 'AGUARDANDO_BAIXA'
  | 'SEM_PARCELA'
  | 'DATA_ANTIGA'
  | 'CLIENTE_CANCELADA'
  | 'FORA_DA_COBRANCA'
  | 'SO_NO_DRIVE'
  | 'NAO_CONSTA'
  | 'AMBIGUO'
  | 'SEM_NOME'
  | 'SEM_DATA'
  | 'INDEFINIDO';

/**
 * acento: só acento, partícula ou abreviação (Jr./Júnior); mesma pessoa.
 * sufixo: Filho, Neto, Júnior ou sobrenome final a mais; pode ser outra pessoa.
 * grafia: uma letra trocada. incompleto: falta parte do nome.
 * diferente: pasta ligada à cliente por semelhança fraca.
 */
export type TipoDivergenciaNome =
  | 'acento'
  | 'sufixo'
  | 'grafia'
  | 'incompleto'
  | 'diferente';

export interface NomeDivergente {
  tipo: TipoDivergenciaNome;
  severidade: 'warning' | 'info';
  fonteBase: 'planilha' | 'drive';
  nomeBase: string;
  fonte: 'drive' | 'calendar';
  nome: string;
  clienteId?: string;
  /** Quantos eventos trazem este mesmo nome (só para o Calendar). */
  eventos: number;
}

export interface AlertaAgenda {
  codigo: CodigoAlertaAgenda;
  severidade: 'warning' | 'info';
  mensagem: string;
}

export interface EventoConciliado extends EventoAgenda {
  situacao: SituacaoEvento;
  clienteId?: string;
  clienteNome?: string;
  parcelaId?: string;
  pastaDrive?: string;
  etapaDrive?: string;
  alertas: AlertaAgenda[];
}

export type SituacaoParcelaAgenda =
  | 'com_evento'
  | 'sem_evento'
  | 'fora_do_periodo'
  | 'nao_verificada';

export interface ParcelaPendenteAgenda {
  clienteId: string;
  clienteNome: string;
  parcelaId: string;
  numero: number;
  total: number;
  vencimento: string;
  situacao: SituacaoParcelaAgenda;
  eventoChave?: string;
}

export interface AuditoriaAgenda {
  leitura: AgendaLeitura;
  /** true somente quando a agenda foi lida por inteiro. */
  verificavel: boolean;
  /**
   * Eventos vindos de agenda não confirmada como a de cobranças. São exibidos
   * para diagnóstico, mas não conferem parcela nem marcam cliente.
   */
  diagnostico: boolean;
  driveLido: boolean;
  totais: {
    /** Eventos do Google; um deles pode reunir várias cobranças. */
    eventosLidos: number;
    eventosAgrupados: number;
    /** Cobranças tiradas dos eventos agrupados, uma por linha. */
    cobrancasAgrupadas: number;
    cobrancas: number;
    conciliados: number;
    conciliadosComDivergencia: number;
    semCorrespondencia: number;
    indefinidos: number;
    outrosCompromissos: number;
    alertas: number;
    parcelasPendentes: number;
    parcelasComEvento: number;
    parcelasSemEvento: number;
    parcelasForaDoPeriodo: number;
    parcelasNaoVerificadas: number;
  };
  eventos: EventoConciliado[];
  parcelasPendentes: ParcelaPendenteAgenda[];
  /** Nomes que não batem entre Planilha, Drive e Calendar, sem repetição. */
  nomesDivergentes: NomeDivergente[];
  /** parcela → id do evento, só com identidade exata e mesma data. */
  vinculosSeguros: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Período de leitura
// ---------------------------------------------------------------------------

function somarDias(iso: string, dias: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + dias * DIA_MS)
    .toISOString()
    .slice(0, 10);
}

function distanciaDias(a: string, b: string): number {
  return Math.abs(
    Math.round(
      (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DIA_MS
    )
  );
}

/** Período que cobre todas as parcelas em aberto da planilha. */
export function calcularPeriodoAgenda(
  vencimentosEmAberto: Array<string | undefined>,
  hojeISO: string
): { de: string; ate: string } {
  let de = somarDias(hojeISO, -AGENDA_DIAS_ATRAS);
  let ate = somarDias(hojeISO, AGENDA_DIAS_A_FRENTE);
  for (const bruto of vencimentosEmAberto) {
    const lido = parseFlexibleDateStrict(bruto);
    if (!lido.ok || !lido.iso) continue;
    const antes = somarDias(lido.iso, -MARGEM_JANELA_DIAS);
    const depois = somarDias(lido.iso, MARGEM_JANELA_DIAS);
    if (antes < de) de = antes;
    if (depois > ate) ate = depois;
  }
  const pisoDe = somarDias(hojeISO, -AGENDA_MAX_DIAS_ATRAS);
  const tetoAte = somarDias(hojeISO, AGENDA_MAX_DIAS_A_FRENTE);
  return { de: de < pisoDe ? pisoDe : de, ate: ate > tetoAte ? tetoAte : ate };
}

const STATUS_LEITURA = new Set<AgendaLeitura['status']>([
  'lida',
  'parcial',
  'falhou',
  'nao_configurada',
  'nao_confirmada',
]);

/**
 * Só a agenda configurada vale como conferida, inteira ou em parte. O Code.gs
 * 2.2 dizia "lida" sem informar qual agenda leu: serve de diagnóstico.
 */
function exigirAgendaDeCobrancas(
  leitura: AgendaLeitura,
  versaoContrato?: unknown
): AgendaLeitura {
  if (
    leitura.origem === 'agenda_configurada' ||
    (leitura.status !== 'lida' && leitura.status !== 'parcial')
  ) {
    return leitura;
  }
  const versao = String(versaoContrato ?? '').match(/^\d+\.\d+/)?.[0];
  return {
    ...leitura,
    status: 'nao_confirmada',
    motivo: [
      leitura.motivo,
      leitura.origem === 'agenda_padrao'
        ? undefined
        : `O Apps Script${versao ? ` ${versao}` : ''} não informa qual agenda leu. Publique o Code.gs atual na mesma implantação.`,
    ]
      .filter(Boolean)
      .join(' '),
  };
}

/**
 * Situação da leitura informada pela origem. Versões antigas do Apps Script não
 * a informam e liam a agenda padrão da conta: não provam nada sobre a agenda de
 * cobranças, com ou sem eventos.
 */
export function resolverLeituraAgenda(payload: {
  agendaLeitura?: AgendaLeitura;
  eventosAgenda?: unknown;
  versaoContrato?: unknown;
  geradoEm?: unknown;
}): AgendaLeitura {
  const informada = payload.agendaLeitura;
  if (
    informada &&
    typeof informada === 'object' &&
    STATUS_LEITURA.has(informada.status)
  ) {
    return exigirAgendaDeCobrancas(informada, payload.versaoContrato);
  }
  if (!Array.isArray(payload.eventosAgenda) || payload.eventosAgenda.length === 0) {
    return {
      status: 'nao_confirmada',
      motivo:
        'A origem devolveu a agenda vazia sem confirmar que conseguiu lê-la.',
    };
  }
  const gerado =
    String(payload.versaoContrato ?? '').startsWith('2.1') &&
    typeof payload.geradoEm === 'string'
      ? dataHoraLocal(payload.geradoEm).dataISO
      : undefined;
  return {
    status: 'nao_confirmada',
    motivo:
      'Os eventos vieram de uma versão do Apps Script que não informa qual agenda leu.',
    // O contrato 2.1 lia sempre 60 dias para trás e 180 para a frente.
    de: gerado ? somarDias(gerado, -AGENDA_DIAS_ATRAS) : undefined,
    ate: gerado ? somarDias(gerado, AGENDA_DIAS_A_FRENTE) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Normalização do evento
// ---------------------------------------------------------------------------

const formatadorLocal = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_ESCRITORIO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function dataHoraLocal(bruto: string): { dataISO?: string; hora?: string } {
  const texto = bruto.trim();
  if (!texto) return {};
  // Instante com fuso explícito: converte para São Paulo.
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(texto)) {
    const ms = Date.parse(texto);
    if (Number.isNaN(ms)) return {};
    const p: Record<string, string> = {};
    for (const parte of formatadorLocal.formatToParts(new Date(ms))) {
      p[parte.type] = parte.value;
    }
    return {
      dataISO: `${p.year}-${p.month}-${p.day}`,
      hora: `${p.hour}:${p.minute}`,
    };
  }
  const lido = parseFlexibleDateStrict(texto);
  if (!lido.ok || !lido.iso) return {};
  const hora = texto.match(/[T\s](\d{2}:\d{2})/)?.[1];
  return { dataISO: lido.iso, hora };
}

const CONECTIVOS = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'del']);

/** Palavras que nunca identificam a cliente. */
const PALAVRAS_GENERICAS = new Set(
  (
    'cobranca cobrancas cobrar honorario honorarios parcela parcelas parc vencimento vencimentos venc vence vencendo ' +
    'pagamento pagamentos pagar pago paga quitado quitada receber recebimento recebido recebida pix boleto entrada ' +
    'mensalidade sinal acordo contrato contratual contratuais cliente clientes ref referente lembrete lembrar aviso ' +
    'valor reais saldo restante ultima primeira segunda terceira quarta quinta sexta setima oitava nona decima hoje ' +
    'amanha mes dia divorcio consensual litigioso pensao alimentos alimenticia guarda inventario familia curatela ' +
    'interdicao uniao estavel acao processo dr dra sr sra atrasada atrasado atraso pendente aberto via enviar mandar ' +
    'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro ' +
    'para com no na em ao a o as os por'
  ).split(' ')
);

function palavras(texto: string): string[] {
  return normalizeText(texto)
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

/** Nome de pessoa reduzido ao que identifica: sem acento, caixa e conectivo. */
export function tokensNome(nome: string): string[] {
  return palavras(nome.replace(/\([^)]*\)/g, ' ')).filter(
    (t) => !CONECTIVOS.has(t) && !/^\d+$/.test(t)
  ).map((t) => (t === 'jr' ? 'junior' : t));
}

function extrairNome(titulo: string): string | undefined {
  const limpo = titulo
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/R\$\s*[\d.,]+/gi, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\b\d{1,3}\s+de\s+\d{1,3}\b/gi, ' ')
    .replace(/\b\d+[ªºa-z]?(?![a-zà-ú])/gi, ' ');
  const segmentos = limpo.split(/[–—:|•·;(),/]|\s-+\s|\s-|-\s/);
  const candidatos: string[] = [];
  for (const segmento of segmentos) {
    const termos = segmento
      .split(/\s+/)
      .map((t) => t.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))
      .filter((t) => t && !PALAVRAS_GENERICAS.has(normalizeText(t)));
    while (termos.length && CONECTIVOS.has(normalizeText(termos[0]))) {
      termos.shift();
    }
    while (termos.length && CONECTIVOS.has(normalizeText(termos.at(-1)!))) {
      termos.pop();
    }
    if (termos.some((t) => t.length >= 3)) candidatos.push(termos.join(' '));
  }
  return (
    candidatos.find((c) => tokensNome(c).length >= 2) ?? candidatos[0]
  );
}

function extrairValores(texto: string): number[] {
  const achados: number[] = [];
  const re = /(?:R\$|\bvalor\b\s*:?)\s*(\d[\d.]*(?:,\d{1,2})?)/gi;
  for (const m of texto.matchAll(re)) {
    const lido = parseBRLAmountStrict(m[1].replace(/\.$/, ''));
    if (lido.ok && lido.value > 0 && !achados.includes(lido.value)) {
      achados.push(lido.value);
    }
  }
  return achados;
}

function extrairParcela(
  texto: string,
  dataISO?: string
): { numero?: number; total?: number } {
  const t = normalizeText(texto);
  const explicita = t.match(
    /\bparc(?:ela)?s?\.?\s*(?:n[ºo.]*\s*)?(\d{1,3})(?:\s*[ªºa])?(?:\s*(?:\/|de)\s*(\d{1,3})(?![\d/]))?/
  );
  const ordinal = t.match(/\b(\d{1,3})\s*[ªºa]\s*parc/);
  const solta = [...t.matchAll(/(?<![\d/])(\d{1,3})\/(\d{1,3})(?![\d/])/g)].find(
    (m) => {
      const n = Number(m[1]);
      const total = Number(m[2]);
      if (n < 1 || n > total) return false;
      // "10/12" pode ser a própria data do evento: não é número de parcela.
      return dataISO?.slice(5) !== `${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    }
  );
  const achado = explicita ?? ordinal ?? solta;
  if (!achado) return {};
  const numero = Number(achado[1]);
  const total = achado[2] ? Number(achado[2]) : undefined;
  return numero > 0 ? { numero, total } : {};
}

const RE_COBRANCA = /\b(cobranca|cobrancas|cobrar|honorario|honorarios|parcela|parcelas|mensalidade)\b/;
const RE_COBRANCA_NO_INICIO = /^\W*(?:cobranca|cobrancas|cobrar|honorario|honorarios|parcela|mensalidade)\b/;
const RE_COBRANCA_FRACA = /\b(vencimento|vence|pagamento|pagar|pix|boleto|entrada|receber|quitar)\b/;
const RE_OUTRO = /\b(audiencia|reuniao|prazo|pericia|sessao|julgamento|contestacao|recurso|protocolo|protocolar|consulta|atendimento|diligencia|sustentacao|intimacao)\b/;

function classificar(
  titulo: string,
  descricao: string,
  temValorOuParcela: boolean
): { classe: ClasseEvento; indicioFraco: boolean } {
  const t = normalizeText(titulo.replace(/\[[^\]]*\]/g, ' '));
  const d = normalizeText(descricao);
  const indicioFraco = RE_COBRANCA_FRACA.test(t);
  if (RE_COBRANCA_NO_INICIO.test(t)) return { classe: 'cobranca', indicioFraco };
  if (RE_OUTRO.test(t)) return { classe: 'outro', indicioFraco: false };
  if (RE_COBRANCA.test(t) || RE_COBRANCA.test(d) || temValorOuParcela) {
    return { classe: 'cobranca', indicioFraco };
  }
  return { classe: 'indefinido', indicioFraco };
}

export function normalizarEventoAgenda(
  bruto: AppsScriptCalendarEventRow | null | undefined,
  indice = 0
): EventoAgenda {
  const id = String(bruto?.id ?? '').trim() || undefined;
  const titulo = String(bruto?.titulo ?? '').trim();
  const descricao = String(bruto?.descricao ?? '')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<br\s*\/?>|<\/(?:p|li|ul|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .trim();
  const inicio = String(bruto?.inicio ?? '').trim();
  const fim = String(bruto?.fim ?? '').trim();
  const local = dataHoraLocal(inicio);
  const fimLocal = dataHoraLocal(fim);
  const diaInteiro =
    bruto?.diaInteiro ??
    (Boolean(local.dataISO) &&
      (!local.hora ||
        (local.hora === '00:00' &&
          fimLocal.hora === '00:00' &&
          fimLocal.dataISO !== local.dataISO)));
  const texto = `${titulo}\n${descricao}`;
  const valores = extrairValores(texto);
  const parcela = extrairParcela(texto, local.dataISO);
  const { classe } = classificar(
    titulo,
    descricao,
    valores.length > 0 || parcela.numero !== undefined
  );
  const nomeNaDescricao = descricao.match(/\bcliente\s*:\s*([^\n|·;,]+)/i)?.[1];

  return {
    chave: `${id ?? `sem-id-${indice + 1}`}@${inicio || 'sem-inicio'}`,
    id,
    titulo,
    descricao,
    inicio,
    fim,
    dataISO: local.dataISO,
    hora: diaInteiro ? undefined : local.hora,
    diaInteiro,
    classe,
    marcadoPago: /\[\s*(?:pago|paga|quitad[oa])\s*\]/i.test(titulo),
    nomeNoEvento:
      extrairNome(titulo) ??
      (nomeNaDescricao ? extrairNome(nomeNaDescricao) : undefined),
    valor: valores[0],
    valores,
    parcelaNumero: parcela.numero,
    parcelaTotal: parcela.total,
  };
}

const RE_LINHA_COM_MARCADOR = /^\s*[•·●▪◦*–—-]\s*(?=.*\p{L})/u;
const RE_LINHA_COM_PARCELA = /^\s*(?!total\b|cobran|↳)\p{L}.*\s[—–-]\s*R\$.*\bparcela\b/iu;
const RE_LINHA_PAGA = /(?<!\b(?:n[ãa]o|parcialmente)\s)\b(?:paga|pago|quitad[ao])\b(?!\s+parcial)/i;

/**
 * O escritório reúne as cobranças do dia em um evento só, com uma cliente por
 * linha na descrição: "• Nome — R$ 200,00 (Parcela 2/10 | Boleto) — PAGA".
 * Cada linha vira uma cobrança própria; os demais eventos seguem como estão.
 */
export function separarCobrancasDoEvento(evento: EventoAgenda): EventoAgenda[] {
  if (evento.classe !== 'cobranca' || evento.nomeNoEvento) return [evento];
  const linhas = evento.descricao
    .split('\n')
    .filter((l) => RE_LINHA_COM_MARCADOR.test(l) || RE_LINHA_COM_PARCELA.test(l));
  if (!linhas.some((l) => /R\$|\bparcela\b/i.test(l))) return [evento];

  // O evento pode ir para o dia útil seguinte: vale o vencimento escrito nele.
  const escrito = evento.descricao.match(
    /\bvencimento\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{4})/i
  )?.[1];
  const lido = escrito ? parseFlexibleDateStrict(escrito) : undefined;
  const vencimento =
    lido?.ok &&
    lido.iso &&
    (!evento.dataISO ||
      distanciaDias(lido.iso, evento.dataISO) <= MAX_DIAS_MESMA_PARCELA)
      ? lido.iso
      : evento.dataISO;

  return linhas.map((bruta, i) => {
    const linha = bruta.replace(RE_LINHA_COM_MARCADOR, '').trim();
    const nome = linha
      .split(/\s+[—–-]\s+|\s*[—–:|]?\s*R\$/)[0]
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const valores = extrairValores(linha);
    const parcela = extrairParcela(linha, vencimento);
    return {
      ...evento,
      chave: `${evento.chave}#${i + 1}`,
      descricao: linha,
      dataISO: vencimento,
      marcadoPago: evento.marcadoPago || RE_LINHA_PAGA.test(linha.slice(nome.length)),
      nomeNoEvento: tokensNome(nome).length > 0 ? nome : undefined,
      valor: valores[0],
      valores,
      parcelaNumero: parcela.numero,
      parcelaTotal: parcela.total,
      linhaDoGrupo: i + 1,
    };
  });
}

// ---------------------------------------------------------------------------
// Comparação de nomes
// ---------------------------------------------------------------------------

/** Igual, ou com uma única letra trocada, a mais ou a menos (5+ letras). */
export function tokenParecido(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) {
    return false;
  }
  const [curto, longo] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  while (i < curto.length && curto[i] === longo[i]) i += 1;
  return curto.length === longo.length
    ? curto.slice(i + 1) === longo.slice(i + 1)
    : curto.slice(i) === longo.slice(i + 1);
}

function contemSequencia(texto: string[], nome: string[]): boolean {
  if (nome.length === 0) return false;
  return ` ${texto.join(' ')} `.includes(` ${nome.join(' ')} `);
}

type NivelNome = 'exato' | 'divergente' | 'diferente';

function compararNomes(evento: string[], cadastro: string[]): NivelNome {
  if (evento.length === 0 || cadastro.length === 0) return 'diferente';
  if (evento.join(' ') === cadastro.join(' ')) return 'exato';
  const [curto, longo] =
    evento.length <= cadastro.length ? [evento, cadastro] : [cadastro, evento];
  if (curto.length === 1) {
    return curto[0].length >= 4 && tokenParecido(curto[0], longo[0])
      ? 'divergente'
      : 'diferente';
  }
  if (curto.every((t) => longo.some((l) => tokenParecido(t, l)))) {
    return 'divergente';
  }
  return tokenParecido(evento[0], cadastro[0]) &&
    tokenParecido(evento.at(-1)!, cadastro.at(-1)!)
    ? 'divergente'
    : 'diferente';
}

export const SUFIXOS_FAMILIARES = new Set([
  'filho', 'filha', 'junior', 'neto', 'neta', 'sobrinho', 'sobrinha',
]);

/** Nome como está escrito, sem distinguir caixa, pontuação ou número. */
function grafiaLiteral(nome: string): string {
  return nome
    .normalize('NFC')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^\p{L}]+/gu, ' ')
    .trim();
}

export function classificarDivergenciaNome(
  base: string,
  outro: string
): TipoDivergenciaNome | undefined {
  const a = tokensNome(base);
  const b = tokensNome(outro);
  if (a.join(' ') === b.join(' ')) {
    return grafiaLiteral(base) === grafiaLiteral(outro) ? undefined : 'acento';
  }
  const semSufixo = (t: string[]) =>
    t.filter((x) => !SUFIXOS_FAMILIARES.has(x)).join(' ');
  if (semSufixo(a) === semSufixo(b)) return 'sufixo';
  if (a.length === b.length && a.every((t, i) => tokenParecido(t, b[i]))) {
    return 'grafia';
  }
  const [curto, longo] = a.length <= b.length ? [a, b] : [b, a];
  if (curto.length >= 2 && curto.every((t, i) => t === longo[i])) return 'sufixo';
  return compararNomes(a, b) === 'diferente' ? 'diferente' : 'incompleto';
}

const DESCRICAO_TIPO: Record<TipoDivergenciaNome, string> = {
  acento: 'acento ou partícula',
  sufixo: 'sufixo ou sobrenome a mais; pode ser outra pessoa',
  grafia: 'uma letra diferente',
  incompleto: 'nome incompleto',
  diferente: 'nomes diferentes; pode ser outra pessoa',
};

const NOME_FONTE = { planilha: 'Planilha', drive: 'Drive', calendar: 'Calendar' };

export function descreverNomeDivergente(n: NomeDivergente): string {
  return `${NOME_FONTE[n.fonteBase]} "${n.nomeBase}" × ${NOME_FONTE[n.fonte]} "${n.nome}" (${DESCRICAO_TIPO[n.tipo]})${
    n.eventos > 1 ? `, em ${n.eventos} eventos` : ''
  }.`;
}

interface Cadastro<T> {
  item: T;
  tokens: string[];
  cpf?: string;
}

interface Identificacao<T> {
  nivel: 'exato' | 'divergente';
  achados: Array<Cadastro<T>>;
}

function identificar<T>(
  evento: EventoAgenda,
  cadastros: Array<Cadastro<T>>
): Identificacao<T> | undefined {
  const texto = `${evento.titulo}\n${evento.descricao}`;
  const nomeEvento = tokensNome(evento.nomeNoEvento ?? '');

  const cpfs = new Set(
    [...texto.matchAll(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g)].map((m) =>
      m[0].replace(/\D/g, '')
    )
  );
  if (cpfs.size > 0) {
    const porCpf = cadastros.filter((c) => c.cpf && cpfs.has(c.cpf));
    if (porCpf.length > 0) {
      const nomeBate = porCpf.some(
        (c) =>
          nomeEvento.length === 0 ||
          compararNomes(nomeEvento, c.tokens) === 'exato'
      );
      return { nivel: nomeBate ? 'exato' : 'divergente', achados: porCpf };
    }
  }

  const titulo = tokensNome(evento.titulo);
  const descricao = tokensNome(evento.descricao);
  let exatos = cadastros.filter(
    (c) =>
      compararNomes(nomeEvento, c.tokens) === 'exato' ||
      // Nome completo no título, sem sobrar outro sobrenome no evento.
      (c.tokens.length >= 2 &&
        contemSequencia(titulo, c.tokens) &&
        nomeEvento.every((t) => c.tokens.includes(t))) ||
      (nomeEvento.length === 0 &&
        c.tokens.length >= 2 &&
        contemSequencia(descricao, c.tokens))
  );
  // "Ana Lima" dentro de "Ana Lima Souza": vale o nome mais completo.
  exatos = exatos.filter(
    (c) =>
      !exatos.some(
        (o) =>
          o.tokens.length > c.tokens.length && contemSequencia(o.tokens, c.tokens)
      )
  );
  if (exatos.length > 0) return { nivel: 'exato', achados: exatos };

  const parecidos = cadastros.filter(
    (c) => compararNomes(nomeEvento, c.tokens) === 'divergente'
  );
  return parecidos.length > 0
    ? { nivel: 'divergente', achados: parecidos }
    : undefined;
}

// ---------------------------------------------------------------------------
// Conciliação
// ---------------------------------------------------------------------------

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso?: string) =>
  iso ? iso.split('-').reverse().join('/') : 'data ilegível';

export function chaveParcela(clienteId: string, parcelaId: string): string {
  return `${clienteId}|${parcelaId}`;
}

export function nomeDaPasta(pasta: string): string {
  return pasta
    .replace(/^(?:[a-z]{1,5}\s*[-–_.]?\s*\d{1,5}|\d{1,5})\s*[-–—._|:]\s*/i, '')
    .replace(
      /\s*[-–—_|/]\s*(?:div[oó]rcio|pens[aã]o|guarda|alimentos|invent[aá]rio|fam[ií]lia|curatela|interdi[çc][aã]o).*$/i,
      ''
    );
}

/** Nome da cliente na pasta, sem código, ação ou outra anotação. */
function nomeClienteNaPasta(pasta: string, cliente: string): string {
  const limpo = nomeDaPasta(pasta).trim();
  return tokensNome(limpo).join(' ') === tokensNome(cliente).join(' ')
    ? limpo
    : (extrairNome(limpo) ?? limpo);
}

/** "01- Etapa Luis": contrato recém-chegado, que pode ainda não estar na planilha. */
const ehPrimeiraEtapa = (etapa: string) =>
  /^0?1\b.*\bluis\b/.test(normalizeText(etapa));

const situacaoPrecisaAtencao = (s: SituacaoEvento) =>
  s === 'sem_parcela' ||
  s === 'so_no_drive' ||
  s === 'nao_consta' ||
  s === 'ambiguo' ||
  s === 'sem_nome' ||
  s === 'sem_data';

const compararTexto = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function hojeEmSaoPaulo(): string {
  return dataHoraLocal(new Date().toISOString()).dataISO!;
}

export function conciliarAgenda(entrada: {
  clientes: ClientCase[];
  driveEtapas?: AppsScriptDriveEtapaRow[];
  driveLido?: boolean;
  eventos: AppsScriptCalendarEventRow[];
  leitura: AgendaLeitura;
  hojeISO?: string;
}): AuditoriaAgenda {
  const { clientes } = entrada;
  const leitura = exigirAgendaDeCobrancas(entrada.leitura);
  const hoje = entrada.hojeISO ?? hojeEmSaoPaulo();
  const driveLido = entrada.driveLido ?? true;
  const verificavel = leitura.status === 'lida';
  const diagnostico = leitura.status === 'nao_confirmada';

  // 1º Planilha
  const daPlanilha: Array<Cadastro<ClientCase>> = clientes.map((c) => {
    const cpf = String(c.cpf ?? '').replace(/\D/g, '');
    return {
      item: c,
      tokens: tokensNome(c.fullName),
      cpf: cpf.length === 11 ? cpf : undefined,
    };
  });
  // 3º Drive
  const doDrive: Array<Cadastro<AppsScriptDriveEtapaRow>> = (
    entrada.driveEtapas ?? []
  ).map((d) => ({
    item: d,
    tokens: tokensNome(nomeDaPasta(String(d.nomePasta ?? ''))),
  }));

  // 4º Calendar
  const eventos: EventoConciliado[] = entrada.eventos
    .flatMap((e, i) => separarCobrancasDoEvento(normalizarEventoAgenda(e, i)))
    .map((e) => ({
      ...e,
      situacao: 'indefinido' as SituacaoEvento,
      alertas: [] as AlertaAgenda[],
    }))
    .sort(
      (a, b) =>
        compararTexto(a.dataISO ?? '', b.dataISO ?? '') ||
        compararTexto(a.hora ?? '', b.hora ?? '') ||
        compararTexto(a.inicio + (a.id ?? ''), b.inicio + (b.id ?? '')) ||
        (a.linhaDoGrupo ?? 0) - (b.linhaDoGrupo ?? 0) ||
        compararTexto(a.chave, b.chave)
    );
  const agrupadas = eventos.filter((e) => e.linhaDoGrupo !== undefined);

  const nomes = new Map<string, NomeDivergente>();
  const registrarNome = (n: Omit<NomeDivergente, 'severidade' | 'eventos'>) => {
    const chave = [n.clienteId, n.fonteBase, n.nomeBase, n.fonte, grafiaLiteral(n.nome)].join('|');
    const anterior = nomes.get(chave);
    if (anterior) {
      anterior.eventos += 1;
      return;
    }
    nomes.set(chave, {
      ...n,
      severidade: n.tipo === 'acento' ? 'info' : 'warning',
      eventos: n.fonte === 'calendar' ? 1 : 0,
    });
  };

  // Planilha × Drive: a pasta já ligada à cliente tem o mesmo nome?
  const pastaPorUrl = new Map(
    (entrada.driveEtapas ?? []).map((d) => [String(d.urlPasta ?? ''), d])
  );
  for (const cliente of clientes) {
    const pasta = pastaPorUrl.get(cliente.driveFolderUrl)?.nomePasta;
    if (cliente.isCanceled || !pasta) continue;
    const nome = nomeClienteNaPasta(pasta, cliente.fullName);
    const tipo = classificarDivergenciaNome(cliente.fullName, nome);
    // A leitura pelo navegador entrega a pasta já sem acento: não é divergência.
    if (!tipo || (tipo === 'acento' && pasta === normalizeText(pasta))) continue;
    registrarNome({
      tipo,
      fonteBase: 'planilha',
      nomeBase: cliente.fullName,
      fonte: 'drive',
      nome,
      clienteId: cliente.id,
    });
  }

  const eventosPorCliente = new Map<
    string,
    Array<{ evento: EventoConciliado; exato: boolean }>
  >();
  const alertar = (
    evento: EventoConciliado,
    codigo: CodigoAlertaAgenda,
    mensagem: string,
    severidade: AlertaAgenda['severidade'] = 'warning'
  ) => evento.alertas.push({ codigo, severidade, mensagem });
  const alertarForaDaCobranca = (evento: EventoConciliado, cliente: ClientCase) =>
    alertar(
      evento,
      'FORA_DA_COBRANCA',
      `${rotulo(evento)}: ${cliente.fullName} está fora da cobrança (${cliente.foraDaCobranca}). Retire a cobrança futura da agenda.`
    );
  const rotulo = (e: EventoConciliado) =>
    `Evento "${e.titulo || 'sem título'}" (${dataBR(e.dataISO)})${
      e.linhaDoGrupo === undefined
        ? ''
        : `, linha ${e.linhaDoGrupo}${e.nomeNoEvento ? '' : ` ("${e.descricao.slice(0, 80)}")`}`
    }`;

  for (const evento of eventos) {
    if (evento.classe === 'outro') {
      evento.situacao = 'outro_compromisso';
      continue;
    }
    const cobranca = evento.classe === 'cobranca';
    const achado = identificar(evento, daPlanilha);

    // Sem indício de cobrança, só o nome exato da cliente liga o evento a ela.
    if (!cobranca && achado?.nivel !== 'exato') {
      const fraco = RE_COBRANCA_FRACA.test(normalizeText(evento.titulo));
      if (fraco) {
        evento.situacao = 'indefinido';
        alertar(
          evento,
          'INDEFINIDO',
          `${rotulo(evento)} pode ser cobrança, mas não identifica cliente da planilha.`,
          'info'
        );
      } else {
        evento.situacao = 'outro_compromisso';
      }
      continue;
    }

    if (achado) {
      let candidatos = achado.achados.map((a) => a.item);
      if (candidatos.length > 1) {
        const comData = candidatos.filter((c) =>
          c.installments.some((p) => naData(evento, p))
        );
        if (comData.length > 0) candidatos = comData;
        if (candidatos.length > 1) {
          const comDetalhe = candidatos.filter((c) =>
            c.installments.some(
              (p) =>
                naData(evento, p) &&
                (valorBate(evento, p) === true ||
                  p.installmentNumber === evento.parcelaNumero)
            )
          );
          if (comDetalhe.length === 1) candidatos = comDetalhe;
        }
      }
      if (candidatos.length > 1) {
        evento.situacao = 'ambiguo';
        const nomes = [...new Set(candidatos.map((c) => c.fullName))];
        alertar(
          evento,
          'AMBIGUO',
          `${rotulo(evento)} serve para ${candidatos.length} cadastros da planilha (${nomes
            .slice(0, 3)
            .join('; ')}${nomes.length > 3 ? '; …' : ''}). Complete o nome no evento.`
        );
        continue;
      }
      const cliente = candidatos[0];
      evento.clienteId = cliente.id;
      evento.clienteNome = cliente.fullName;
      const nomeEvento = evento.nomeNoEvento ?? evento.titulo;
      const tipo = classificarDivergenciaNome(cliente.fullName, nomeEvento);
      if (tipo && (achado.nivel === 'divergente' || tipo === 'acento')) {
        registrarNome({
          tipo,
          fonteBase: 'planilha',
          nomeBase: cliente.fullName,
          fonte: 'calendar',
          nome: nomeEvento,
          clienteId: cliente.id,
        });
        alertar(
          evento,
          'NOME_DIVERGENTE',
          `Nome no Calendar ("${nomeEvento}") diverge da planilha ("${cliente.fullName}"): ${DESCRICAO_TIPO[tipo]}. Evento de ${dataBR(evento.dataISO)}.`,
          tipo === 'acento' ? 'info' : 'warning'
        );
      }
      if (!evento.dataISO) {
        evento.situacao = 'sem_data';
        alertar(evento, 'SEM_DATA', `${rotulo(evento)} está sem data legível.`);
        continue;
      }
      const lista = eventosPorCliente.get(cliente.id) ?? [];
      lista.push({ evento, exato: achado.nivel === 'exato' });
      eventosPorCliente.set(cliente.id, lista);
      continue;
    }

    if (!evento.nomeNoEvento) {
      evento.situacao = 'sem_nome';
      alertar(
        evento,
        'SEM_NOME',
        `${rotulo(evento)} é cobrança sem nome de cliente.`
      );
      continue;
    }

    const noDrive = identificar(evento, doDrive)?.achados[0]?.item;
    if (noDrive) {
      evento.situacao = 'so_no_drive';
      evento.pastaDrive = String(noDrive.nomePasta ?? '').trim();
      evento.etapaDrive = String(noDrive.etapa ?? '').trim();
      const nomePasta = nomeClienteNaPasta(evento.pastaDrive, evento.nomeNoEvento);
      const tipo = classificarDivergenciaNome(nomePasta, evento.nomeNoEvento);
      if (tipo) {
        registrarNome({
          tipo,
          fonteBase: 'drive',
          nomeBase: nomePasta,
          fonte: 'calendar',
          nome: evento.nomeNoEvento,
        });
      }
      const contratoNovo = ehPrimeiraEtapa(evento.etapaDrive);
      alertar(
        evento,
        'SO_NO_DRIVE',
        `${rotulo(evento)}: "${evento.nomeNoEvento}" tem pasta no Drive (${evento.etapaDrive || 'etapa não informada'}), mas não consta na planilha.${
          contratoNovo ? ' Contrato ainda na primeira etapa; falta o cadastro.' : ''
        }`,
        contratoNovo ? 'info' : 'warning'
      );
    } else {
      evento.situacao = 'nao_consta';
      alertar(
        evento,
        'NAO_CONSTA',
        `${rotulo(evento)}: "${evento.nomeNoEvento}" não consta na planilha${
          driveLido ? ' nem no Drive' : ' (o Drive não foi lido)'
        }.`
      );
    }
  }

  // Um evento para uma parcela, da regra mais forte para a mais fraca.
  const vinculosSeguros: Record<string, string> = {};
  const parcelasPendentes: ParcelaPendenteAgenda[] = [];

  for (const cliente of clientes) {
    const doCliente = eventosPorCliente.get(cliente.id) ?? [];
    // Dois cadastros com o mesmo ID não podem disputar os mesmos eventos.
    eventosPorCliente.delete(cliente.id);
    const livres = new Set(doCliente);
    const parcelas = cliente.isCanceled
      ? []
      : [...cliente.installments].sort(
          (a, b) =>
            Number(Boolean(a.paidDate)) - Number(Boolean(b.paidDate)) ||
            // Na mesma data, o evento é antes da parcela que vence nela.
            Number(foiRealinhada(a)) - Number(foiRealinhada(b)) ||
            compararTexto(a.dueDate, b.dueDate) ||
            a.installmentNumber - b.installmentNumber ||
            compararTexto(a.id, b.id)
        );
    const eventoDaParcela = new Map<Installment, EventoConciliado>();

    const casar = (
      regra: (e: EventoConciliado, p: Installment) => boolean,
      aceitaIndefinido = false
    ) => {
      for (const parcela of parcelas) {
        if (eventoDaParcela.has(parcela)) continue;
        let melhor: (typeof doCliente)[number] | undefined;
        for (const candidato of livres) {
          const { evento } = candidato;
          if (evento.classe === 'indefinido' && !(aceitaIndefinido && !parcela.paidDate)) {
            continue;
          }
          if (!regra(evento, parcela)) continue;
          if (
            !melhor ||
            distancia(evento, parcela) < distancia(melhor.evento, parcela)
          ) {
            melhor = candidato;
          }
        }
        if (!melhor) continue;
        livres.delete(melhor);
        eventoDaParcela.set(parcela, melhor.evento);
        melhor.evento.parcelaId = parcela.id;
        if (
          !diagnostico &&
          melhor.exato &&
          // Gravar no evento do dia apagaria a cobrança das outras clientes.
          melhor.evento.linhaDoGrupo === undefined &&
          melhor.evento.id &&
          melhor.evento.dataISO === dataDeCobranca(parcela)
        ) {
          vinculosSeguros[chaveParcela(cliente.id, parcela.id)] = melhor.evento.id;
        }
      }
    };

    const mesmaData = (e: EventoConciliado, p: Installment) =>
      e.dataISO === dataDeCobranca(p);
    const mesmoNumero = (e: EventoConciliado, p: Installment) =>
      e.parcelaNumero === p.installmentNumber;
    casar((e, p) => Boolean(p.calendarEventId) && e.id === p.calendarEventId);
    casar((e, p) => mesmaData(e, p) && mesmoNumero(e, p));
    casar((e, p) => mesmaData(e, p) && valorBate(e, p) === true);
    casar(mesmaData, true);
    casar(naData);
    casar(
      (e, p) =>
        mesmoNumero(e, p) &&
        distancia(e, p) <= MAX_DIAS_MESMA_PARCELA
    );
    casar(
      (e, p) =>
        e.parcelaNumero === undefined &&
        distancia(e, p) <= MAX_DIAS_PROXIMIDADE
    );

    for (const [parcela, evento] of eventoDaParcela) {
      const ref = `${cliente.fullName}, parcela ${parcela.installmentNumber}/${parcela.totalInstallments}`;
      const cobrancaFutura = !evento.marcadoPago && evento.dataISO! >= hoje;
      if (cobrancaFutura && !parcela.paidDate && cliente.foraDaCobranca) {
        alertarForaDaCobranca(evento, cliente);
      }
      if (cobrancaFutura && !parcela.paidDate && parcela.excecao?.tipo === 'aguardando_baixa') {
        alertar(
          evento,
          'AGUARDANDO_BAIXA',
          `${ref}: paga em ${dataBR(parcela.excecao.pagaEm)} no controle, mas o evento de cobrança de ${dataBR(evento.dataISO)} continua aberto. Não cobrar.`
        );
      }
      if (evento.dataISO !== dataDeCobranca(parcela)) {
        alertar(
          evento,
          'DATA_DIVERGENTE',
          `${ref}: ${
            foiRealinhada(parcela)
              ? `realinhada para ${dataBR(dataDeCobranca(parcela))}`
              : `vence em ${dataBR(parcela.dueDate)} na planilha`
          }, mas o evento está em ${dataBR(evento.dataISO)}.`
        );
      }
      if (valorBate(evento, parcela) === false) {
        alertar(
          evento,
          'VALOR_DIVERGENTE',
          `${ref}: planilha ${brl.format(parcela.amount)}, Calendar ${brl.format(evento.valor!)}.`
        );
      }
      if (
        evento.parcelaNumero !== undefined &&
        evento.parcelaNumero !== parcela.installmentNumber
      ) {
        alertar(
          evento,
          'PARCELA_DIVERGENTE',
          `${ref}: o evento de ${dataBR(evento.dataISO)} indica parcela ${evento.parcelaNumero}${evento.parcelaTotal ? `/${evento.parcelaTotal}` : ''}.`
        );
      }
      if (
        evento.marcadoPago &&
        !parcela.paidDate &&
        parcela.excecao?.tipo !== 'aguardando_baixa'
      ) {
        alertar(
          evento,
          'PAGO_SO_NA_AGENDA',
          `${ref}: marcada como PAGA no Calendar e em aberto na planilha. A planilha prevalece; confira o pagamento.`
        );
      }
      if (!evento.marcadoPago && parcela.paidDate && evento.dataISO! >= hoje) {
        alertar(
          evento,
          'PARCELA_JA_PAGA',
          `${ref}: quitada na planilha, mas o evento de cobrança de ${dataBR(evento.dataISO)} continua aberto. Não cobrar.`
        );
      }
      evento.situacao = evento.alertas.some((a) => a.severidade === 'warning')
        ? 'conciliado_com_divergencia'
        : 'conciliado';
    }

    for (const { evento } of livres) {
      if (evento.classe === 'indefinido') {
        evento.situacao = 'indefinido';
        alertar(
          evento,
          'INDEFINIDO',
          `${rotulo(evento)} cita ${cliente.fullName}, sem indicar cobrança e sem parcela pendente nessa data.`,
          'info'
        );
        continue;
      }
      evento.situacao = 'sem_parcela';
      if (cliente.isCanceled) {
        alertar(
          evento,
          'CLIENTE_CANCELADA',
          `${rotulo(evento)}: ${cliente.fullName} está cancelada na planilha.`,
          evento.dataISO! >= hoje ? 'warning' : 'info'
        );
        continue;
      }
      if (cliente.foraDaCobranca && !evento.marcadoPago && evento.dataISO! >= hoje) {
        alertarForaDaCobranca(evento, cliente);
        continue;
      }
      const antiga = parcelas.find(
        (p) => foiRealinhada(p) && p.dueDate === evento.dataISO
      );
      if (antiga) {
        alertar(
          evento,
          'DATA_ANTIGA',
          `${rotulo(evento)}: ${cliente.fullName}, parcela ${antiga.installmentNumber}/${antiga.totalInstallments}, foi realinhada para ${dataBR(dataDeCobranca(antiga))}. Este evento ficou na data antiga.`,
          evento.dataISO! >= hoje ? 'warning' : 'info'
        );
        continue;
      }
      const repetido = parcelas.some(
        (p) => p.dueDate === evento.dataISO && eventoDaParcela.has(p)
      );
      alertar(
        evento,
        'SEM_PARCELA',
        `${rotulo(evento)}: ${cliente.fullName} ${
          repetido
            ? 'já tem outro evento para a parcela dessa data (duplicado)'
            : 'não tem parcela correspondente na planilha'
        }${
          !repetido && (cliente.undatedBalance ?? 0) > 0
            ? `. Há ${brl.format(cliente.undatedBalance!)} sem data confirmada na planilha`
            : ''
        }.`
      );
    }

    for (const parcela of parcelas) {
      if (parcela.paidDate) continue;
      if (parcela.excecao && parcela.excecao.tipo !== 'realinhada') continue;
      const cobrarEm = dataDeCobranca(parcela);
      const evento = eventoDaParcela.get(parcela);
      const foraDoPeriodo =
        (leitura.de && cobrarEm < leitura.de) ||
        (leitura.ate && cobrarEm > leitura.ate);
      parcelasPendentes.push({
        clienteId: cliente.id,
        clienteNome: cliente.fullName,
        parcelaId: parcela.id,
        numero: parcela.installmentNumber,
        total: parcela.totalInstallments,
        vencimento: cobrarEm,
        eventoChave: evento?.chave,
        situacao:
          // Evento recém-criado pelo próprio Flow ainda não voltou na leitura.
          !diagnostico && (evento || parcela.calendarEventId)
            ? 'com_evento'
            : !verificavel
              ? 'nao_verificada'
              : foraDoPeriodo
                ? 'fora_do_periodo'
                : 'sem_evento',
      });
    }
  }

  const contarEventos = (f: (e: EventoConciliado) => boolean) =>
    eventos.filter(f).length;
  const contarParcelas = (s: SituacaoParcelaAgenda) =>
    parcelasPendentes.filter((p) => p.situacao === s).length;

  return {
    leitura,
    verificavel,
    diagnostico,
    driveLido,
    totais: {
      eventosLidos: entrada.eventos.length,
      eventosAgrupados: agrupadas.filter((e) => e.linhaDoGrupo === 1).length,
      cobrancasAgrupadas: agrupadas.length,
      cobrancas: contarEventos((e) => e.classe === 'cobranca'),
      conciliados: contarEventos((e) => e.situacao === 'conciliado'),
      conciliadosComDivergencia: contarEventos(
        (e) => e.situacao === 'conciliado_com_divergencia'
      ),
      semCorrespondencia: contarEventos((e) => situacaoPrecisaAtencao(e.situacao)),
      indefinidos: contarEventos((e) => e.situacao === 'indefinido'),
      outrosCompromissos: contarEventos(
        (e) => e.situacao === 'outro_compromisso'
      ),
      alertas: eventos.reduce((n, e) => n + e.alertas.length, 0),
      parcelasPendentes: parcelasPendentes.length,
      parcelasComEvento: contarParcelas('com_evento'),
      parcelasSemEvento: contarParcelas('sem_evento'),
      parcelasForaDoPeriodo: contarParcelas('fora_do_periodo'),
      parcelasNaoVerificadas: contarParcelas('nao_verificada'),
    },
    eventos,
    parcelasPendentes,
    nomesDivergentes: [...nomes.values()].sort(
      (a, b) =>
        Number(a.severidade === 'info') - Number(b.severidade === 'info') ||
        compararTexto(a.nomeBase, b.nomeBase) ||
        compararTexto(a.fonte, b.fonte) ||
        compararTexto(a.nome, b.nome)
    ),
    vinculosSeguros,
  };
}

const foiRealinhada = (p: Installment) =>
  !p.paidDate && p.excecao?.tipo === 'realinhada';

/** O evento está na data acordada ou no vencimento do contrato. */
const naData = (e: EventoAgenda, p: Installment) =>
  e.dataISO === dataDeCobranca(p) || e.dataISO === p.dueDate;

const distancia = (e: EventoAgenda, p: Installment) =>
  Math.min(
    distanciaDias(e.dataISO!, dataDeCobranca(p)),
    distanciaDias(e.dataISO!, p.dueDate)
  );

/** true = bate; false = diverge; undefined = o evento não informa valor. */
function valorBate(evento: EventoAgenda, parcela: Installment): boolean | undefined {
  if (evento.valores.length === 0) return undefined;
  const esperados = [parcela.amount, parcela.remainingAmount]
    .filter((v): v is number => typeof v === 'number' && v > 0)
    .map(toCents);
  return evento.valores.some((v) => esperados.includes(toCents(v)));
}

// ---------------------------------------------------------------------------
// Apresentação (mesmos textos na auditoria da tela e no contexto da Dona)
// ---------------------------------------------------------------------------

/** Aviso obrigatório quando a agenda não foi lida por inteiro. */
export function avisoLeituraAgenda(
  auditoria: AuditoriaAgenda | undefined
): string | undefined {
  if (!auditoria || auditoria.verificavel) return undefined;
  const { status, motivo } = auditoria.leitura;
  const base = {
    parcial: 'O Google Calendar foi lido só em parte.',
    falhou: 'A leitura do Google Calendar falhou.',
    nao_configurada: 'O Google Calendar não está ligado nesta leitura.',
    nao_confirmada: 'A leitura do Google Calendar não foi confirmada.',
    lida: '',
  }[status];
  const n = auditoria.totais.parcelasNaoVerificadas;
  return `${base}${motivo ? ` ${motivo}` : ''}${
    n > 0 ? ` ${n} parcela(s) pendente(s) sem conferência na agenda.` : ''
  }`;
}

/** Alertas em ordem de importância: graves antes, futuros antes de passados. */
export function listarAlertasAgenda(
  auditoria: AuditoriaAgenda | undefined,
  hojeISO: string
): Array<AlertaAgenda & { evento: EventoConciliado }> {
  if (!auditoria) return [];
  const peso = (a: AlertaAgenda, e: EventoConciliado) =>
    (a.severidade === 'warning' ? 0 : 2) +
    (!e.dataISO || e.dataISO >= hojeISO ? 0 : 1);
  return auditoria.eventos
    .flatMap((evento) => evento.alertas.map((a) => ({ ...a, evento })))
    .sort(
      (a, b) =>
        peso(a, a.evento) - peso(b, b.evento) ||
        compararTexto(a.evento.dataISO ?? '', b.evento.dataISO ?? '') ||
        compararTexto(a.evento.chave, b.evento.chave) ||
        compararTexto(a.codigo, b.codigo)
    );
}

const ALERTAS_DE_CASAMENTO = new Set<CodigoAlertaAgenda>([
  'DATA_DIVERGENTE',
  'VALOR_DIVERGENTE',
  'PARCELA_DIVERGENTE',
  'PAGO_SO_NA_AGENDA',
  'PARCELA_JA_PAGA',
  'AGUARDANDO_BAIXA',
]);

export interface GruposAuditoriaAgenda {
  /** 1. A agenda não foi conferida: nada abaixo dela pode ser concluído. */
  naoConferida?: string;
  /** 2. Parcela pendente na planilha, agenda lida, nenhum evento. */
  parcelasSemEvento: ParcelaPendenteAgenda[];
  /** 3. Evento de cobrança que não corresponde a parcela nenhuma. */
  eventosSemCasamento: Array<AlertaAgenda & { evento: EventoConciliado }>;
  /** 4. Mesma pessoa provável, nome escrito de outro jeito. */
  nomesDivergentes: NomeDivergente[];
  /** 5. Evento casado, mas com data, valor, parcela ou pagamento diferente. */
  dadosDivergentes: Array<AlertaAgenda & { evento: EventoConciliado }>;
}

/** Separa os achados em grupos que não se confundem. Usado na tela e na Dona. */
export function agruparAuditoriaAgenda(
  auditoria: AuditoriaAgenda | undefined,
  hojeISO: string
): GruposAuditoriaAgenda {
  const alertas = listarAlertasAgenda(auditoria, hojeISO).filter(
    (a) => a.codigo !== 'NOME_DIVERGENTE'
  );
  return {
    naoConferida: avisoLeituraAgenda(auditoria),
    parcelasSemEvento: (auditoria?.parcelasPendentes ?? [])
      .filter((p) => p.situacao === 'sem_evento')
      .sort(
        (a, b) =>
          compararTexto(a.vencimento, b.vencimento) ||
          compararTexto(a.clienteNome, b.clienteNome)
      ),
    eventosSemCasamento: alertas.filter((a) => !ALERTAS_DE_CASAMENTO.has(a.codigo)),
    // Cache do navegador gravado pela versão anterior não traz este campo.
    nomesDivergentes: auditoria?.nomesDivergentes ?? [],
    dadosDivergentes: alertas.filter((a) => ALERTAS_DE_CASAMENTO.has(a.codigo)),
  };
}
