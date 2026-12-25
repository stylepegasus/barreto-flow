/**
 * Rotina de cada dia útil: prazos, verificação das pastas, publicações,
 * cobrança e resumo por e-mail. O Cloud Scheduler chama; se ele falhar, o
 * primeiro acesso do dia dispara. Uma parte que falha é refeita na chamada
 * seguinte, e as demais não são afetadas.
 */
import { diaUtil, hojeSP, type Publicacao, type Usuario } from '../flow/dominio.ts';
import type { ItemConferencia } from '../utils/controleCobrancas.ts';
import type { Fluxo } from './fluxo.ts';
import type { Classificador, FonteDePublicacoes } from './publicacoes.ts';

export type Parte = 'prazos' | 'pastas' | 'publicacoes' | 'cobranca' | 'conferencia' | 'email';

export interface RegistroRotina {
  id: string; // YYYY-MM-DD
  rodandoDesde: string | null;
  partes: Partial<Record<Parte, { ok: boolean; em: string; detalhe: string }>>;
}

export interface SituacaoBusca {
  id: string;
  ultimaOk: string | null;
  ultimaTentativa: string | null;
  erro: string | null;
  novas: number;
}

export type Enviar = (para: string, assunto: string, texto: string) => Promise<void>;

const EXPIRA_MS = 15 * 60_000;

export class Rotina {
  private readonly fluxo: Fluxo;
  readonly fonte: FonteDePublicacoes | null;
  readonly classificar: Classificador | null;
  private readonly atrasados: (() => Promise<{ clienteId: string; cliente: string; resumo: string }[]>) | null;
  private readonly conferencias: (() => Promise<ItemConferencia[]>) | null;
  private readonly enviar: Enviar | null;
  private readonly appUrl: string;

  constructor(op: {
    fluxo: Fluxo;
    fonte?: FonteDePublicacoes | null;
    classificar?: Classificador | null;
    atrasados?: (() => Promise<{ clienteId: string; cliente: string; resumo: string }[]>) | null;
    conferencias?: (() => Promise<ItemConferencia[]>) | null;
    enviar?: Enviar | null;
    appUrl?: string;
  }) {
    this.fluxo = op.fluxo;
    this.fonte = op.fonte ?? null;
    this.classificar = op.classificar ?? null;
    this.atrasados = op.atrasados ?? null;
    this.conferencias = op.conferencias ?? null;
    this.enviar = op.enviar ?? null;
    this.appUrl = op.appUrl ?? '';
  }

  /** Precisa rodar? Usado no primeiro acesso do dia, a partir das 7h de Brasília. */
  async pendente(): Promise<boolean> {
    const hoje = this.fluxo.hoje();
    const agora = new Date(this.fluxo.agoraISO());
    const hora = Number(
      new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(agora)
    );
    if (hora < 7) return false;
    const r = await this.fluxo.db.ler<RegistroRotina>('rotinas', hoje);
    if (r) {
      if (r.rodandoDesde && agora.getTime() - Date.parse(r.rodandoDesde) < EXPIRA_MS) return false;
      const falhas = Object.values(r.partes).filter((p) => p && !p.ok);
      if (r.partes.prazos && !falhas.some((p) => agora.getTime() - Date.parse(p!.em) > 60 * 60_000)) return false;
    }
    return diaUtil(hoje, (await this.fluxo.config()).feriados);
  }

  async executar(): Promise<RegistroRotina | null> {
    const { fluxo } = this;
    const hoje = fluxo.hoje();
    if (!diaUtil(hoje, (await fluxo.config()).feriados)) return null;
    const inicio = fluxo.agoraISO();
    const registro = await fluxo.db.transacao(async (tx) => {
      const atual = await tx.ler<RegistroRotina>('rotinas', hoje);
      if (atual?.rodandoDesde && Date.parse(inicio) - Date.parse(atual.rodandoDesde) < EXPIRA_MS) return null;
      const novo: RegistroRotina = { id: hoje, partes: atual?.partes ?? {}, rodandoDesde: inicio };
      tx.gravar('rotinas', novo);
      return novo;
    });
    if (!registro) return null;

    const fazer = async (parte: Parte, fn: () => Promise<string>, repetir = false) => {
      if (registro.partes[parte]?.ok && !repetir) return;
      try {
        registro.partes[parte] = { ok: true, em: fluxo.agoraISO(), detalhe: await fn() };
      } catch (e) {
        registro.partes[parte] = { ok: false, em: fluxo.agoraISO(), detalhe: (e instanceof Error ? e.message : String(e)).slice(0, 300) };
      }
    };

    try {
      await fazer('prazos', async () => {
        const r = await fluxo.rotinaDePrazos();
        if (r.falhas.length) {
          await this.avisarFalha(`prazos-${hoje}`, `${r.falhas.length} caso(s) sem resposta não puderam ser movidos. Confira “Pastas no Drive”.`);
          throw new Error(`${r.falhas.length} caso(s) não puderam ser movidos: ${r.falhas[0]}`);
        }
        return `${r.parados} caso(s) parado(s), ${r.avisos} aviso(s)`;
      }, true);

      if (fluxo.leitor) {
        await fazer('pastas', async () => {
          try {
            const v = await fluxo.verificarPastas();
            if (v.divergencias.length) {
              await this.avisarFalha(`pastas-${hoje}`, `${v.divergencias.length} pasta(s) fora do lugar no Drive.`, ['gestor']);
            }
            return `${v.divergencias.length} pasta(s) fora do lugar`;
          } catch (e) {
            await this.avisarFalha(`drive-${hoje}`, 'A verificação das pastas falhou: o Drive não respondeu.');
            throw e;
          }
        });
      }
      if (this.fonte) await fazer('publicacoes', async () => `${await this.buscarPublicacoes()} publicação(ões) nova(s)`);
      if (this.atrasados) {
        const buscar = this.atrasados;
        await fazer('cobranca', async () => `${await fluxo.tarefasDeCobranca(await buscar())} cobrança(s) nova(s)`);
      }
      if (this.conferencias) {
        const buscar = this.conferencias;
        await fazer('conferencia', async () => `${await fluxo.tarefasDeConferencia(await buscar())} conferência(s) nova(s)`);
      }
      if (this.enviar) await fazer('email', () => this.enviarResumo());
    } finally {
      registro.rodandoDesde = null;
      await fluxo.db.transacao(async (tx) => tx.gravar('rotinas', registro));
    }
    return registro;
  }

  private async avisarFalha(id: string, texto: string, perfis: Usuario['perfil'][] = ['gestor', 'visao']) {
    const para = (await this.fluxo.usuarios()).filter((u) => u.ativo && perfis.includes(u.perfil)).map((u) => u.id);
    await this.fluxo.avisar(para, texto, id);
  }

  async situacaoBusca(): Promise<SituacaoBusca | null> {
    return this.fluxo.db.ler<SituacaoBusca>('configuracoes', 'busca_publicacoes');
  }

  /** Busca hoje e os sete dias anteriores. Repetidas são ignoradas pelo identificador. */
  async buscarPublicacoes(): Promise<number> {
    if (!this.fonte) throw new Error('A busca automática de publicações está desligada.');
    const { fluxo } = this;
    const hoje = fluxo.hoje();
    const de = hojeSP(new Date(Date.parse(fluxo.agoraISO()) - 7 * 86_400_000));
    const anterior = await this.situacaoBusca();
    const gravar = (s: Partial<SituacaoBusca>) =>
      fluxo.db.transacao(async (tx) =>
        tx.gravar<SituacaoBusca>('configuracoes', {
          id: 'busca_publicacoes',
          ultimaOk: anterior?.ultimaOk ?? null,
          ultimaTentativa: fluxo.agoraISO(),
          erro: null,
          novas: 0,
          ...s,
        })
      );
    let novas = 0;
    try {
      for (const bruta of await this.fonte.buscar(de, hoje)) {
        const p = await fluxo.receberPublicacao(bruta);
        if (p) novas += 1;
      }
    } catch (e) {
      await gravar({ erro: (e instanceof Error ? e.message : String(e)).slice(0, 300), novas });
      await this.avisarFalha(`publicacoes-${hoje}`, 'A busca de publicações falhou hoje. Confira o DJEN e o Recorte Digital à mão.');
      throw e;
    }
    await gravar({ ultimaOk: fluxo.agoraISO(), novas });
    await this.classificarPendentes();
    return novas;
  }

  /** Só envia o teor, e só depois da autorização registrada pelo gestor. */
  async classificarPendentes(): Promise<void> {
    const autorizado = Boolean((await this.fluxo.config()).claudeAutorizadoEm);
    const fila = (await this.fluxo.db.buscar<Publicacao>('publicacoes', 'pendente', true)).filter(
      (p) => p.situacao === 'nova' && !p.tiposSugeridos.length
    );
    for (const p of fila) {
      const s = this.classificar && autorizado ? await this.classificar(p.teor).catch(() => null) : null;
      await this.fluxo.sugerir(p.id, s);
    }
  }

  /** Resumo só com números: nada de nome, teor ou documento. */
  private async enviarResumo(): Promise<string> {
    const enviar = this.enviar as Enviar;
    const { casos, tarefas, publicacoes } = await this.fluxo.listas();
    const hoje = this.fluxo.hoje();
    let n = 0;
    for (const u of (await this.fluxo.usuarios()).filter((x) => x.ativo && x.email)) {
      const meus = casos.filter((c) => c.responsavelId === u.id && !c.pausado && c.etapa !== 'emenda');
      const minhas = tarefas.filter((t) => t.responsavelId === u.id);
      const vencidos = [...meus, ...minhas].filter((x) => x.prazoEm && x.prazoEm < hoje).length;
      const fila = u.perfil === 'gestor' ? publicacoes.length : 0;
      const total = meus.length + minhas.length + fila;
      if (!total) continue;
      const linhas = [
        `Bom dia, ${u.nome}.`,
        '',
        `Casos com você: ${meus.length}`,
        `Outras tarefas: ${minhas.length}`,
        ...(vencidos ? [`Com prazo vencido: ${vencidos}`] : []),
        ...(fila ? [`Publicações para conferir: ${fila}`] : []),
        '',
        `Abra o painel: ${this.appUrl}`,
      ];
      await enviar(u.email, `Barreto Flow: ${total} pendência${total > 1 ? 's' : ''} hoje`, linhas.join('\n'));
      n += 1;
    }
    return `${n} e-mail(s)`;
  }
}

/** Envio pelo Gmail da conta do escritório (escopo gmail.send). */
export function criarEnvioGmail(token: () => Promise<string>): Enviar {
  return async (para, assunto, texto) => {
    const mime = [
      `To: ${para.replace(/[\r\n]/g, '')}`,
      `Subject: =?UTF-8?B?${Buffer.from(assunto).toString('base64')}?=`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(texto).toString('base64'),
    ].join('\r\n');
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw: Buffer.from(mime).toString('base64url') }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`O Gmail respondeu HTTP ${res.status}.`);
  };
}
