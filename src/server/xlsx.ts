/**
 * Leitor mínimo de .xlsx: abas, textos, números e resultado guardado das
 * fórmulas. Sem dependência externa. Datas saem como número de série do Excel.
 */
import { inflateRawSync } from 'node:zlib';

export interface AbaExcel {
  nome: string;
  oculta: boolean;
  /** Linha 1 da planilha está no índice 0; coluna A, no índice 0. */
  linhas: unknown[][];
}

const MAX_ARQUIVO = 15 * 1024 * 1024;
const MAX_PARTE = 40 * 1024 * 1024;
const MAX_LINHAS = 20_000;
const MAX_COLUNAS = 200;

const invalido = () => new Error('O arquivo não é uma planilha do Excel (.xlsx) legível.');

function abrirZip(buf: Buffer): (nome: string) => string | null {
  if (buf.length > MAX_ARQUIVO) throw new Error('A planilha é grande demais para leitura.');
  let fim = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66_000; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      fim = i;
      break;
    }
  }
  if (fim < 0) throw invalido();
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const partes = new Map<string, { metodo: number; tamanho: number; inicio: number }>();
  for (let i = 0; i < total; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw invalido();
    const nome = buf.readUInt16LE(p + 28);
    partes.set(buf.toString('utf8', p + 46, p + 46 + nome), {
      metodo: buf.readUInt16LE(p + 10),
      tamanho: buf.readUInt32LE(p + 20),
      inicio: buf.readUInt32LE(p + 42),
    });
    p += 46 + nome + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return (nome) => {
    const e = partes.get(nome);
    if (!e) return null;
    if (e.inicio + 30 > buf.length || buf.readUInt32LE(e.inicio) !== 0x04034b50) throw invalido();
    const de = e.inicio + 30 + buf.readUInt16LE(e.inicio + 26) + buf.readUInt16LE(e.inicio + 28);
    const dados = buf.subarray(de, de + e.tamanho);
    if (e.metodo === 0) return dados.toString('utf8');
    if (e.metodo !== 8) throw invalido();
    return inflateRawSync(dados, { maxOutputLength: MAX_PARTE }).toString('utf8');
  };
}

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const texto = (s: string) =>
  s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (tudo, hex, dec, nome) => {
    if (nome) return ENTIDADES[nome] ?? tudo;
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });

const atributos = (tag: string): Record<string, string> =>
  Object.fromEntries([...tag.matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1], texto(m[2])]));

/** Junta os trechos de texto; ignora a leitura fonética (rPh). */
const juntarTextos = (xml: string) =>
  [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => texto(m[1])).join('');

function coluna(ref: string): number {
  let n = 0;
  for (const c of ref) {
    const k = c.charCodeAt(0) - 64;
    if (k < 1 || k > 26) break;
    n = n * 26 + k;
  }
  return n - 1;
}

function lerLinhas(xml: string, compartilhados: string[]): unknown[][] {
  const linhas: unknown[][] = [];
  for (const l of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const n = Number(atributos(l[1]).r) - 1 || linhas.length;
    if (n >= MAX_LINHAS) break;
    const valores: unknown[] = [];
    for (const c of (l[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = atributos(c[1]);
      const i = a.r ? coluna(a.r) : valores.length;
      if (i < 0 || i >= MAX_COLUNAS || c[2] === undefined) continue;
      if (a.t === 'inlineStr') {
        valores[i] = juntarTextos(c[2]);
        continue;
      }
      const v = c[2].match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1];
      // Erro de fórmula (#REF!, #N/D) não vira dado.
      if (v === undefined || a.t === 'e') continue;
      if (a.t === 's') valores[i] = compartilhados[Number(v)] ?? '';
      else if (a.t === 'str') valores[i] = texto(v);
      else if (a.t === 'b') valores[i] = v === '1';
      else if (a.t === 'd') valores[i] = v.slice(0, 10);
      else valores[i] = Number(v);
    }
    linhas[n] = valores;
  }
  return Array.from(linhas, (l) => l ?? []);
}

export function lerXlsx(buf: Buffer): AbaExcel[] {
  const parte = abrirZip(buf);
  const pasta = parte('xl/workbook.xml');
  const relacoes = parte('xl/_rels/workbook.xml.rels');
  if (!pasta || !relacoes) throw invalido();
  const destino = new Map(
    [...relacoes.matchAll(/<Relationship\b[^>]*>/g)].map((m) => {
      const a = atributos(m[0]);
      const alvo = a.Target ?? '';
      return [a.Id, alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo}`];
    })
  );
  const compartilhados = [
    ...(parte('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g),
  ].map((m) => juntarTextos(m[1] ?? ''));
  return [...pasta.matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const a = atributos(m[0]);
    const xml = parte(destino.get(a['r:id']) ?? '');
    if (xml === null) throw invalido();
    return {
      nome: a.name ?? '',
      oculta: a.state === 'hidden' || a.state === 'veryHidden',
      linhas: lerLinhas(xml, compartilhados),
    };
  });
}

/** Número de série do Excel → YYYY-MM-DD. */
export function dataDoExcel(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 61 || serial > 110_000) return null;
  return new Date(Math.floor(serial - 25_569) * 86_400_000).toISOString().slice(0, 10);
}
