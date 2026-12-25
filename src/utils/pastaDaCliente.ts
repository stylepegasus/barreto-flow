/**
 * Liga a cliente da planilha à pasta dela no Drive.
 *
 * Pasta errada expõe documento de outra pessoa; pasta não achada só pede
 * conferência. Por isso, na dúvida, não liga. A ordem em que o Google devolve
 * as pastas nunca muda o resultado.
 */
import type { AppsScriptDriveEtapaRow } from '../types/honorarios.ts';
import { SUFIXOS_FAMILIARES, nomeDaPasta, tokenParecido, tokensNome } from './agendaCobrancas.ts';
import { normalizeText } from './sheetArchitecture.ts';

export interface PastaLigada<T> {
  pasta: T;
  /** Outras pastas com o mesmo nome e a mesma anotação. */
  repetidas: T[];
}

/** 0: mesmo nome. 1: uma letra diferente. 2: um nome contido no outro. */
type Nivel = 0 | 1 | 2;

const palavras = (texto: string) => normalizeText(texto).split(/[^a-z0-9]+/).filter(Boolean);
const anotacao = (nome: string) => palavras([...nome.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]).join(' '));
const comparar = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function nivelDoNome(cliente: string[], pasta: string[]): Nivel | undefined {
  if (cliente.length === 0 || pasta.length === 0) return undefined;
  if (cliente.join(' ') === pasta.join(' ')) return 0;
  const [curto, longo] = cliente.length <= pasta.length ? [cliente, pasta] : [pasta, cliente];
  if (curto.length < 2) return undefined;
  if (curto.length === longo.length) {
    const trocados = curto.filter((t, i) => t !== longo[i]);
    return trocados.length === 1 && curto.every((t, i) => tokenParecido(t, longo[i])) ? 1 : undefined;
  }
  if (curto[0] !== longo[0]) return undefined;
  const sobra: string[] = [];
  let i = 0;
  for (const t of longo) {
    if (t === curto[i]) i += 1;
    else sobra.push(t);
  }
  // "Filho" ou "Neta" a mais é outra pessoa da família.
  return i === curto.length && !sobra.some((t) => SUFIXOS_FAMILIARES.has(t)) ? 2 : undefined;
}

/** Trechos da pasta que podem ser o nome: "Nome - Carlos", "Nome- corrigida". */
function nomesNaPasta(nomePasta: string): string[][] {
  return [nomePasta, ...nomeDaPasta(nomePasta).split(/\s+[-–—|/]+|[-–—|/]+\s+|[,;:]/)]
    .map(tokensNome)
    .filter((t) => t.length > 0);
}

/** `nomes`: todas as clientes da planilha, para a pasta de uma não ir para outra. */
export function criarLocalizadorDePasta<T extends AppsScriptDriveEtapaRow>(
  nomes: string[],
  etapas: T[]
): (nome: string) => PastaLigada<T> | undefined {
  const pessoas = new Map(nomes.map((n) => [tokensNome(n).join(' '), tokensNome(n)]));
  const pastas = etapas.map((pasta) => {
    const trechos = nomesNaPasta(String(pasta.nomePasta ?? ''));
    const nivelDe = (cliente: string[]) => {
      let melhor: { nivel: Nivel; nome: string } | undefined;
      for (const t of trechos) {
        const nivel = nivelDoNome(cliente, t);
        if (nivel !== undefined && (!melhor || nivel < melhor.nivel)) melhor = { nivel, nome: t.join(' ') };
      }
      return melhor;
    };
    const donas = [...pessoas.values()].map(nivelDe).filter((x) => x !== undefined);
    const nivelDona = Math.min(...donas.map((d) => d.nivel));
    return {
      pasta,
      nivelDe,
      nivelDona,
      disputas: donas.filter((d) => d.nivel === nivelDona).length,
      palavras: new Set(palavras(String(pasta.nomePasta ?? ''))),
    };
  });

  return (nome) => {
    const cliente = tokensNome(nome);
    const cadastrada = pessoas.has(cliente.join(' '));
    const candidatas = pastas.flatMap((p) => {
      const ligacao = p.nivelDe(cliente);
      if (!ligacao) return [];
      const deOutra = cadastrada
        ? ligacao.nivel !== p.nivelDona || p.disputas > 1
        : ligacao.nivel >= p.nivelDona;
      return deOutra ? [] : [{ ...p, ...ligacao }];
    });
    const nivel = Math.min(...candidatas.map((c) => c.nivel));
    const melhores = candidatas.filter((c) => c.nivel === nivel);
    // Duas pessoas diferentes serviriam: não escolhe nenhuma.
    if (new Set(melhores.map((c) => c.nome)).size !== 1) return undefined;

    // Mesma pessoa com dois contratos: "(Divórcio)" fica com a pasta do divórcio.
    const propria = anotacao(nome);
    const alheia = nomes
      .filter((n) => n !== nome && tokensNome(n).join(' ') === cliente.join(' '))
      .flatMap(anotacao)
      .filter((w) => !propria.includes(w));
    const pontos = (c: (typeof melhores)[number]) =>
      propria.filter((w) => c.palavras.has(w)).length - alheia.filter((w) => c.palavras.has(w)).length;
    const chave = (c: (typeof melhores)[number]) => String(c.pasta.nomePasta ?? '') + String(c.pasta.urlPasta ?? '');
    // Empate: vale a etapa em andamento, antes de "Protocolados".
    const [melhor, ...resto] = [...melhores].sort(
      (a, b) =>
        pontos(b) - pontos(a) ||
        comparar(normalizeText(String(a.pasta.etapa ?? '')), normalizeText(String(b.pasta.etapa ?? ''))) ||
        comparar(chave(a), chave(b))
    );
    return {
      pasta: melhor.pasta,
      repetidas: resto.filter((c) => pontos(c) === pontos(melhor)).map((c) => c.pasta),
    };
  };
}
