/**
 * Leitura da planilha de processos ("Alimentos - Painel") direto do Drive.
 * Aceita o arquivo Excel como está hoje ou já convertido em Planilha Google.
 * Falhou: devolve o erro, ou a última leitura boa marcada como antiga. Nunca
 * preenche com dado de exemplo.
 */
import { mapearProcessos, type RespostaProcessos } from '../flow/processos.ts';
import { dataDoExcel, lerXlsx } from './xlsx.ts';

const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PLANILHA_GOOGLE = 'application/vnd.google-apps.spreadsheet';
const VALE_POR_MS = 60_000;
const TEMPO_LIMITE_MS = 20_000;

export class ErroProcessos extends Error {
  readonly codigo: 'nao_configurada' | 'sem_acesso' | 'falhou';
  constructor(codigo: ErroProcessos['codigo'], mensagem: string) {
    super(mensagem);
    this.codigo = codigo;
  }
}

export interface LeitorDeProcessos {
  ler(op?: { forcar?: boolean }): Promise<RespostaProcessos>;
}

export function criarLeitorDeProcessos(op: {
  planilhaId: string | undefined;
  obterToken: () => Promise<string | null>;
  buscar?: typeof fetch;
  agora?: () => Date;
}): LeitorDeProcessos {
  const id = String(op.planilhaId ?? '').trim();
  const agora = op.agora ?? (() => new Date());
  const buscar = op.buscar ?? fetch;
  let ultima: { em: number; dados: RespostaProcessos } | null = null;
  let emCurso: Promise<RespostaProcessos> | null = null;

  const pedir = async (url: string, token: string): Promise<Response> => {
    let r: Response;
    try {
      r = await buscar(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      });
    } catch {
      throw new ErroProcessos('falhou', 'O Google Drive não respondeu.');
    }
    if (r.status === 403 || r.status === 404) {
      throw new ErroProcessos('sem_acesso', 'O servidor não tem acesso à planilha de processos. Compartilhe como Leitor com a conta de serviço.');
    }
    if (!r.ok) throw new ErroProcessos('falhou', `O Google Drive recusou a leitura (HTTP ${r.status}).`);
    return r;
  };

  const lerAgora = async (): Promise<RespostaProcessos> => {
    const token = await op.obterToken().catch(() => null);
    if (!token) throw new ErroProcessos('falhou', 'O servidor não conseguiu se identificar no Google.');
    const base = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`;
    const meta = (await (await pedir(`${base}?fields=mimeType,modifiedTime&supportsAllDrives=true`, token)).json()) as {
      mimeType?: string;
      modifiedTime?: string;
    };
    const url =
      meta.mimeType === PLANILHA_GOOGLE
        ? `${base}/export?mimeType=${encodeURIComponent(EXCEL)}`
        : meta.mimeType === EXCEL
          ? `${base}?alt=media&supportsAllDrives=true`
          : null;
    if (!url) throw new ErroProcessos('falhou', 'O arquivo de processos não é uma planilha.');
    const corpo = Buffer.from(await (await pedir(url, token)).arrayBuffer());
    let mapa: ReturnType<typeof mapearProcessos>;
    try {
      mapa = mapearProcessos(lerXlsx(corpo), dataDoExcel);
    } catch (e) {
      throw new ErroProcessos('falhou', e instanceof Error ? e.message : 'A planilha não pôde ser lida.');
    }
    if (!mapa.processos.length) {
      throw new ErroProcessos('falhou', mapa.avisos[0] ?? 'Nenhuma aba com as colunas Processo, Cliente e Situação foi encontrada.');
    }
    return { ...mapa, arquivoEm: meta.modifiedTime ?? null, lidoEm: agora().toISOString() };
  };

  return {
    async ler({ forcar = false } = {}) {
      if (!id) throw new ErroProcessos('nao_configurada', 'A planilha de processos ainda não foi ligada no servidor.');
      if (!forcar && ultima && agora().getTime() - ultima.em < VALE_POR_MS) return ultima.dados;
      emCurso ??= lerAgora()
        .then((dados) => {
          ultima = { em: agora().getTime(), dados };
          return dados;
        })
        .finally(() => {
          emCurso = null;
        });
      try {
        return await emCurso;
      } catch (e) {
        // Perdeu o acesso: não continua servindo cópia guardada.
        if (!ultima || (e instanceof ErroProcessos && e.codigo === 'sem_acesso')) {
          ultima = null;
          throw e;
        }
        return { ...ultima.dados, falha: e instanceof Error ? e.message : 'A leitura falhou.' };
      }
    },
  };
}
