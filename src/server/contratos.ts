/**
 * Contratos assinados no ZapSign que ainda não viraram caso no painel.
 *
 * É a porta da etapa Contrato: assinou, aparece para quem monta a pasta.
 * Na dúvida, mostra. Contrato escondido por engano é cliente esquecida.
 */
import { hojeSP, type Caso } from '../flow/dominio.ts';
import type { ContratoAssinado, ContratoNaFila } from '../flow/contrato.ts';
import type { ZapSignSignedDoc } from '../types/honorarios.ts';
import { tokensNome } from '../utils/agendaCobrancas.ts';
import { extractPrimarySignerName, getClientSigners, isNameMatch, isProceduralDocumentTitle } from '../utils/zapsignLogic.ts';

/** Contrato mais antigo que isto não entra na fila: o acervo vem das pastas e da planilha de processos. */
export const JANELA_CONTRATOS_DIAS = 30;

export interface LeituraContratos {
  configurado: boolean;
  contratos: ContratoAssinado[];
}
export type LeitorDeContratos = () => Promise<LeituraContratos>;

const chaveNome = (nome: string) => tokensNome(nome).join(' ');

function diaDaAssinatura(v: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : hojeSP(new Date(t));
}

/** Um item por cliente. Documentos separados da mesma pessoa ficam no mesmo item. */
export function contratosDoZapSign(docs: ZapSignSignedDoc[]): ContratoAssinado[] {
  const porCliente = new Map<string, ContratoAssinado>();
  for (const d of docs) {
    if (isProceduralDocumentTitle(d.name)) continue;
    const assinadoEm = diaDaAssinatura(d.signedAt);
    const cliente = extractPrimarySignerName(d).replace(/\s+/g, ' ').trim().slice(0, 160);
    const chave = chaveNome(cliente);
    if (!assinadoEm || !chave) continue;
    const telefone = getClientSigners(d)[0]?.phone ?? '';
    const atual = porCliente.get(chave);
    if (!atual) {
      porCliente.set(chave, { token: d.token, tokens: [d.token], cliente, telefone, assinadoEm });
      continue;
    }
    // Mais de um documento: vale a data e o código do mais recente.
    const novo = assinadoEm > atual.assinadoEm;
    porCliente.set(chave, {
      token: novo ? d.token : atual.token,
      tokens: [...atual.tokens, d.token],
      cliente: atual.cliente,
      telefone: atual.telefone || telefone,
      assinadoEm: novo ? assinadoEm : atual.assinadoEm,
    });
  }
  return [...porCliente.values()];
}

/** O que falta abrir. `tratados`: contratos que já viraram caso ou foram dispensados. */
export function contratosNaFila(contratos: ContratoAssinado[], casos: Caso[], tratados: Set<string>, hoje: string): ContratoNaFila[] {
  const desde = hojeSP(new Date(Date.parse(`${hoje}T12:00:00Z`) - JANELA_CONTRATOS_DIAS * 86_400_000));
  return contratos
    .filter((c) => c.assinadoEm >= desde && !tratados.has(c.token))
    .flatMap((c): ContratoNaFila[] => {
      const mesmos = casos.filter((x) => chaveNome(x.cliente) === chaveNome(c.cliente));
      // Caso aberto depois da assinatura, ou ainda em Contrato, é este mesmo contrato.
      if (mesmos.some((x) => x.etapa === 'contrato' || hojeSP(new Date(x.criadoEm)) >= c.assinadoEm)) return [];
      const parecido = mesmos[0] ?? casos.find((x) => isNameMatch(x.cliente, c.cliente));
      return [{ ...c, parecido: parecido ? { casoId: parecido.id, cliente: parecido.cliente, etapa: parecido.etapa } : null }];
    })
    .sort((a, b) => a.assinadoEm.localeCompare(b.assinadoEm) || a.cliente.localeCompare(b.cliente));
}
