/**
 * Processos do escritório, no formato da planilha "Alimentos - Painel".
 * Módulo puro: o servidor lê e mapeia; a tela só filtra e exibe.
 *
 * Nada é descartado em silêncio: linha com número inválido ou repetido entra
 * na lista com o alerta, e aba de processos ilegível vira aviso.
 */
import { dataValida, digitoProcessoConfere, formatarProcesso, type EtapaId, type TipoCaso } from './dominio.ts';

export type SituacaoProcesso = 'andamento' | 'sentenciado' | 'extinto' | 'arquivado' | 'outra';
export type Reprotocolar = 'sim' | 'conferir' | 'nao';

export interface Processo {
  id: string;
  /** Vazio quando a planilha não traz um número completo. */
  numero: string;
  cliente: string;
  /** Aba da planilha: é assim que o escritório separa os tribunais. */
  grupo: string;
  uf: string;
  classe: string;
  orgao: string;
  ajuizadoEm: string | null;
  poloAtivo: string;
  poloPassivo: string;
  valorCausa: number | null;
  passivo: boolean;
  situacao: SituacaoProcesso;
  /** Como está escrito na planilha. */
  situacaoTexto: string;
  ultimaMovimentacao: string;
  observacao: string;
  extincao: string;
  reprotocolar: Reprotocolar | null;
  reprotocolarTexto: string;
  habilitacao: boolean;
  habilitadoEm: string | null;
  origem: string;
  alertas: string[];
}

export interface RespostaProcessos {
  processos: Processo[];
  avisos: string[];
  /** Última alteração do arquivo no Drive. */
  arquivoEm: string | null;
  lidoEm: string;
  /** Preenchido quando a leitura de agora falhou e esta é a anterior. */
  falha?: string;
}

export const NOME_SITUACAO: Record<SituacaoProcesso, string> = {
  andamento: 'Em andamento',
  sentenciado: 'Sentenciados',
  extinto: 'Extintos',
  arquivado: 'Arquivados',
  outra: 'Outra situação',
};

const semAcento = (v: unknown) =>
  String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const texto = (v: unknown) => (v === null || v === undefined ? '' : String(v).replace(/[ \t]+/g, ' ').trim());

/** Coluna da planilha → início do cabeçalho, sem acento. */
const COLUNAS = {
  processo: 'processo',
  cliente: 'cliente',
  uf: 'uf',
  classe: 'classe',
  orgao: 'orgao julgador',
  ajuizamento: 'ajuizamento',
  poloAtivo: 'polo ativo',
  poloPassivo: 'polo passivo',
  valor: 'valor da causa',
  atuacao: 'atuacao',
  situacao: 'situacao',
  ultima: 'ultima movimentacao',
  observacao: 'observacao',
  extincao: 'extincao sem',
  reprotocolar: 'reprotocolar',
  entrada: 'forma de entrada',
  habilitacao: 'data da habilitacao',
  origem: 'origem do cliente',
} as const;
type Coluna = keyof typeof COLUNAS;
/** Sem elas não há como saber de quem é o processo nem em que pé está. */
const OBRIGATORIAS: Coluna[] = ['processo', 'cliente', 'situacao'];

function acharCabecalho(linhas: unknown[][]): { linha: number; col: Partial<Record<Coluna, number>> } | null {
  for (let i = 0; i < Math.min(linhas.length, 15); i += 1) {
    const nomes = Array.from(linhas[i] ?? [], semAcento);
    const col: Partial<Record<Coluna, number>> = {};
    for (const [k, inicio] of Object.entries(COLUNAS) as [Coluna, string][]) {
      const j = nomes.findIndex((n) => n.startsWith(inicio));
      if (j >= 0) col[k] = j;
    }
    if (col.processo !== undefined && col.cliente !== undefined) return { linha: i, col };
  }
  return null;
}

function lerSituacao(v: string): SituacaoProcesso {
  const s = semAcento(v);
  if (s.startsWith('em andamento') || s.startsWith('suspens')) return 'andamento';
  if (s.startsWith('sentenc') || s.startsWith('julgad')) return 'sentenciado';
  if (s.startsWith('extint')) return 'extinto';
  if (s.startsWith('arquiv') || s.startsWith('baixad')) return 'arquivado';
  return 'outra';
}

function lerReprotocolar(v: string): Reprotocolar | null {
  const s = semAcento(v);
  if (!s) return null;
  if (/^sim\b/.test(s)) return 'sim';
  if (/^nao\b/.test(s)) return 'nao';
  return 'conferir';
}

export interface AbaBruta {
  nome: string;
  oculta?: boolean;
  linhas: unknown[][];
}

export function mapearProcessos(
  abas: AbaBruta[],
  /** Converte o número de série da planilha em YYYY-MM-DD. */
  serial: (n: number) => string | null
): { processos: Processo[]; avisos: string[] } {
  const processos: Processo[] = [];
  const avisos: string[] = [];
  const data = (v: unknown): string | null => {
    if (typeof v === 'number') return serial(v);
    const s = texto(v);
    const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : s.slice(0, 10);
    return dataValida(iso) ? iso : null;
  };

  for (const aba of abas) {
    if (aba.oculta) continue;
    const topo = acharCabecalho(aba.linhas);
    if (!topo) continue; // Dashboard e listas de apoio.
    const faltam = OBRIGATORIAS.filter((c) => topo.col[c] === undefined);
    if (faltam.length) {
      avisos.push(`Aba "${aba.nome}": falta a coluna ${faltam.map((c) => COLUNAS[c]).join(', ')}. Nada dela foi lido.`);
      continue;
    }
    for (let i = topo.linha + 1; i < aba.linhas.length; i += 1) {
      const bruta = aba.linhas[i] ?? [];
      const de = (c: Coluna): unknown => (topo.col[c] === undefined ? undefined : bruta[topo.col[c]!]);
      const t = (c: Coluna) => texto(de(c));
      const cliente = t('cliente');
      const escrito = t('processo');
      // As linhas vêm pré-formuladas até a 1000: sem número e sem nome, está vazia.
      if (!cliente && !escrito) continue;

      const alertas: string[] = [];
      const numero = formatarProcesso(escrito) ?? '';
      if (!escrito) alertas.push('Sem número de processo.');
      else if (!numero) alertas.push(`Número incompleto na planilha: ${escrito.slice(0, 40)}.`);
      else if (!digitoProcessoConfere(numero)) alertas.push('O dígito do número não confere.');
      if (!cliente) alertas.push('Sem nome de cliente.');
      const comData = (c: Coluna, rotulo: string) => {
        const lida = data(de(c));
        if (!lida && t(c)) alertas.push(`${rotulo} ilegível: ${t(c).slice(0, 30)}.`);
        return lida;
      };
      const valor = de('valor');
      const situacaoTexto = t('situacao');
      const reprotocolarTexto = t('reprotocolar');
      processos.push({
        id: numero || `${semAcento(aba.nome)}-${i + 1}`,
        numero,
        cliente: cliente || 'Sem nome',
        grupo: aba.nome,
        uf: t('uf').toUpperCase(),
        classe: t('classe'),
        orgao: t('orgao'),
        ajuizadoEm: comData('ajuizamento', 'Data de ajuizamento'),
        poloAtivo: t('poloAtivo'),
        poloPassivo: t('poloPassivo'),
        valorCausa: typeof valor === 'number' && valor > 0 ? valor : null,
        passivo: semAcento(de('atuacao')).includes('passivo'),
        situacao: lerSituacao(situacaoTexto),
        situacaoTexto: situacaoTexto || 'Sem situação',
        ultimaMovimentacao: t('ultima'),
        observacao: t('observacao'),
        extincao: t('extincao'),
        reprotocolar: lerReprotocolar(reprotocolarTexto),
        reprotocolarTexto,
        habilitacao: semAcento(de('entrada')).startsWith('habilit'),
        habilitadoEm: comData('habilitacao', 'Data da habilitação'),
        origem: t('origem'),
        alertas,
      });
    }
  }

  const vezes = new Map<string, number>();
  for (const p of processos) {
    const n = (vezes.get(p.id) ?? 0) + 1;
    vezes.set(p.id, n);
    if (n > 1) p.id = `${p.id}#${n}`;
  }
  for (const p of processos) {
    if (p.numero && vezes.get(p.numero)! > 1) p.alertas.push('Número repetido na planilha.');
  }
  return { processos, avisos };
}

// ------------------------------------------------------------ Consulta na tela

/** A mesma pessoa escrita com maiúsculas ou acento diferentes é uma cliente só. */
export const chaveCliente = (p: Pick<Processo, 'cliente'>) => (p.cliente === 'Sem nome' ? '' : semAcento(p.cliente));

export const contarClientes = (lista: Processo[]) => new Set(lista.map(chaveCliente).filter(Boolean)).size;

export const outrosDoCliente = (lista: Processo[], p: Processo) =>
  chaveCliente(p) ? lista.filter((x) => x.id !== p.id && chaveCliente(x) === chaveCliente(p)) : [];

/** Pede decisão: reprotocolar é "sim" ou ainda está para conferir. */
export const paraReprotocolar = (p: Processo) => p.reprotocolar === 'sim' || p.reprotocolar === 'conferir';

export type Recorte = 'todos' | 'reprotocolar' | SituacaoProcesso;

export const noRecorte = (p: Processo, r: Recorte) =>
  r === 'todos' || (r === 'reprotocolar' ? paraReprotocolar(p) : p.situacao === r);

export interface FiltroProcessos {
  recorte: Recorte;
  busca: string;
  grupo: string;
  classe: string;
  /** Polo passivo ou habilitação, como a planilha destaca. */
  marca: '' | 'passivo' | 'habilitacao';
}

export function filtrarProcessos(lista: Processo[], f: FiltroProcessos): Processo[] {
  const busca = semAcento(f.busca);
  const digitos = f.busca.replace(/\D/g, '');
  return lista
    .filter(
      (p) =>
        noRecorte(p, f.recorte) &&
        (!f.grupo || p.grupo === f.grupo) &&
        (!f.classe || p.classe === f.classe) &&
        (f.marca !== 'passivo' || p.passivo) &&
        (f.marca !== 'habilitacao' || p.habilitacao) &&
        (!busca ||
          semAcento(`${p.cliente} ${p.poloAtivo} ${p.poloPassivo} ${p.orgao}`).includes(busca) ||
          (digitos.length >= 4 && p.numero.replace(/\D/g, '').includes(digitos)))
    )
    .sort(
      (a, b) =>
        Number(paraReprotocolar(b)) - Number(paraReprotocolar(a)) ||
        (b.ajuizadoEm ?? '').localeCompare(a.ajuizadoEm ?? '') ||
        a.cliente.localeCompare(b.cliente, 'pt-BR')
    );
}

// ------------------------------------------------- Planilha → painel de tarefas

/**
 * Onde o processo entra no painel. Extinto a reprotocolar é caso novo, com
 * minuta e protocolo próprios: quem decide é o gestor, não a importação.
 */
export function destinoNoPainel(p: Processo): { etapa: EtapaId | null; tipo: TipoCaso; motivo?: string } {
  const c = semAcento(p.classe);
  const tipo: TipoCaso = /cumprimento|execucao/.test(c) ? 'execucao' : 'acao_nova';
  if (!p.numero || !digitoProcessoConfere(p.numero)) return { etapa: null, tipo, motivo: 'Corrija o número na planilha.' };
  if (paraReprotocolar(p)) return { etapa: null, tipo, motivo: 'A reprotocolar: abra um caso novo.' };
  if (p.situacao === 'andamento' || p.situacao === 'sentenciado') return { etapa: 'ativo', tipo };
  if (p.situacao === 'extinto' || p.situacao === 'arquivado') return { etapa: 'encerrado', tipo };
  return { etapa: null, tipo, motivo: `Situação "${p.situacaoTexto}" não reconhecida.` };
}
