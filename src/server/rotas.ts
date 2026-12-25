/**
 * Rotas do painel: /api/flow/*. Quem chama já passou pelo login; aqui cada
 * resposta é recortada pela permissão da pessoa, e as ações são conferidas de
 * novo dentro do motor.
 */
import crypto from 'node:crypto';
import express from 'express';
import {
  dataValida,
  assina,
  diaUtil,
  diasDeAtraso,
  diasUteisEntre,
  etapa,
  formatarProcesso,
  permissoesDaPessoa,
  pode,
  podeVerCaso,
  type Aviso,
  type Caso,
  type Configuracao,
  type EtapaTrabalho,
  type Permissao,
  type RegistroHistorico,
  type Tarefa,
  type Usuario,
} from '../flow/dominio.ts';
import { indicadoresSemanais } from '../flow/indicadores.ts';
import type { RespostaPainel, TarefaNaTela } from '../flow/contrato.ts';
import type { Processo, RespostaProcessos } from '../flow/processos.ts';
import { ErroFluxo, type Fluxo } from './fluxo.ts';
import type { Rotina } from './rotina.ts';

export interface OpcoesRotas {
  fluxo: Fluxo;
  rotina: Rotina;
  versaoApp: string;
  /** O que cada pessoa pode ver neste ambiente. Padrão: o do perfil. */
  permissoes?: (u: Usuario) => Permissao[];
  /** Planilha de processos, para trazer o acervo ao painel. */
  processos?: () => Promise<RespostaProcessos>;
  honorariosParaMigracao?: () => Promise<{ nome: string; processo?: string; telefone?: string }[]>;
  log?: (nivel: 'INFO' | 'WARNING' | 'ERROR', msg: string, extra?: Record<string, unknown>) => void;
}

type Corpo = Record<string, unknown>;

/** Sugestões para quem está livre. Texto agregado, sem nome de cliente alheio. */
export function filaDeApoio(u: Usuario, casos: Caso[], cfg: Configuracao, hoje: string): string[] {
  const saida: string[] = [];
  const semTelefone = casos.filter((c) => c.responsavelId === u.id && !c.telefone).length;
  if (semTelefone) {
    saida.push(`Complete o telefone de ${semTelefone} caso${semTelefone > 1 ? 's' : ''} seu${semTelefone > 1 ? 's' : ''}.`);
  }
  for (const e of Object.keys(cfg.substitutos) as EtapaTrabalho[]) {
    if (cfg.substitutos[e] !== u.id) continue;
    const fila = casos.filter((c) => c.etapa === e && c.responsavelId === cfg.responsaveis[e] && !c.pausado);
    if (!fila.length) continue;
    const dias = Math.max(...fila.map((c) => diasUteisEntre(c.entrouNaEtapaEm, hoje, cfg.feriados)));
    const atrasados = fila.filter((c) => diasDeAtraso(c, hoje, cfg.feriados) > 0).length;
    saida.push(
      `${etapa(e).nome}: ${fila.length} caso${fila.length > 1 ? 's' : ''} na fila${
        dias > 0 ? `, o mais antigo há ${dias} dia${dias > 1 ? 's' : ''} úte${dias > 1 ? 'is' : 'il'}` : ''
      }${atrasados ? `, ${atrasados} em atraso` : ''}. Você é o substituto: ofereça ajuda ao Gilmar ou ao Paulo.`
    );
  }
  return saida;
}

export function criarRotas(op: OpcoesRotas): express.Router {
  const { fluxo, rotina } = op;
  const r = express.Router();
  const ator = (res: express.Response) => res.locals.usuario as Usuario;
  const corpo = (req: express.Request): Corpo =>
    req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Corpo) : {};

  const rota =
    (fn: (req: express.Request, res: express.Response) => Promise<unknown>) =>
    async (req: express.Request, res: express.Response) => {
      try {
        const dados = await fn(req, res);
        if (!res.headersSent) res.json(dados ?? { ok: true });
      } catch (e) {
        if (e instanceof ErroFluxo) {
          res.status(e.status).json({ error: e.message, codigo: e.codigo });
          return;
        }
        op.log?.('ERROR', 'Erro inesperado no painel.', {
          rota: req.route?.path,
          erro: e instanceof Error ? e.message.slice(0, 200) : 'desconhecido',
        });
        res.status(500).json({ error: 'O painel não conseguiu concluir. Nada foi alterado. Tente de novo.' });
      }
    };

  const exigir =
    (p: Permissao): express.RequestHandler =>
    (_req, res, next) => {
      if (pode(ator(res), p)) next();
      else res.status(403).json({ error: 'Você não tem permissão para isso.' });
    };

  const versao = (b: Corpo): number => {
    if (!Number.isInteger(b.versao)) throw new ErroFluxo(400, 'Recarregue a tela e tente de novo.');
    return b.versao as number;
  };

  r.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!pode(ator(res), 'usarPainel')) {
      res.status(403).json({ error: 'Seu e-mail ainda não está vinculado a uma pessoa da equipe.' });
      return;
    }
    next();
  });

  // ------------------------------------------------------------------ Leitura

  r.get(
    '/painel',
    rota(async (req, res) => {
      const u = ator(res);
      const [cfg, usuarios, listas, avisos] = await Promise.all([
        fluxo.config(),
        fluxo.usuarios(),
        fluxo.listas(),
        fluxo.db.buscar<Aviso>('avisos', 'usuarioId', u.id),
      ]);
      const hoje = fluxo.hoje();
      const verTudo = pode(u, 'verTudo');
      const verPub = pode(u, 'verPublicacoes');
      const porId = new Map(listas.casos.map((c) => [c.id, c]));
      const casos = listas.casos.filter((c) => podeVerCaso(u, c, cfg));
      const tarefas: TarefaNaTela[] = listas.tarefas
        .filter((t) => verTudo || t.responsavelId === u.id)
        .map((t: Tarefa) => {
          const c = t.casoId ? porId.get(t.casoId) : null;
          return {
            ...t,
            telefone: c?.telefone ?? null,
            pastaDriveId: c?.pastaDriveId ?? null,
            assunto: c?.assunto ?? null,
            urgente: c?.urgente ?? false,
          };
        });
      const ocupado = casos.some((c) => c.responsavelId === u.id && !c.pausado) || tarefas.some((t) => t.responsavelId === u.id);
      const dados: RespostaPainel = {
        usuario: { ...u, assinaProtocolo: assina(u) },
        permissoes: (op.permissoes ?? permissoesDaPessoa)(u),
        hoje,
        diaUtil: diaUtil(hoje, cfg.feriados),
        versaoApp: op.versaoApp,
        config: cfg,
        equipe: usuarios.map((x) => ({
          id: x.id,
          nome: x.nome,
          funcao: x.funcao,
          perfil: x.perfil,
          assinaProtocolo: assina(x),
          ativo: x.ativo,
          ...(pode(u, 'configurar') ? { email: x.email } : {}),
        })),
        casos,
        tarefas,
        publicacoes: verPub ? listas.publicacoes : [],
        avisos: avisos.filter((a) => !a.lido).sort((a, b) => b.criadoEm.localeCompare(a.criadoEm)).slice(0, 50),
        apoio: ocupado || verTudo ? [] : filaDeApoio(u, listas.casos, cfg, hoje),
        drive: { ligado: fluxo.pastas !== null, raizId: verTudo ? fluxo.pastas?.raizId ?? null : null },
        verificacao: verTudo ? await fluxo.ultimaVerificacao() : null,
        busca: verPub ? { ligada: rotina.fonte !== null, ...(await rotina.situacaoBusca()) } : null,
        claude: { configurado: rotina.classificar !== null },
      };
      const etag = `"${crypto.createHash('sha1').update(JSON.stringify(dados)).digest('base64url')}"`;
      res.setHeader('ETag', etag);
      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return undefined;
      }
      return dados;
    })
  );

  r.get(
    '/historico',
    rota(async (req, res) => {
      const u = ator(res);
      const casoId = typeof req.query.casoId === 'string' ? req.query.casoId.slice(0, 200) : '';
      if (casoId) {
        const [caso, cfg] = await Promise.all([fluxo.db.ler<Caso>('casos', casoId || '-'), fluxo.config()]);
        if (!caso || !podeVerCaso(u, caso, cfg)) throw new ErroFluxo(404, 'Caso não encontrado.');
        const itens = await fluxo.db.buscar<RegistroHistorico>('historico', 'casoId', casoId);
        return { itens: itens.sort((a, b) => b.criadoEm.localeCompare(a.criadoEm)) };
      }
      const itens = pode(u, 'verTudo')
        ? await fluxo.db.recentes<RegistroHistorico>('historico', 'criadoEm', 300)
        : await fluxo.db.recentes<RegistroHistorico>('historico', 'chaveUsuario', 200, `${u.id}|`);
      return { itens };
    })
  );

  r.get(
    '/indicadores',
    exigir('verTudo'),
    rota(async () => {
      const hoje = fluxo.hoje();
      const itens = await fluxo.db.recentes<RegistroHistorico>('historico', 'criadoEm', 3_000);
      return { semanas: indicadoresSemanais(itens, hoje) };
    })
  );

  r.get(
    '/encerrados',
    exigir('verTudo'),
    rota(async () => ({ casos: await fluxo.db.buscar<Caso>('casos', 'aberto', false) }))
  );

  // -------------------------------------------------------------------- Casos

  r.post('/casos', rota((req, res) => fluxo.criarCaso(ator(res), corpo(req)).then((caso) => ({ caso }))));

  const acaoCaso = (nome: string, fn: (id: string, u: Usuario, b: Corpo & { versao: number }) => Promise<unknown>) =>
    r.post(
      `/casos/:id/${nome}`,
      rota((req, res) => {
        const b = corpo(req);
        return fn(String(req.params.id).slice(0, 200), ator(res), { ...b, versao: versao(b) });
      })
    );
  acaoCaso('concluir', (id, u, b) => fluxo.concluir(id, u, b));
  acaoCaso('devolver', (id, u, b) => fluxo.devolver(id, u, b));
  acaoCaso('faltam-documentos', (id, u, b) => fluxo.faltamDocumentos(id, u, b));
  acaoCaso('urgencia', (id, u, b) => fluxo.marcarUrgencia(id, u, b));
  acaoCaso('substituto', (id, u, b) => fluxo.passarSubstituto(id, u, b));
  acaoCaso('preparar', (id, u, b) => fluxo.prepararProtocolo(id, u, b));
  acaoCaso('editar', (id, u, b) => fluxo.editar(id, u, b));
  acaoCaso('abrir-execucao', (id, u, b) => fluxo.abrirExecucao(id, u, b).then((caso) => ({ caso })));

  r.post('/casos/:id/desfazer', rota((req, res) => fluxo.desfazer(req.params.id, ator(res))));
  r.post('/casos/:id/pasta', rota((req, res) => fluxo.vincularPasta(req.params.id, ator(res), corpo(req).pasta)));
  r.post('/casos/:id/corrigir-pasta', rota((req, res) => fluxo.corrigirPasta(req.params.id, ator(res))));

  // ------------------------------------------------------------------ Tarefas

  r.post('/tarefas/:id/concluir', rota((req, res) => fluxo.concluirTarefa(req.params.id, ator(res), corpo(req))));
  r.post('/tarefas/:id/decidir', rota((req, res) => fluxo.decidir(req.params.id, ator(res), corpo(req).opcao)));

  // -------------------------------------------------------------- Publicações

  r.post(
    '/publicacoes',
    exigir('distribuir'),
    rota(async (req, res) => {
      const b = corpo(req);
      const numero = formatarProcesso(b.numeroProcesso as string);
      if (!numero) throw new ErroFluxo(400, 'Informe o número completo do processo.');
      if (!dataValida(b.dataDisponibilizacao)) throw new ErroFluxo(400, 'Informe a data da publicação.');
      const p = await fluxo.receberPublicacao(
        {
          numeroProcesso: numero,
          tribunal: String(b.tribunal ?? ''),
          dataDisponibilizacao: b.dataDisponibilizacao,
          teor: String(b.teor ?? ''),
          fonte: 'manual',
        },
        ator(res)
      );
      if (!p) throw new ErroFluxo(409, 'Esta publicação já está registrada.');
      await rotina.classificarPendentes();
      return { publicacao: p };
    })
  );
  r.post(
    '/publicacoes/buscar',
    exigir('distribuir'),
    rota(async () => {
      if (!rotina.fonte) throw new ErroFluxo(409, 'A busca automática ainda não foi ligada no servidor.');
      try {
        return { novas: await rotina.buscarPublicacoes() };
      } catch (e) {
        throw new ErroFluxo(502, `A busca falhou. ${e instanceof Error ? e.message : ''}`, 'djen');
      }
    })
  );
  r.post('/publicacoes/:id/vincular', rota((req, res) => fluxo.vincularPublicacao(req.params.id, ator(res), corpo(req).casoId)));
  r.post('/publicacoes/:id/distribuir', rota((req, res) => fluxo.distribuir(req.params.id, ator(res), corpo(req))));

  // ------------------------------------------------------------------- Avisos

  r.post(
    '/avisos/lidos',
    rota(async (_req, res) => {
      const u = ator(res);
      await fluxo.db.transacao(async (tx) => {
        const meus = (await tx.buscar<Aviso>('avisos', 'usuarioId', u.id)).filter((a) => !a.lido).slice(0, 400);
        for (const a of meus) tx.gravar('avisos', { ...a, lido: true });
      });
    })
  );

  // ------------------------------------------------------------- Administração

  r.put('/usuarios/:id', rota((req, res) => fluxo.salvarUsuario(ator(res), req.params.id, corpo(req)).then((usuario) => ({ usuario }))));
  r.put('/config', rota((req, res) => fluxo.salvarConfig(ator(res), corpo(req)).then((config) => ({ config }))));

  const drive = <T>(fn: () => Promise<T>): Promise<T> =>
    fn().catch((e: unknown) => {
      if (e instanceof ErroFluxo) throw e;
      throw new ErroFluxo(502, `O Drive não respondeu. ${e instanceof Error ? e.message : ''}`, 'drive');
    });

  r.post('/drive/verificar', exigir('verTudo'), rota(() => drive(() => fluxo.verificarPastas())));
  for (const executar of [false, true]) {
    r[executar ? 'post' : 'get'](
      '/drive/estrutura',
      exigir('configurar'),
      rota(async () => {
        if (!fluxo.pastas) throw new ErroFluxo(409, 'O Drive ainda não está conectado ao painel.');
        const pastas = fluxo.pastas;
        const cfg = await fluxo.config();
        return { plano: await drive(() => pastas.prepararEstrutura(cfg.pastas, executar)), executado: executar };
      })
    );
  }
  r.get(
    '/migracao',
    exigir('configurar'),
    rota(async (_req, res) => {
      let honorarios: { nome: string; processo?: string; telefone?: string }[] = [];
      let aviso: string | null = null;
      try {
        honorarios = (await op.honorariosParaMigracao?.()) ?? [];
      } catch {
        aviso = 'A planilha de honorários não respondeu. A lista está sem o cruzamento de número de processo e telefone.';
      }
      return { linhas: await drive(() => fluxo.simularMigracao(ator(res), honorarios)), aviso };
    })
  );
  const processos = async (): Promise<Processo[]> => {
    if (!op.processos) throw new ErroFluxo(409, 'A planilha de processos ainda não foi ligada no servidor.');
    const lido = await op.processos().catch((e: unknown) => {
      throw new ErroFluxo(502, e instanceof Error ? e.message : 'A planilha de processos não respondeu.', 'processos');
    });
    if (lido.falha) throw new ErroFluxo(502, `${lido.falha} Nada foi importado.`, 'processos');
    return lido.processos;
  };
  r.get('/processos/importar', exigir('configurar'), rota(async (_req, res) => ({ linhas: await fluxo.simularProcessos(ator(res), await processos()) })));
  r.post(
    '/processos/importar',
    exigir('configurar'),
    rota(async (req, res) => fluxo.importarProcessos(ator(res), await processos(), corpo(req).ids))
  );

  r.post('/migracao', rota((req, res) => drive(() => fluxo.aplicarMigracao(ator(res), corpo(req).linhas))));

  r.use((_req, res) => {
    res.status(404).json({ error: 'Rota de API não encontrada.' });
  });
  return r;
}

