/** Testes de aceite da seção 11 da especificação. Dados fictícios. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONFIG_PADRAO,
  diasDeAtraso,
  digitoProcessoConfere,
  formatarProcesso,
  permissoesDe,
  podeVerCaso,
  somarDiasUteis,
  type Caso,
  type DocumentoPendente,
  type EtapaId,
  type Publicacao,
  type Tarefa,
  type Usuario,
} from '../flow/dominio.ts';
import { ArmazemFirestore, ArmazemMemoria } from './armazem.ts';
import { ApiDriveFalsa, GerenteDePastas } from './drive.ts';
import { ErroFluxo, Fluxo, separarAvisos } from './fluxo.ts';

function numeroCNJ(seq: number): string {
  const base = `${String(seq).padStart(7, '0')}20268070001`;
  const dv = 98n - (BigInt(`${base}00`) % 97n);
  return formatarProcesso(`${base.slice(0, 7)}${String(dv).padStart(2, '0')}${base.slice(7)}`) as string;
}

const ITENS: Record<string, string[]> = {
  contrato: ['contrato_assinado', 'procuracao', 'hipossuficiencia', 'residencia'],
  minuta: ['minuta_salva'],
  execucao: ['titulo', 'debito'],
  correcao: ['qualificacao', 'provisorios', 'calculo_rito'],
  protocolo: ['numerados', 'conferencia'],
};

// Com FIRESTORE_EMULATOR_HOST definido, os mesmos testes rodam no Firestore.
const semFalhaSimulada = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
let bancos = 0;
const novoBanco = () =>
  process.env.FIRESTORE_EMULATOR_HOST
    ? new ArmazemFirestore({ projectId: `teste-${process.pid}-${++bancos}` })
    : new ArmazemMemoria();

async function montar(comDrive = true) {
  let agora = new Date('2026-03-02T13:00:00Z'); // segunda-feira
  const db = novoBanco();
  const api = new ApiDriveFalsa();
  const raiz = api.adicionar('Raiz', null);
  const fora = api.adicionar('Outra pasta', null);
  for (const nome of Object.values(CONFIG_PADRAO.pastas)) api.adicionar(nome, raiz);
  const pastas = new GerenteDePastas(api, raiz);
  const fluxo = new Fluxo({ db, pastas: comDrive ? pastas : null, agora: () => agora });
  await fluxo.semearEquipe(
    Object.fromEntries(['gilmar', 'paulo', 'luis', 'carlos', 'paulo_filho', 'cleide', 'laura'].map((i) => [i, `${i}@teste.com`]))
  );
  const u = Object.fromEntries((await fluxo.usuarios()).map((x) => [x.id, x])) as Record<string, Usuario>;
  let n = 0;
  const caso = (id: string) => db.ler<Caso>('casos', id) as Promise<Caso>;
  const ondeEsta = async (id: string) => {
    const c = await caso(id);
    const p = await api.obter(c.pastaDriveId as string);
    return (await api.obter(p?.paiId as string))?.nome;
  };
  const novo = (extra: Record<string, unknown> = {}) =>
    fluxo.criarCaso(u.luis, { chave: `chave-teste-${++n}`, cliente: `Cliente Teste ${n}`, ...extra });
  const concluir = async (id: string, extra: Record<string, unknown> = {}) => {
    const c = await caso(id);
    return fluxo.concluir(id, u[c.responsavelId as string], {
      versao: c.versao,
      itens: ITENS[c.etapa],
      ...(c.etapa === 'contrato' ? { tipo: 'acao_nova' } : {}),
      ...(c.etapa === 'execucao' ? { rito: 'penhora' } : {}),
      ...(c.etapa === 'protocolo' ? { numeroProcesso: numeroCNJ(++n) } : {}),
      ...extra,
    });
  };
  const ate = async (etapa: EtapaId, tipo = 'acao_nova') => {
    const c = await novo();
    while ((await caso(c.id)).etapa !== etapa) {
      const e = (await caso(c.id)).etapa;
      await concluir(c.id, e === 'contrato' ? { tipo } : {});
    }
    return c.id;
  };
  const abertas = async (id: string) =>
    (await db.buscar<Tarefa>('tarefas', 'casoId', id)).filter((t) => t.situacao === 'aberta');
  return {
    db, api, raiz, fora, fluxo, u, caso, ondeEsta, novo, concluir, ate, abertas,
    irPara: (iso: string) => void (agora = new Date(`${iso}T13:00:00Z`)),
    avancar: (ms: number) => void (agora = new Date(agora.getTime() + ms)),
  };
}

const recusa = (p: Promise<unknown>, status: number, re?: RegExp) =>
  assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof ErroFluxo, String(e));
    assert.equal(e.status, status, e.message);
    if (re) assert.match(e.message, re);
    return true;
  });

// ------------------------------------------------------------------- Acesso

test('permissões seguem a tabela da seção 3', () => {
  const tem = (p: Parameters<typeof permissoesDe>[0]) => new Set(permissoesDe(p));
  assert.equal(tem('gestor').size, 11);
  for (const p of ['gestor', 'socio', 'visao'] as const) assert.ok(tem(p).has('verProcessos') && tem(p).has('honorarios'), p);
  assert.ok(!tem('socio').has('verPublicacoes') && tem('socio').has('passarSubstituto'));
  assert.ok(tem('visao').has('verPublicacoes') && !tem('visao').has('distribuir') && !tem('visao').has('passarSubstituto'));
  assert.deepEqual([...tem('equipe')], ['usarPainel']);
  assert.deepEqual([...tem('consulta')].sort(), ['honorarios', 'verProcessos']);
});

test('equipe só enxerga o caso que está com ela ou a pasta da própria etapa', async () => {
  const t = await montar();
  const c = await t.caso(await t.ate('minuta'));
  assert.equal(podeVerCaso(t.u.carlos, c, CONFIG_PADRAO), true);
  assert.equal(podeVerCaso(t.u.laura, c, CONFIG_PADRAO), false);
  assert.equal(podeVerCaso(t.u.luis, c, CONFIG_PADRAO), true);
});

test('Paulo Filho prepara o protocolo, mas não registra', async () => {
  const t = await montar();
  const id = await t.ate('protocolo');
  await t.fluxo.passarSubstituto(id, t.u.gilmar, { versao: (await t.caso(id)).versao });
  assert.equal((await t.caso(id)).responsavelId, 'paulo_filho');
  await recusa(t.concluir(id), 403, /advogado/);
  const v = (await t.caso(id)).versao;
  await recusa(t.fluxo.prepararProtocolo(id, t.u.paulo_filho, { versao: v, itens: ITENS.protocolo, assinaId: 'laura' }), 400);
  await t.fluxo.prepararProtocolo(id, t.u.paulo_filho, { versao: v, itens: ITENS.protocolo, assinaId: 'paulo' });
  const c = await t.caso(id);
  assert.equal(c.responsavelId, 'paulo');
  assert.equal(c.prontoParaAssinar, true);
  await t.concluir(id);
  assert.equal((await t.caso(id)).etapa, 'ativo');
  assert.equal((await t.caso(id)).preparadoPor, 'Paulo Filho');
});

test('só quem está com o caso conclui; usuário bloqueado não faz nada', async () => {
  const t = await montar();
  const c = await t.novo();
  await recusa(t.fluxo.concluir(c.id, t.u.gilmar, { versao: 1, itens: ITENS.contrato, tipo: 'acao_nova' }), 403);
  await recusa(t.fluxo.concluir(c.id, { ...t.u.luis, ativo: false }, { versao: 1, itens: ITENS.contrato, tipo: 'acao_nova' }), 403);
});

test('gestor bloqueia usuário e não consegue tirar o próprio acesso', async () => {
  const t = await montar();
  assert.equal((await t.fluxo.salvarUsuario(t.u.gilmar, 'carlos', { email: 'carlos@teste.com', ativo: false })).ativo, false);
  await recusa(t.fluxo.salvarUsuario(t.u.gilmar, 'gilmar', { email: 'gilmar@teste.com', ativo: false }), 409);
  await recusa(t.fluxo.salvarUsuario(t.u.luis, 'carlos', { ativo: true }), 403);
  await recusa(t.fluxo.salvarUsuario(t.u.gilmar, 'carlos', { email: 'laura@teste.com' }), 409);
});

// -------------------------------------------------------------------- Fluxo

test('ação nova vai do contrato ao ativo com a pasta certa em cada etapa', async () => {
  const t = await montar();
  const { id } = await t.novo();
  for (const e of ['contrato', 'minuta', 'correcao', 'protocolo', 'ativo'] as EtapaId[]) {
    assert.equal((await t.caso(id)).etapa, e);
    assert.equal(await t.ondeEsta(id), CONFIG_PADRAO.pastas[e]);
    if (e !== 'ativo') await t.concluir(id);
  }
  const h = await t.db.buscar<{ id: string; acao: string }>('historico', 'casoId', id);
  assert.equal(h.filter((x) => x.acao === 'concluir').length, 4);
  assert.equal((await t.db.buscar('operacoesDrive', 'situacao', 'pendente')).length, 0);
});

test('execução de cliente novo vai do Luis para a Laura', async () => {
  const t = await montar();
  const id = await t.ate('execucao', 'execucao');
  assert.equal((await t.caso(id)).responsavelId, 'laura');
  await recusa(t.concluir(id, { rito: undefined }), 400, /rito/);
  await t.concluir(id, { rito: 'prisao' });
  const c = await t.caso(id);
  assert.equal(c.etapa, 'correcao');
  assert.equal(c.urgente, true);
});

test('abrir execução cria outro caso e a origem fica no lugar', async () => {
  const t = await montar();
  const id = await t.ate('ativo');
  const v = (await t.caso(id)).versao;
  const nova = await t.fluxo.abrirExecucao(id, t.u.luis, { versao: v });
  assert.equal(nova.etapa, 'execucao');
  assert.equal(nova.casoOrigemId, id);
  assert.equal(await t.ondeEsta(nova.id), '05- Execução');
  assert.equal(await t.ondeEsta(id), 'Protocolados / Processo Ativo');
  const v2 = (await t.caso(id)).versao;
  await recusa(t.fluxo.abrirExecucao(id, t.u.luis, { versao: v2, confirmar: true }), 409, /Gilmar/);
  await recusa(t.fluxo.abrirExecucao(id, t.u.gilmar, { versao: v2 }), 409);
  await t.fluxo.abrirExecucao(id, t.u.gilmar, { versao: v2, confirmar: true });
  await recusa(t.fluxo.devolver(nova.id, t.u.laura, { versao: 1, para: 'contrato', motivo: 'teste' }), 409);
});

test('devolução exige motivo e etapa permitida, e reinicia o prazo', async () => {
  const t = await montar();
  const id = await t.ate('correcao');
  const v = (await t.caso(id)).versao;
  await recusa(t.fluxo.devolver(id, t.u.paulo_filho, { versao: v, para: 'minuta', motivo: '  ' }), 400, /motivo/);
  await recusa(t.fluxo.devolver(id, t.u.paulo_filho, { versao: v, para: 'ativo', motivo: 'x' }), 409);
  t.irPara('2026-03-10');
  await t.fluxo.devolver(id, t.u.paulo_filho, { versao: v, para: 'minuta', motivo: 'Falta qualificação' });
  const c = await t.caso(id);
  assert.equal(c.responsavelId, 'carlos');
  assert.equal(c.motivoDevolucao, 'Falta qualificação');
  assert.equal(c.prazoEm, '2026-03-13');
  assert.equal(await t.ondeEsta(id), '02- Etapa Carlos');
});

test('substituto não move a pasta nem reinicia o prazo', async () => {
  const t = await montar();
  const id = await t.ate('minuta');
  const antes = await t.caso(id);
  const mov = t.api.movimentos;
  t.irPara('2026-03-04');
  await recusa(t.fluxo.passarSubstituto(id, t.u.luis, { versao: antes.versao }), 403);
  await t.fluxo.passarSubstituto(id, t.u.paulo, { versao: antes.versao });
  const c = await t.caso(id);
  assert.equal(c.responsavelId, 'laura');
  assert.equal(c.prazoEm, antes.prazoEm);
  assert.equal(t.api.movimentos, mov);
});

test('protocolo exige número com formato e dígito corretos', async () => {
  const t = await montar();
  const id = await t.ate('protocolo');
  await recusa(t.concluir(id, { numeroProcesso: '123' }), 400);
  const bom = numeroCNJ(500);
  assert.equal(digitoProcessoConfere(bom), true);
  const ruim = bom.replace(/^\d/, (d) => String((Number(d) + 1) % 10));
  await recusa(t.concluir(id, { numeroProcesso: ruim }), 400, /dígito/);
  await t.concluir(id, { numeroProcesso: bom.replace(/\D/g, '') });
  assert.equal((await t.caso(id)).numeroProcesso, bom);
});

test('item obrigatório desmarcado impede a conclusão', async () => {
  const t = await montar();
  const { id } = await t.novo();
  await recusa(t.concluir(id, { itens: ['contrato_assinado'] }), 400, /Procuração/);
  await recusa(t.concluir(id, { tipo: undefined }), 400, /tipo/);
});

test('desfazer devolve caso, tarefas e pasta e registra as duas ações', async () => {
  const t = await montar();
  const { id } = await t.novo();
  await t.concluir(id);
  await recusa(t.fluxo.desfazer(id, t.u.carlos), 409);
  await t.fluxo.desfazer(id, t.u.luis);
  assert.equal((await t.caso(id)).etapa, 'contrato');
  assert.equal(await t.ondeEsta(id), '01- Etapa Luis');
  await recusa(t.fluxo.desfazer(id, t.u.luis), 409);
  await t.concluir(id);
  t.avancar(61_000);
  await recusa(t.fluxo.desfazer(id, t.u.luis), 409);
  const h = await t.db.buscar<{ id: string; acao: string }>('historico', 'casoId', id);
  assert.deepEqual(h.map((x) => x.acao).sort(), ['concluir', 'concluir', 'criar', 'desfazer']);
});

// ------------------------------------------------------------ Documentos e prazos

test('faltam documentos pausa o prazo, cria a tarefa do Carlos e retoma de onde parou', async () => {
  const t = await montar();
  const id = await t.ate('protocolo'); // prazo: 2 dias úteis, vence quarta 04/03
  t.irPara('2026-03-03');
  await t.fluxo.faltamDocumentos(id, t.u.gilmar, { versao: (await t.caso(id)).versao, descricao: 'comprovante' });
  const pausado = await t.caso(id);
  assert.equal(pausado.pausado, true);
  assert.equal(pausado.prazoRestante, 1);
  await recusa(t.concluir(id), 409, /pausado/);
  const [cobrar] = await t.abertas(id);
  assert.equal(cobrar.responsavelId, 'carlos');
  t.irPara('2026-03-09');
  await t.fluxo.concluirTarefa(cobrar.id, t.u.carlos, {});
  const c = await t.caso(id);
  assert.equal(c.pausado, false);
  assert.equal(c.prazoEm, '2026-03-10');
});

for (const [urgente, vespera, limite] of [[false, '2026-03-13', '2026-03-16'], [true, '2026-03-04', '2026-03-05']] as const) {
  test(`sem resposta: caso ${urgente ? 'urgente em 3' : 'normal em 10'} dias úteis vai para Pendentes`, async () => {
    const t = await montar();
    const { id } = await t.novo({ urgente });
    await t.fluxo.faltamDocumentos(id, t.u.luis, { versao: 1, descricao: 'CPF' });
    t.irPara(vespera);
    await t.fluxo.rotinaDePrazos();
    assert.equal((await t.caso(id)).etapa, 'contrato');
    t.irPara(limite);
    await t.fluxo.rotinaDePrazos();
    await t.fluxo.rotinaDePrazos(); // repetir não duplica
    assert.equal((await t.caso(id)).etapa, 'pendente_documentacao');
    assert.equal(await t.ondeEsta(id), 'Pendentes Documentação');
    const abertas = await t.abertas(id);
    assert.deepEqual(abertas.map((x) => `${x.tipo}:${x.responsavelId}`).sort(), [
      'aviso_caso_parado:paulo', 'cobrar_documentos:carlos', 'decidir_sem_resposta:gilmar',
    ]);
    await t.fluxo.concluirTarefa(abertas.find((x) => x.tipo === 'cobrar_documentos')!.id, t.u.carlos, {});
    const c = await t.caso(id);
    assert.equal(c.etapa, 'contrato');
    assert.equal(c.responsavelId, 'luis');
    assert.equal((await t.abertas(id)).length, 0);
    assert.equal(await t.ondeEsta(id), '01- Etapa Luis');
  });
}

test('urgência marcada com o caso pausado encurta a espera pelo documento, e desmarcar devolve', async () => {
  const t = await montar();
  const { id } = await t.novo();
  await t.fluxo.faltamDocumentos(id, t.u.luis, { versao: 1, descricao: 'CPF' });
  const doc = async () => (await t.db.buscar<DocumentoPendente>('documentosPendentes', 'casoId', id))[0];
  assert.equal((await doc()).limiteEm, '2026-03-16');
  await t.fluxo.marcarUrgencia(id, t.u.luis, { versao: (await t.caso(id)).versao, urgente: true });
  assert.equal((await doc()).limiteEm, '2026-03-05');
  assert.equal((await t.caso(id)).prazoRestante, 1);
  t.irPara('2026-03-05');
  await t.fluxo.rotinaDePrazos();
  assert.equal((await t.caso(id)).etapa, 'pendente_documentacao');

  const outro = (await t.novo({ urgente: true })).id;
  await t.fluxo.faltamDocumentos(outro, t.u.luis, { versao: 1, descricao: 'CPF' });
  await t.fluxo.marcarUrgencia(outro, t.u.luis, { versao: (await t.caso(outro)).versao, urgente: false });
  const [d] = await t.db.buscar<DocumentoPendente>('documentosPendentes', 'casoId', outro);
  assert.equal(d.limiteEm, somarDiasUteis('2026-03-05', 10, CONFIG_PADRAO.feriados));
});

test('regras: destinatários e prazos mudam, e o histórico diz o que mudou', async () => {
  const t = await montar();
  await recusa(t.fluxo.salvarConfig(t.u.luis, { prazoUrgente: 2 }), 403);
  const c = await t.fluxo.salvarConfig(t.u.gilmar, { prazoUrgente: 2, cobraDocumentos: 'laura', avisaCasoParado: 'luis', recebeDecisao: 'ninguem' });
  assert.deepEqual([c.prazoUrgente, c.cobraDocumentos, c.avisaCasoParado, c.recebeDecisao], [2, 'laura', 'luis', CONFIG_PADRAO.recebeDecisao]);
  const { id } = await t.novo({ urgente: true });
  assert.equal((await t.caso(id)).prazoEm, '2026-03-04');
  await t.fluxo.faltamDocumentos(id, t.u.luis, { versao: 1, descricao: 'CPF' });
  assert.equal((await t.abertas(id))[0].responsavelId, 'laura');
  const h = await t.db.buscar<{ id: string; texto: string }>('historico', 'acao', 'configuracao');
  assert.match(h[0].texto, /prazo urgente; quem cobra documentos; quem avalia caso parado/);
});

test('nome da pasta muda no Drive e na configuração juntos; falha não muda nenhum', async () => {
  const t = await montar();
  const { id } = await t.novo();
  const pastas = () => t.fluxo.config().then((c) => c.pastas);
  await t.fluxo.salvarConfig(t.u.gilmar, { pastas: { contrato: '01- Contratos' } });
  assert.equal(await t.ondeEsta(id), '01- Contratos');
  assert.deepEqual((await t.fluxo.verificarPastas()).divergencias, []);
  await t.concluir(id);
  assert.equal(await t.ondeEsta(id), CONFIG_PADRAO.pastas.minuta);

  // Nome de outra etapa: duas etapas não dividem a mesma pasta.
  await recusa(t.fluxo.salvarConfig(t.u.gilmar, { pastas: { contrato: CONFIG_PADRAO.pastas.minuta } }), 400, /nome próprio/);
  const doDrive = async () => [...t.api.pastas.values()].map((p) => p.nome);
  for (const falha of ['antes', 'depois'] as const) {
    t.api.falhar = falha;
    await recusa(t.fluxo.salvarConfig(t.u.gilmar, { pastas: { emenda: 'Emendas 2', contrato: 'Outra' } }), 502, /Drive/);
    assert.equal((await pastas()).contrato, '01- Contratos', falha);
    assert.ok((await doDrive()).includes('01- Contratos') && !(await doDrive()).includes('Outra') && !(await doDrive()).includes('Emendas 2'), falha);
  }
});

test('histórico: o motor só acrescenta, e nenhum registro muda depois', async () => {
  const t = await montar();
  const id = await t.ate('protocolo');
  const antes = await t.db.buscar<{ id: string }>('historico', 'casoId', id);
  const foto = new Map(antes.map((h) => [h.id, JSON.stringify(h)]));
  await t.concluir(id);
  await t.fluxo.marcarUrgencia(id, t.u.gilmar, { versao: (await t.caso(id)).versao, urgente: true }).catch(() => undefined);
  const depois = await t.db.buscar<{ id: string }>('historico', 'casoId', id);
  assert.ok(depois.length > antes.length);
  for (const [k, v] of foto) assert.equal(JSON.stringify(depois.find((h) => h.id === k)), v);
});

test('decisão do Gilmar: insistir, seguir e encerrar', async () => {
  const t = await montar();
  const { id } = await t.novo();
  await t.fluxo.faltamDocumentos(id, t.u.luis, { versao: 1, descricao: 'CPF' });
  t.irPara('2026-03-16');
  await t.fluxo.rotinaDePrazos();
  const decidir = async () => (await t.abertas(id)).find((x) => x.tipo === 'decidir_sem_resposta')!;
  await recusa(t.fluxo.decidir((await decidir()).id, t.u.paulo, 'insistir'), 403);
  await t.fluxo.decidir((await decidir()).id, t.u.gilmar, 'insistir');
  assert.equal(await decidir(), undefined);
  const [doc] = await t.db.buscar<DocumentoPendente>('documentosPendentes', 'casoId', id);
  assert.equal(doc.limiteEm, somarDiasUteis('2026-03-16', 10, CONFIG_PADRAO.feriados));
  t.irPara(doc.limiteEm);
  await t.fluxo.rotinaDePrazos();
  assert.equal((await t.abertas(id)).filter((x) => x.tipo === 'aviso_caso_parado').length, 1);
  await t.fluxo.decidir((await decidir()).id, t.u.gilmar, 'seguir');
  assert.equal((await t.caso(id)).etapa, 'contrato');
  assert.equal((await t.abertas(id)).length, 0);
  await t.fluxo.desfazer(id, t.u.gilmar);
  assert.equal((await t.abertas(id)).length, 3);
  await t.fluxo.decidir((await decidir()).id, t.u.gilmar, 'encerrar');
  assert.equal(await t.ondeEsta(id), 'ZZ - Encerrados');
});

test('fim de semana e feriado não contam', () => {
  assert.equal(somarDiasUteis('2026-04-02', 1, []), '2026-04-06'); // Sexta-Feira Santa
  assert.equal(somarDiasUteis('2026-02-13', 2, CONFIG_PADRAO.feriados), '2026-02-19'); // Carnaval
  assert.equal(diasDeAtraso({ prazoEm: '2026-03-06' }, '2026-03-08', []), 0);
  assert.equal(diasDeAtraso({ prazoEm: '2026-03-06' }, '2026-03-09', []), 1);
});

test('urgência dá um dia por etapa e só vale para contrato e execução', async () => {
  const t = await montar();
  const { id } = await t.novo();
  await t.fluxo.marcarUrgencia(id, t.u.luis, { versao: 1, urgente: true });
  assert.equal((await t.caso(id)).prazoEm, '2026-03-03');
  await t.concluir(id);
  assert.equal((await t.caso(id)).prazoEm, '2026-03-03');
  await recusa(t.fluxo.marcarUrgencia(id, t.u.carlos, { versao: 3, urgente: false }), 409);
});

// -------------------------------------------------------------- Publicações

const publicar = (t: Awaited<ReturnType<typeof montar>>, numero: string, teor: string, idFonte?: string) =>
  t.fluxo.receberPublicacao({ numeroProcesso: numero, tribunal: 'TJDFT', dataDisponibilizacao: '2026-03-02', teor, fonte: 'djen', idFonte });

test('decisão com alimentos e audiência gera tarefa para o Gilmar e para a Laura', async () => {
  const t = await montar();
  const id = await t.ate('ativo');
  const p = (await publicar(t, (await t.caso(id)).numeroProcesso!, 'Fixo alimentos e designo audiência.', '1')) as Publicacao;
  assert.equal(p.situacao, 'nova');
  assert.equal(p.casoId, id);
  await recusa(t.fluxo.distribuir(p.id, t.u.luis, { tipos: ['decisao'] }), 403);
  await t.fluxo.distribuir(p.id, t.u.gilmar, { tipos: ['decisao', 'audiencia'] });
  assert.deepEqual((await t.abertas(id)).map((x) => `${x.tipo}:${x.responsavelId}`).sort(), ['audiencia:laura', 'decisao:gilmar']);
  assert.equal((await t.caso(id)).etapa, 'ativo');
  await recusa(t.fluxo.distribuir(p.id, t.u.gilmar, { tipos: ['decisao'] }), 409);
});

test('publicação sem cadastro ou sem teor fica na fila; repetida entra uma vez', async () => {
  const t = await montar();
  const n = numeroCNJ(900);
  const p = (await publicar(t, n, 'Intime-se a parte autora para emendar.', 'x')) as Publicacao;
  assert.equal(p.situacao, 'sem_cadastro');
  assert.equal(await publicar(t, n, 'Intime-se a parte autora para emendar.', 'x'), null);
  await publicar(t, n, 'Mesmo teor sem identificador.');
  assert.equal(await publicar(t, n, 'Mesmo  teor sem identificador.'), null);
  await recusa(t.fluxo.distribuir(p.id, t.u.gilmar, { tipos: ['outro'] }), 409, /Vincule/);
  const { id } = await t.novo();
  await t.fluxo.vincularPublicacao(p.id, t.u.gilmar, id);
  assert.equal((await t.caso(id)).numeroProcesso, n);
  assert.equal((await t.db.ler<Publicacao>('publicacoes', p.id))?.situacao, 'nao_classificada');
  const s = (await publicar(t, n, 'Processo em segredo de justiça', 'y')) as Publicacao;
  assert.equal(s.situacao, 'sem_teor');
  assert.equal((await t.fluxo.listas()).publicacoes.length, 3);
});

test('emenda exige prazo legal; duas emendas só liberam a volta quando ambas terminam', async () => {
  const t = await montar();
  const id = await t.ate('ativo');
  const n = (await t.caso(id)).numeroProcesso!;
  const a = (await publicar(t, n, 'Emende a inicial. Primeira.', 'a')) as Publicacao;
  const b = (await publicar(t, n, 'Emende a inicial. Segunda.', 'b')) as Publicacao;
  await recusa(t.fluxo.distribuir(a.id, t.u.gilmar, { tipos: ['emenda'] }), 400, /prazo legal/);
  await t.fluxo.distribuir(a.id, t.u.gilmar, { tipos: ['emenda'], prazoLegal: '2026-03-25' });
  assert.equal((await t.caso(id)).prazoEm, '2026-03-09'); // interno vence antes
  assert.equal(await t.ondeEsta(id), 'Emendas');
  await t.fluxo.distribuir(b.id, t.u.gilmar, { tipos: ['emenda'], prazoLegal: '2026-03-04' });
  assert.equal((await t.caso(id)).prazoEm, '2026-03-04'); // legal vence antes
  const [t1, t2] = await t.abertas(id);
  await recusa(t.fluxo.concluirTarefa(t1.id, t.u.cleide, {}), 400);
  await t.fluxo.concluirTarefa(t1.id, t.u.cleide, { itens: ['emenda_protocolada'] });
  assert.equal((await t.caso(id)).etapa, 'emenda');
  await t.fluxo.concluirTarefa(t2.id, t.u.cleide, { itens: ['emenda_protocolada'] });
  assert.equal((await t.caso(id)).etapa, 'ativo');
  assert.equal(await t.ondeEsta(id), 'Protocolados / Processo Ativo');
});

test('sem o Claude a publicação vira não classificada e continua distribuível', async () => {
  const t = await montar();
  const id = await t.ate('ativo');
  const p = (await publicar(t, (await t.caso(id)).numeroProcesso!, 'Texto ambíguo do juízo.', 'z')) as Publicacao;
  await t.fluxo.sugerir(p.id, null);
  assert.equal((await t.db.ler<Publicacao>('publicacoes', p.id))?.situacao, 'nao_classificada');
  await t.fluxo.distribuir(p.id, t.u.gilmar, { tipos: ['outro'], outroResponsavelId: 'luis', providencia: 'Ler' });
  assert.equal((await t.abertas(id))[0].responsavelId, 'luis');
});

test('emenda perto do prazo legal avisa Cleide e Gilmar uma vez por dia', async () => {
  const t = await montar();
  const id = await t.ate('ativo');
  const p = (await publicar(t, (await t.caso(id)).numeroProcesso!, 'Emende a petição inicial.', 'q')) as Publicacao;
  await t.fluxo.distribuir(p.id, t.u.gilmar, { tipos: ['emenda'], prazoLegal: '2026-03-05' });
  await t.fluxo.rotinaDePrazos();
  await t.fluxo.rotinaDePrazos();
  const avisos = (await t.db.listar<{ id: string; usuarioId: string; texto: string }>('avisos')).filter((a) => a.texto.includes('Prazo legal'));
  assert.deepEqual(avisos.map((a) => a.usuarioId).sort(), ['cleide', 'gilmar']);
});

// ------------------------------------------------------------------- Falhas

test('Drive falhou: caso não muda; se moveu apesar do erro, vale', async () => {
  const t = await montar();
  const { id } = await t.novo();
  t.api.falhar = 'antes';
  await recusa(t.concluir(id), 502, /Drive/);
  let c = await t.caso(id);
  assert.equal(c.etapa, 'contrato');
  assert.equal(c.operacaoId, null);
  assert.equal((await t.db.buscar('operacoesDrive', 'situacao', 'falhou')).length, 1);
  t.api.falhar = 'depois';
  await t.concluir(id);
  c = await t.caso(id);
  assert.equal(c.etapa, 'minuta');
  assert.equal(await t.ondeEsta(id), '02- Etapa Carlos');
});

test('banco falhou depois do Drive: a pasta volta', { skip: semFalhaSimulada }, async () => {
  const t = await montar();
  const { id } = await t.novo();
  (t.db as ArmazemMemoria).falharQuando = (e) => e.some((x) => x.col === 'historico');
  await recusa(t.concluir(id), 500, /voltou/);
  const c = await t.caso(id);
  assert.equal(c.etapa, 'contrato');
  assert.equal(c.operacaoId, null);
  assert.equal(await t.ondeEsta(id), '01- Etapa Luis');
  await t.concluir(id);
  assert.equal((await t.caso(id)).etapa, 'minuta');
});

test('dois cliques geram uma única mudança', async () => {
  const t = await montar();
  const { id } = await t.novo();
  const mov = t.api.movimentos;
  const r = await Promise.allSettled([t.concluir(id), t.concluir(id)]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(t.api.movimentos, mov + 1);
  const dupla = { chave: 'mesma-chave-1', cliente: 'Cliente Duplo' };
  const r2 = await Promise.allSettled([t.fluxo.criarCaso(t.u.luis, dupla), t.fluxo.criarCaso(t.u.luis, dupla)]);
  assert.equal(r2.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal([...t.api.pastas.values()].filter((p) => p.nome === 'Cliente Duplo').length, 1);
});

test('criação que falha no banco reaproveita a pasta na nova tentativa', { skip: semFalhaSimulada }, async () => {
  const t = await montar();
  const p = { chave: 'chave-refeita', cliente: 'Cliente Refeito' };
  (t.db as ArmazemMemoria).falharQuando = (e) => e.some((x) => x.col === 'casos');
  await assert.rejects(t.fluxo.criarCaso(t.u.luis, p));
  await t.fluxo.criarCaso(t.u.luis, p);
  assert.equal([...t.api.pastas.values()].filter((x) => x.nome === 'Cliente Refeito').length, 1);
});

test('servidor morto no meio da mudança: a trava expira e a pasta volta', async () => {
  const t = await montar();
  const { id } = await t.novo();
  const c = await t.caso(id);
  await t.fluxo.pastas!.mover(c.pastaDriveId!, CONFIG_PADRAO.pastas.minuta);
  await t.db.transacao(async (tx) => tx.gravar('casos', { ...c, operacaoId: 'orfa', operacaoEm: t.fluxo.agoraISO() }));
  await recusa(t.concluir(id), 409);
  t.avancar(5 * 60_000);
  await t.concluir(id);
  assert.equal((await t.caso(id)).etapa, 'minuta');
  assert.equal(await t.ondeEsta(id), '02- Etapa Carlos');
});

test('versão antiga é recusada', async () => {
  const t = await montar();
  const { id } = await t.novo();
  await t.fluxo.editar(id, t.u.gilmar, { versao: 1, notas: 'nova' });
  await recusa(t.fluxo.editar(id, t.u.luis, { versao: 1, notas: 'velha' }), 409, /Recarregue/);
});

test('pasta movida à mão gera alerta e só é corrigida a pedido', async () => {
  const t = await montar();
  const { id } = await t.novo();
  const c = await t.caso(id);
  await t.fluxo.pastas!.mover(c.pastaDriveId!, 'Emendas');
  const v = await t.fluxo.verificarPastas();
  assert.deepEqual(v.divergencias.map((d) => [d.esperada, d.atual]), [['01- Etapa Luis', 'Emendas']]);
  assert.equal(await t.ondeEsta(id), 'Emendas');
  await recusa(t.fluxo.corrigirPasta(id, t.u.luis), 403);
  await t.fluxo.corrigirPasta(id, t.u.gilmar);
  assert.equal(await t.ondeEsta(id), '01- Etapa Luis');
});

test('servidor recusa pasta fora da raiz', async () => {
  const t = await montar();
  const alheia = t.api.adicionar('Cliente alheio', t.fora);
  await recusa(t.novo({ pastaDriveId: alheia }), 400, /fora/);
  const { id } = await t.novo();
  t.api.pastas.get((await t.caso(id)).pastaDriveId!)!.paiId = t.fora;
  await recusa(t.concluir(id), 502, /fora/);
});

test('painel funciona sem Drive conectado', async () => {
  const t = await montar(false);
  const id = await t.ate('ativo');
  assert.equal((await t.caso(id)).pastaDriveId ?? null, null);
});

// ------------------------------------------------------------------ Migração

test('migração lista sem gravar, separa avisos, aponta repetidos e respeita a aprovação', async () => {
  const t = await montar();
  const filha = async (nome: string, pasta: string) => t.api.adicionar(nome, await t.fluxo.pastas!.idDaPasta(pasta));
  const a = await filha('Maria Teste - falta CPF', '02- Etapa Carlos');
  await filha('Maria Teste', 'Protocolados / Processo Ativo');
  const linhas = await t.fluxo.simularMigracao(t.u.gilmar);
  assert.equal((await t.db.listar('casos')).length, 0);
  const l = linhas.find((x) => x.pastaDriveId === a)!;
  assert.equal(l.cliente, 'Maria Teste');
  assert.deepEqual(l.avisos, ['falta CPF']);
  assert.equal(l.etapaSugerida, 'minuta');
  assert.ok(linhas.every((x) => x.alertas.includes('Cliente repetido.')));
  assert.ok(linhas.some((x) => x.alertas.includes('Processo ativo sem número.')));
  await recusa(t.fluxo.simularMigracao(t.u.luis), 403);
  const linha = { pastaDriveId: a, cliente: 'Maria Teste', etapa: 'minuta', avisos: l.avisos };
  assert.deepEqual(await t.fluxo.aplicarMigracao(t.u.gilmar, [linha]), { criados: 1, ligados: 0, ignorados: 0 });
  assert.deepEqual(await t.fluxo.aplicarMigracao(t.u.gilmar, [linha]), { criados: 0, ligados: 0, ignorados: 1 });
});

test('estrutura: renomeia as antigas, cria as que faltam e só executa quando mandam', async () => {
  const api = new ApiDriveFalsa();
  const raiz = api.adicionar('Raiz', null);
  for (const n of ['01- Etapa Luis', '02- Etapa Carlos', '03- Etapa Gilmar/Paulo Henrique Filho', '04- Emendas / Protocolos', '05- Execução', 'Protocolados / Processo Ativo', 'Necessitando Documentos', 'ZZ - Encerrados']) api.adicionar(n, raiz);
  const g = new GerenteDePastas(api, raiz);
  const plano = await g.prepararEstrutura(CONFIG_PADRAO.pastas, false);
  assert.deepEqual(plano.map((p) => `${p.acao}:${p.para}`).sort(), [
    'criar:04- Etapa Gilmar', 'renomear:03- Etapa Paulo Filho', 'renomear:Emendas', 'renomear:Pendentes Documentação',
  ]);
  assert.equal((await api.filhas(raiz)).length, 8);
  await g.prepararEstrutura(CONFIG_PADRAO.pastas, true);
  assert.deepEqual(await g.prepararEstrutura(CONFIG_PADRAO.pastas, true), []);
  assert.equal((await api.filhas(raiz)).length, 9);
});

test('separa avisos escritos no nome da pasta', () => {
  assert.deepEqual(separarAvisos('Ana Souza corrigida'), { cliente: 'Ana Souza', avisos: ['corrigida'] });
  assert.deepEqual(separarAvisos('Carlos Silva (devolvido)'), { cliente: 'Carlos Silva', avisos: ['devolvido'] });
  assert.deepEqual(separarAvisos('Laura Lima'), { cliente: 'Laura Lima', avisos: [] });
});

test('cobrança de honorários: uma tarefa por cliente por mês', async () => {
  const t = await montar();
  const x = [{ clienteId: 'c1', cliente: 'Cliente Um', resumo: '2 parcelas vencidas' }];
  assert.equal(await t.fluxo.tarefasDeCobranca(x), 1);
  assert.equal(await t.fluxo.tarefasDeCobranca(x), 0);
  const [tar] = await t.db.listar<Tarefa>('tarefas');
  await t.fluxo.concluirTarefa(tar.id, t.u.paulo, { registro: 'Paga dia 10' });
  assert.equal((await t.db.ler<Tarefa>('tarefas', tar.id))?.situacao, 'concluida');
});
