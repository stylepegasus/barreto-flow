/**
 * Camada de exceções da cobrança: planilha "Honorários - Controle Paulo e Bambu".
 *
 * Ordem de leitura: 1º planilha oficial, 2º controle, 3º Drive, 4º Calendar.
 * O controle muda só a cobrança (quando cobrar, se cobrar e quem confere).
 * Valor, vencimento contratual e baixa continuam sendo os da planilha oficial.
 * Linha que não identifica com segurança uma cliente não altera nada: vira alerta.
 */
import type {
  AppsScriptPaymentRow,
  ClientCase,
  ExcecaoCobranca,
  Installment,
} from '../types/honorarios.ts';
import {
  classificarDivergenciaNome,
  tokensNome,
} from './agendaCobrancas.ts';
import {
  normalizeText,
  parseBRLAmountStrict,
  parseFlexibleDateStrict,
  toCents,
} from './sheetArchitecture.ts';

export const ABAS_CONTROLE = [
  'Lista objetiva',
  'Atrasos',
  'Realinhados e pagos',
  'Protesto',
  'Contratos novos',
] as const;
export type AbaControle = (typeof ABAS_CONTROLE)[number];

export interface ControleLeitura {
  status: 'lida' | 'parcial' | 'falhou' | 'nao_configurada';
  motivo?: string;
}

/** O que o servidor leu, ainda sem interpretação. */
export interface ControleBruto {
  leitura: ControleLeitura;
  abas: Partial<Record<AbaControle, unknown[][]>>;
}

export type CodigoAlertaControle =
  | 'NOME_NAO_CONSTA'
  | 'NOME_DIVERGENTE'
  | 'NOME_AMBIGUO'
  | 'SEM_DATA_ACORDADA'
  | 'DATA_INCOMPLETA'
  | 'VALOR_DIVERGENTE'
  | 'PAGA_SEM_DATA'
  | 'PAGA_SEM_PARCELA'
  | 'SITUACAO_DESCONHECIDA'
  | 'CANCELAR_NA_OFICIAL'
  | 'ATRASO_NAO_CONFERE'
  | 'ATRASO_FORA_DO_CONTROLE'
  | 'LISTAS_DIFERENTES'
  | 'CONTRATO_SEM_CADASTRO';

export interface AlertaControle {
  codigo: CodigoAlertaControle;
  severidade: 'warning' | 'info';
  mensagem: string;
}

export interface ItemControle {
  clienteId: string;
  cliente: string;
  parcela?: string;
  vencimento?: string;
  dataAcordada?: string;
  texto: string;
}

/** Quem confere: contrato é da etapa de contratos; ação, da etapa de minutas. */
export type MotivoConferencia = 'contrato' | 'acao';
export interface ItemConferencia {
  clienteId: string;
  cliente: string;
  motivos: MotivoConferencia[];
}

export interface AuditoriaControle {
  leitura: ControleLeitura;
  realinhadas: ItemControle[];
  aguardandoBaixa: ItemControle[];
  foraDaCobranca: ItemControle[];
  conferencia: ItemConferencia[];
  /** Pagamentos do controle que a planilha oficial já registra. */
  baixasConfirmadas: number;
  alertas: AlertaControle[];
}

const RESPONSAVEL: Record<MotivoConferencia, string> = {
  contrato: 'Luis: conferir o contrato',
  acao: 'Carlos: conferir se há ação no painel',
};
export const descreverConferencia = (i: ItemConferencia) =>
  `${i.cliente}. ${i.motivos.map((m) => RESPONSAVEL[m]).join('; ')}.`;

const dataBR = (iso: string) => iso.split('-').reverse().join('/');
const texto = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

function somarDias(iso: string, dias: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + dias * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

// ---------------------------------------------------------------------------
// Leitura das abas
// ---------------------------------------------------------------------------

const COLUNAS_OBRIGATORIAS: Partial<Record<AbaControle, string[]>> = {
  Atrasos: ['cliente', 'acao no painel', 'observacao'],
  'Realinhados e pagos': ['cliente', 'situacao', 'observacao'],
  Protesto: ['cliente', 'situacao'],
  'Contratos novos': ['cliente'],
};

type Linha = Record<string, string>;

/** Linhas da aba por nome de coluna. null: cabeçalho fora do padrão. */
function lerAba(aba: AbaControle, valores: unknown[][]): Linha[] | null {
  const obrigatorias = COLUNAS_OBRIGATORIAS[aba] ?? [];
  const topo = valores.findIndex((l, i) => {
    if (i > 14) return false;
    const nomes = (l ?? []).map((c) => normalizeText(texto(c)));
    return obrigatorias.every((o) => nomes.includes(o));
  });
  if (topo < 0) return null;
  const nomes = valores[topo].map((c) => normalizeText(texto(c)));
  return valores
    .slice(topo + 1)
    .map((l) =>
      Object.fromEntries(nomes.map((n, i) => [n, texto(l?.[i])]).filter(([n]) => n))
    )
    .filter((l) => l.cliente && !/^total\b/i.test(l.cliente));
}

/** "Lista objetiva" não tem cabeçalho: cliente na coluna B, valor na C. */
const nomesDaListaObjetiva = (valores: unknown[][]) =>
  valores
    .filter((l) => texto(l?.[1]) && /\d/.test(texto(l?.[2])))
    .map((l) => texto(l[1]));

function valorDe(bruto: string | undefined): number | undefined {
  if (!bruto) return undefined;
  const lido = parseBRLAmountStrict(bruto);
  return lido.ok && lido.value > 0 ? lido.value : undefined;
}

// ---------------------------------------------------------------------------
// Datas escritas na observação
// ---------------------------------------------------------------------------

const MESES = [
  'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];

export type DataAcordada =
  | { tipo: 'exata'; iso: string }
  /** Falta o dia: vale o dia do contrato, e a tela avisa. */
  | { tipo: 'mes'; ano: number; mes: number; dia?: number }
  /** Só o dia: vale o próximo depois do vencimento do contrato. */
  | { tipo: 'dia'; dia: number };

function dataNoMes(ano: number, mes: number, dia: number): string {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  return `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`;
}

const datasCompletas = (t: string): string[] => [
  ...new Set(
    [...t.matchAll(/(?<![\d/])\d{1,2}\/\d{1,2}\/\d{4}(?![\d/])/g)].flatMap((m) => {
      const lida = parseFlexibleDateStrict(m[0]);
      return lida.ok && lida.iso ? [lida.iso] : [];
    })
  ),
];

/**
 * Lê a data acordada. Trechos sobre quando a cliente avisou ou respondeu e
 * sobre audiência são ignorados. Duas datas possíveis: não escolhe nenhuma.
 */
export function lerDataAcordada(observacao: string): DataAcordada | undefined {
  const trechos = normalizeText(observacao.replace(/\([^)]*\)/g, ' '))
    .split(/;|\.(?!\d)|\n/)
    .filter(
      (t) =>
        !/\b(respond\w*|inform\w*|avis\w*|confirm\w*|atualiz\w*|audiencia|liminar|ajuizad\w*|pix)\b/.test(t)
    );
  const proximas = trechos.filter((t) => /\bproxim[ao]\b/.test(t));
  for (const grupo of [proximas, trechos]) {
    const datas = datasCompletas(grupo.join(' ; '));
    if (datas.length === 1) return { tipo: 'exata', iso: datas[0] };
    if (datas.length > 1) return undefined;
  }
  const t = trechos.join(' ; ');
  const dia = Number(t.match(/\bdia\s+(\d{1,2})\b(?!\/)/)?.[1]);
  const diaValido = dia >= 1 && dia <= 31 ? dia : undefined;
  const meses = [
    ...t.matchAll(new RegExp(`\\b(${MESES.join('|')})\\s*(?:/|de\\s+)?\\s*(\\d{4})\\b`, 'g')),
  ].map((m) => ({ mes: MESES.indexOf(m[1]) + 1, ano: Number(m[2]) }));
  if (meses.length === 1) return { tipo: 'mes', ...meses[0], dia: diaValido };
  if (meses.length > 1) return undefined;
  return diaValido ? { tipo: 'dia', dia: diaValido } : undefined;
}

/** Nova data desta parcela, ou undefined se o acordo não a adia. */
function novaDataDaParcela(acordo: DataAcordada, vencimento: string): string | undefined {
  let nova: string;
  if (acordo.tipo === 'exata') {
    nova = acordo.iso;
  } else if (acordo.tipo === 'mes') {
    nova = dataNoMes(acordo.ano, acordo.mes, acordo.dia ?? Number(vencimento.slice(8)));
  } else {
    const [ano, mes, dia] = vencimento.split('-').map(Number);
    if (dia === acordo.dia) return undefined;
    nova = dataNoMes(ano, mes, acordo.dia);
    if (nova <= vencimento) {
      nova = mes === 12 ? dataNoMes(ano + 1, 1, acordo.dia) : dataNoMes(ano, mes + 1, acordo.dia);
    }
  }
  return nova > vencimento ? nova : undefined;
}

// ---------------------------------------------------------------------------
// Aplicação
// ---------------------------------------------------------------------------

type Situacao = 'realinhada' | 'paga' | 'fora' | 'desconhecida';

function classificarSituacao(bruto: string): Situacao {
  const s = normalizeText(bruto);
  if (/^nao pag|^pagar/.test(s)) return 'desconhecida';
  if (/\b(arquivad[ao]|nao responde|sem resposta|desistiu|desistencia|protestad[ao]|protesto)\b/.test(s)) {
    return 'fora';
  }
  if (/^realinhad[ao]\b/.test(s)) return 'realinhada';
  if (/^(paga|pago|quitad[ao])\b/.test(s)) return 'paga';
  return 'desconhecida';
}

/** O Pix pode ter sido lançado na oficial com poucos dias de diferença. */
const DIAS_MESMO_PAGAMENTO = 5;
/** Antecipação aceita: acima disso, a parcela em aberto é de outro mês. */
const DIAS_ANTECIPACAO = 25;

const emAberto = (c: ClientCase) =>
  c.installments
    .filter((p) => !p.paidDate && (p.remainingAmount === undefined || p.remainingAmount > 0))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.installmentNumber - b.installmentNumber);

const saldo = (p: Installment) => p.remainingAmount ?? p.amount;

const auditoriaVazia = (leitura: ControleLeitura): AuditoriaControle => ({
  leitura,
  realinhadas: [],
  aguardandoBaixa: [],
  foraDaCobranca: [],
  conferencia: [],
  baixasConfirmadas: 0,
  alertas: [],
});

export function aplicarControleCobrancas<T extends ClientCase>(entrada: {
  clientes: T[];
  pagamentos?: AppsScriptPaymentRow[];
  controle?: ControleBruto;
  hojeISO: string;
}): { clientes: T[]; auditoria: AuditoriaControle } {
  const { clientes, controle, hojeISO } = entrada;
  if (!controle || controle.leitura.status === 'falhou' || controle.leitura.status === 'nao_configurada') {
    return {
      clientes,
      auditoria: auditoriaVazia(
        controle?.leitura ?? {
          status: 'nao_configurada',
          motivo: 'Só a sincronização pelo servidor lê esta planilha.',
        }
      ),
    };
  }

  const auditoria = auditoriaVazia({ ...controle.leitura });
  const ilegiveis: string[] = [];
  const linhas = (aba: AbaControle): Linha[] => {
    const valores = controle.abas[aba];
    if (!valores) return [];
    const lidas = lerAba(aba, valores);
    if (!lidas) ilegiveis.push(aba);
    return lidas ?? [];
  };
  const atrasos = linhas('Atrasos');
  const realinhados = linhas('Realinhados e pagos');
  const protesto = linhas('Protesto');
  const contratos = linhas('Contratos novos');
  if (ilegiveis.length > 0) {
    auditoria.leitura = {
      status: 'parcial',
      motivo: [
        controle.leitura.motivo,
        `Cabeçalho fora do padrão em: ${ilegiveis.join(', ')}.`,
      ]
        .filter(Boolean)
        .join(' '),
    };
  }

  const alertar = (
    codigo: CodigoAlertaControle,
    mensagem: string,
    severidade: AlertaControle['severidade'] = 'warning'
  ) => {
    if (!auditoria.alertas.some((a) => a.mensagem === mensagem)) {
      auditoria.alertas.push({ codigo, severidade, mensagem });
    }
  };

  const indice = clientes.map((c) => ({ c, chave: tokensNome(c.fullName).join(' ') }));
  const localizar = (
    aba: AbaControle,
    nome: string,
    valor?: number,
    avisar = true
  ): T | undefined => {
    const chave = tokensNome(nome).join(' ');
    let achados = chave ? indice.filter((i) => i.chave === chave).map((i) => i.c) : [];
    if (achados.length > 1) {
      // Mesmo nome em dois contratos: decide pelo valor da parcela e, se não
      // bastar, pela grafia idêntica, com o complemento entre parênteses.
      const porValor =
        valor === undefined
          ? []
          : achados.filter((c) => emAberto(c).some((p) => toCents(p.amount) === toCents(valor)));
      if (porValor.length > 0) achados = porValor;
      if (achados.length > 1) {
        const literal = (s: string) => normalizeText(s).replace(/\s+/g, ' ').trim();
        const iguais = achados.filter((c) => literal(c.fullName) === literal(nome));
        if (iguais.length > 0) achados = iguais;
      }
    }
    if (achados.length === 1) return achados[0];
    if (!avisar) return undefined;
    if (achados.length > 1) {
      alertar(
        'NOME_AMBIGUO',
        `${aba}: "${nome}" serve para ${achados.length} cadastros da planilha oficial. Nada foi aplicado; identifique o contrato.`
      );
      return undefined;
    }
    const parecidos = clientes.filter(
      (c) => (classificarDivergenciaNome(c.fullName, nome) ?? 'diferente') !== 'diferente'
    );
    if (parecidos.length > 0) {
      alertar(
        'NOME_DIVERGENTE',
        `${aba}: "${nome}" não é igual ao nome da planilha oficial ("${parecidos
          .slice(0, 2)
          .map((c) => c.fullName)
          .join('" ou "')}"). Nada foi aplicado; corrija o nome.`
      );
    } else {
      alertar('NOME_NAO_CONSTA', `${aba}: "${nome}" não consta na planilha oficial. Nada foi aplicado.`);
    }
    return undefined;
  };

  const fora = new Map<T, string>();
  const excecoes = new Map<Installment, ExcecaoCobranca>();
  const ref = (p: Installment) => `${p.installmentNumber}/${p.totalInstallments}`;

  // 1. Fora da cobrança vence qualquer outra anotação da mesma cliente.
  const linhasDeSituacao = [
    ...protesto.map((l) => ({ l, aba: 'Protesto' as const })),
    ...realinhados.map((l) => ({ l, aba: 'Realinhados e pagos' as const })),
  ].map((x) => ({ ...x, situacao: classificarSituacao(x.l.situacao ?? '') }));

  for (const { l, aba, situacao } of linhasDeSituacao) {
    if (situacao !== 'fora') continue;
    const c = localizar(aba, l.cliente, valorDe(l.valor ?? l['valor em aberto']));
    if (!c || c.isCanceled || fora.has(c)) continue;
    fora.set(c, l.situacao);
    auditoria.foraDaCobranca.push({
      clienteId: c.id,
      cliente: c.fullName,
      texto: `${c.fullName}: ${l.situacao}${l.observacao ? ` (${l.observacao})` : ''}.`,
    });
    if (/desist/.test(normalizeText(l.situacao))) {
      alertar(
        'CANCELAR_NA_OFICIAL',
        `${c.fullName} desistiu, mas segue ativa na planilha oficial. Lance o cancelamento lá.`
      );
    }
  }

  // 2. Paga no controle e em aberto na oficial: falta a baixa.
  const pagamentos = entrada.pagamentos ?? [];
  for (const { l, aba, situacao } of linhasDeSituacao) {
    if (situacao === 'desconhecida') {
      alertar(
        'SITUACAO_DESCONHECIDA',
        `${aba}: situação "${l.situacao || 'vazia'}" de ${l.cliente} não foi reconhecida. Nada foi aplicado.`
      );
      continue;
    }
    if (situacao !== 'paga') continue;
    const valor = valorDe(l.valor);
    const c = localizar(aba, l.cliente, valor);
    if (!c) continue;
    const pagaEm = datasCompletas(l.observacao ?? '')[0];
    if (!pagaEm) {
      alertar(
        'PAGA_SEM_DATA',
        `${c.fullName} consta como paga no controle, sem data do pagamento. A cobrança foi mantida; informe a data.`
      );
      continue;
    }
    const perto = (iso?: string) =>
      Boolean(iso) &&
      iso! >= somarDias(pagaEm, -DIAS_MESMO_PAGAMENTO) &&
      iso! <= somarDias(pagaEm, DIAS_MESMO_PAGAMENTO);
    const jaBaixada =
      c.installments.some((p) => perto(p.lastPaymentDate ?? p.paidDate)) ||
      pagamentos.some((p) => p.idCliente === c.id && perto(p.dataPagamento));
    if (jaBaixada) {
      auditoria.baixasConfirmadas += 1;
      continue;
    }
    const candidatas = emAberto(c).filter(
      (p) => !excecoes.has(p) && p.dueDate <= somarDias(pagaEm, DIAS_ANTECIPACAO)
    );
    const parcela =
      candidatas.find((p) => valor !== undefined && toCents(saldo(p)) === toCents(valor)) ??
      candidatas[0];
    if (!parcela) {
      alertar(
        'PAGA_SEM_PARCELA',
        `${c.fullName}: pagamento de ${dataBR(pagaEm)} no controle, sem registro na planilha oficial e sem parcela em aberto correspondente. Lance o recebimento lá.`
      );
      continue;
    }
    excecoes.set(parcela, { tipo: 'aguardando_baixa', pagaEm });
    auditoria.aguardandoBaixa.push({
      clienteId: c.id,
      cliente: c.fullName,
      parcela: ref(parcela),
      vencimento: parcela.dueDate,
      texto: `${c.fullName}, parcela ${ref(parcela)} (vencimento ${dataBR(parcela.dueDate)}): paga em ${dataBR(pagaEm)}. Dê baixa na planilha oficial.`,
    });
    if (valor !== undefined && toCents(valor) !== toCents(saldo(parcela))) {
      alertar(
        'VALOR_DIVERGENTE',
        `${c.fullName}, parcela ${ref(parcela)}: o valor pago no controle não é igual ao saldo da planilha oficial. Confira antes de dar baixa.`
      );
    }
  }

  // 3. Realinhada: muda só a data de cobrança das parcelas anteriores ao acordo.
  for (const { l, aba, situacao } of linhasDeSituacao) {
    if (situacao !== 'realinhada') continue;
    const valor = valorDe(l.valor);
    const c = localizar(aba, l.cliente, valor);
    if (!c || c.isCanceled || fora.has(c)) continue;
    const acordo = lerDataAcordada(l.observacao ?? '');
    if (!acordo) {
      alertar(
        'SEM_DATA_ACORDADA',
        `${c.fullName} consta como realinhada, sem uma data única legível na observação. Vale o vencimento da planilha oficial.`
      );
      continue;
    }
    const aproximada = acordo.tipo === 'dia' || (acordo.tipo === 'mes' && !acordo.dia);
    let mudou = false;
    for (const p of emAberto(c)) {
      if (excecoes.has(p)) continue;
      const dataAcordada = novaDataDaParcela(acordo, p.dueDate);
      if (!dataAcordada) continue;
      mudou = true;
      excecoes.set(p, { tipo: 'realinhada', dataAcordada, ...(aproximada ? { aproximada } : {}) });
      auditoria.realinhadas.push({
        clienteId: c.id,
        cliente: c.fullName,
        parcela: ref(p),
        vencimento: p.dueDate,
        dataAcordada,
        texto: `${c.fullName}, parcela ${ref(p)}: de ${dataBR(p.dueDate)} para ${dataBR(dataAcordada)}${aproximada ? ' (data incompleta no controle)' : ''}.`,
      });
      if (valor !== undefined && toCents(valor) !== toCents(p.amount)) {
        alertar(
          'VALOR_DIVERGENTE',
          `${c.fullName}: o valor da parcela no controle não é igual ao da planilha oficial. Vale o da oficial.`
        );
      }
    }
    if (mudou && aproximada) {
      alertar(
        'DATA_INCOMPLETA',
        acordo.tipo === 'dia'
          ? `${c.fullName}: o controle informa só o dia ${acordo.dia}. Foi usado o próximo dia ${acordo.dia} depois de cada vencimento; confirme o mês.`
          : `${c.fullName}: o controle informa só o mês. Foi mantido o dia do contrato; confirme a data.`
      );
    }
  }

  // 4. Atrasos: o que falta conferir vai para a equipe, sem parar a cobrança.
  const conferencias = new Map<T, Set<MotivoConferencia>>();
  for (const l of atrasos) {
    const c = localizar('Atrasos', l.cliente, valorDe(l.valor));
    if (!c || c.isCanceled) continue;
    const nota = normalizeText(`${l['acao no painel']} ; ${l.observacao ?? ''}`);
    if (!fora.has(c)) {
      const motivos = conferencias.get(c) ?? new Set<MotivoConferencia>();
      if (/conferir (?:o )?contrato/.test(nota)) motivos.add('contrato');
      if (/sem acao no painel/.test(nota)) motivos.add('acao');
      if (motivos.size > 0) conferencias.set(c, motivos);
    }
    const cobravel = emAberto(c).some(
      (p) => p.dueDate <= hojeISO && !excecoes.has(p) && !fora.has(c)
    );
    if (!cobravel) {
      alertar(
        'ATRASO_NAO_CONFERE',
        `Atrasos: ${c.fullName} não tem parcela vencida a cobrar hoje (paga, realinhada ou fora da cobrança). Atualize a aba.`,
        'info'
      );
    }
  }
  for (const [c, motivos] of conferencias) {
    auditoria.conferencia.push({
      clienteId: c.id,
      cliente: c.fullName,
      motivos: (['contrato', 'acao'] as const).filter((m) => motivos.has(m)),
    });
  }

  // Vencida na oficial e ausente do controle: a cobrança segue, mas alguém decide.
  if (controle.abas.Atrasos && !ilegiveis.includes('Atrasos')) {
    const citadas = new Set(
      [...atrasos, ...realinhados, ...protesto].map((l) => tokensNome(l.cliente).join(' '))
    );
    for (const { c, chave } of indice) {
      if (c.isCanceled || citadas.has(chave)) continue;
      if (emAberto(c).some((p) => p.dueDate < hojeISO)) {
        alertar(
          'ATRASO_FORA_DO_CONTROLE',
          `${c.fullName} tem parcela vencida na planilha oficial e não aparece no controle. A cobrança segue pela oficial.`,
          'info'
        );
      }
    }
  }

  // 5. "Lista objetiva" é o resumo de "Atrasos": só se confere uma com a outra.
  if (controle.abas['Lista objetiva'] && controle.abas.Atrasos && !ilegiveis.includes('Atrasos')) {
    const chaves = (nomes: string[]) =>
      new Map(nomes.map((n) => [tokensNome(n).join(' '), n]));
    const lista = chaves(nomesDaListaObjetiva(controle.abas['Lista objetiva']));
    const base = chaves(atrasos.map((l) => l.cliente));
    for (const [k, n] of lista) {
      if (!base.has(k)) alertar('LISTAS_DIFERENTES', `"${n}" está na Lista objetiva e não está em Atrasos.`, 'info');
    }
    for (const [k, n] of base) {
      if (!lista.has(k)) alertar('LISTAS_DIFERENTES', `"${n}" está em Atrasos e não está na Lista objetiva.`, 'info');
    }
  }

  // 6. Contrato novo nunca vira cadastro sozinho: a oficial é que cadastra.
  for (const l of contratos) {
    const chave = tokensNome(l.cliente).join(' ');
    if (!indice.some((i) => i.chave === chave)) {
      alertar(
        'CONTRATO_SEM_CADASTRO',
        `Contratos novos: ${l.cliente} ainda não está na planilha oficial. Falta o cadastro.`
      );
    }
  }

  auditoria.alertas.sort(
    (a, b) => Number(a.severidade === 'info') - Number(b.severidade === 'info')
  );

  return {
    auditoria,
    clientes: clientes.map((c) => {
      const motivo = fora.get(c);
      const conferir = conferencias.has(c);
      if (motivo === undefined && !conferir && !c.installments.some((p) => excecoes.has(p))) return c;
      return {
        ...c,
        ...(motivo === undefined ? {} : { foraDaCobranca: motivo }),
        ...(conferir ? { emConferencia: true } : {}),
        installments: c.installments.map((p) => {
          if (p.paidDate) return p;
          const excecao: ExcecaoCobranca | undefined =
            motivo === undefined ? excecoes.get(p) : { tipo: 'fora_da_cobranca', motivo };
          return excecao ? { ...p, excecao } : p;
        }),
      };
    }),
  };
}

/** Aviso obrigatório: sem o controle, a fila pode cobrar quem não deve. */
export function avisoControle(a: AuditoriaControle | undefined): string | undefined {
  if (a?.leitura.status === 'lida') return undefined;
  const base = {
    parcial: 'A planilha de controle foi lida só em parte.',
    falhou: 'A leitura da planilha de controle falhou.',
    nao_configurada: 'A planilha de controle não foi lida.',
  }[a?.leitura.status ?? 'nao_configurada'];
  return `${base}${a?.leitura.motivo ? ` ${a.leitura.motivo}` : ''} Antes de cobrar, confira nela realinhamentos, pagamentos e protestos.`;
}

// ---------------------------------------------------------------------------
// Leitura no Google Sheets (só no servidor)
// ---------------------------------------------------------------------------

export async function lerPlanilhaDeControle(op: {
  spreadsheetId: string;
  accessToken: string | null;
  buscar: (url: string, init: RequestInit) => Promise<Response>;
}): Promise<ControleBruto> {
  const falhou = (motivo: string): ControleBruto => ({
    leitura: { status: 'falhou', motivo },
    abas: {},
  });
  if (!op.spreadsheetId) {
    return {
      leitura: {
        status: 'nao_configurada',
        motivo: 'CONTROLE_PAULO_BAMBU_SHEET_ID não está definido no servidor.',
      },
      abas: {},
    };
  }
  if (!op.accessToken) return falhou('A conta de serviço do Google Cloud não respondeu.');
  const init = {
    headers: { Authorization: `Bearer ${op.accessToken}`, Accept: 'application/json' },
  };
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(op.spreadsheetId)}`;
  const pedir = async (url: string) => {
    const r = await op.buscar(url, init);
    if (!r.ok) throw new Error(`HTTP_${r.status}`);
    return r.json();
  };
  try {
    const meta = (await pedir(`${base}?fields=sheets.properties.title`)) as {
      sheets?: Array<{ properties?: { title?: string } }>;
    };
    const titulos = (meta.sheets ?? []).map((s) => String(s.properties?.title ?? ''));
    const presentes = ABAS_CONTROLE.flatMap((aba) => {
      const titulo = titulos.find((t) => normalizeText(t).trim() === normalizeText(aba));
      return titulo === undefined ? [] : [{ aba, titulo }];
    });
    if (presentes.length === 0) return falhou('Nenhuma das abas esperadas foi encontrada.');
    const qs = presentes
      .map((p) => `ranges=${encodeURIComponent(`'${p.titulo.replace(/'/g, "''")}'!A1:Z2000`)}`)
      .join('&');
    const lote = (await pedir(`${base}/values:batchGet?${qs}&valueRenderOption=FORMATTED_VALUE`)) as {
      valueRanges?: Array<{ values?: unknown[][] }>;
    };
    const faixas = lote.valueRanges ?? [];
    if (faixas.length !== presentes.length) return falhou('O Google Sheets devolveu uma resposta incompleta.');
    const ausentes = ABAS_CONTROLE.filter((a) => !presentes.some((p) => p.aba === a));
    return {
      leitura:
        ausentes.length > 0
          ? { status: 'parcial', motivo: `Aba não encontrada: ${ausentes.join(', ')}.` }
          : { status: 'lida' },
      abas: Object.fromEntries(presentes.map((p, i) => [p.aba, faixas[i].values ?? []])),
    };
  } catch (e: unknown) {
    const codigo = e instanceof Error ? e.message.match(/HTTP_(\d{3})/)?.[1] : undefined;
    return falhou(
      codigo === '403' || codigo === '404'
        ? `Sem acesso (HTTP ${codigo}). Compartilhe a planilha, como leitor, com a conta de serviço do Cloud Run.`
        : `O Google Sheets não respondeu${codigo ? ` (HTTP ${codigo})` : ''}.`
    );
  }
}
