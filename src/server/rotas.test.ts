/** Permissões conferidas pelo servidor, com login assinado de verdade (chave de teste). */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import type { Caso, Publicacao, Tarefa, Usuario } from '../flow/dominio.ts';
import { indicadoresSemanais } from '../flow/indicadores.ts';
import { criarVerificadorDeAcesso, lerTeamEmails } from './acesso.ts';
import { ArmazemMemoria } from './armazem.ts';
import { leitorDeContratosDemo, popularDemo } from './demo.ts';
import { ApiDriveFalsa, GerenteDePastas } from './drive.ts';
import { Fluxo } from './fluxo.ts';
import { chamadaDoAgendador, criarPainel, demoPermitida } from './painel.ts';
import { lerRespostaDJEN, validarSugestao } from './publicacoes.ts';
import { criarRotas } from './rotas.ts';
import { Rotina } from './rotina.ts';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString('base64url');
function token(email: string, extra: Record<string, unknown> = {}) {
  const s = Math.floor(Date.now() / 1000);
  const corpo = `${b64({ alg: 'RS256', kid: 'k' })}.${b64({
    iss: 'https://securetoken.google.com/teste', aud: 'teste', sub: 'x', iat: s, exp: s + 3600, email, email_verified: true, ...extra,
  })}`;
  return `Bearer ${corpo}.${crypto.sign('RSA-SHA256', Buffer.from(corpo), privateKey).toString('base64url')}`;
}

async function subir(t: { after: (f: () => void) => void }, op: Partial<ConstructorParameters<typeof Rotina>[0]> = {}) {
  const api = new ApiDriveFalsa();
  const fluxo = new Fluxo({
    db: new ArmazemMemoria(),
    pastas: new GerenteDePastas(api, api.adicionar('Raiz', null)),
    agora: () => new Date('2026-03-02T13:00:00Z'),
  });
  await popularDemo(fluxo);
  const verificar = criarVerificadorDeAcesso({
    projectId: 'teste',
    fluxo,
    certsProvider: async () => ({ k: publicKey.export({ type: 'spki', format: 'pem' }) as string }),
    allowedEmailsEnv: 'antigo@teste.com',
  });
  const rotina = new Rotina({ fluxo, ...op });
  const app = express();
  app.use(express.json());
  app.use(async (req, res, next) => {
    const a = await verificar(req.headers.authorization);
    if (!a.ok) return void res.status(a.status).json({ error: a.error });
    res.locals.usuario = a.usuario;
    next();
  });
  app.use('/api/flow', criarRotas({ fluxo, rotina, versaoApp: 'v1', contratos: leitorDeContratosDemo(() => new Date('2026-03-02T13:00:00Z')) }));
  const srv = app.listen(0);
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/flow`;
  const chamar = async (quem: string, caminho: string, corpo?: unknown, metodo = corpo ? 'POST' : 'GET') => {
    const res = await fetch(base + caminho, {
      method: metodo,
      headers: { Authorization: quem.includes('@') ? token(quem) : token(`${quem}@demo.local`), 'Content-Type': 'application/json' },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    });
    return { status: res.status, corpo: (await res.json().catch(() => null)) as any };
  };
  return { fluxo, rotina, chamar, base, api, verificar };
}

test('e-mail fora da lista, token falso e usuário bloqueado não veem nada', async (t) => {
  const s = await subir(t);
  assert.equal((await s.chamar('estranho@gmail.com', '/painel')).status, 403);
  assert.equal((await s.chamar('antigo@teste.com', '/painel')).status, 403);
  assert.equal((await fetch(`${s.base}/painel`)).status, 401);
  assert.equal((await fetch(`${s.base}/painel`, { headers: { Authorization: 'Bearer demo:gilmar' } })).status, 401);
  assert.equal((await s.verificar(token('gilmar@demo.local', { email_verified: false }))).ok, false);
  // Painel ligado: a lista antiga não abre honorários para quem está fora da equipe.
  const antigo = await s.verificar(token('antigo@teste.com'));
  assert.ok(!antigo.ok && antigo.status === 403);

  assert.equal((await s.chamar('carlos', '/painel')).status, 200);
  await s.chamar('gilmar', '/usuarios/carlos', { email: 'carlos@demo.local', ativo: false }, 'PUT');
  assert.equal((await s.chamar('carlos', '/painel')).status, 403);
});

test('Laura recebe só o que é dela', async (t) => {
  const s = await subir(t);
  const { corpo } = await s.chamar('laura', '/painel');
  assert.ok(corpo.casos.length > 0);
  assert.ok(corpo.casos.every((c: Caso) => c.responsavelId === 'laura' || c.etapa === 'execucao'));
  assert.deepEqual(corpo.publicacoes, []);
  assert.equal(corpo.busca, null);
  assert.equal(corpo.verificacao, null);
  assert.ok(corpo.equipe.every((u: Usuario) => !u.email));
  assert.ok(!corpo.permissoes.includes('honorarios'));
  const alheio = (await s.fluxo.listas()).casos.find((c) => c.etapa === 'minuta')!;
  assert.equal((await s.chamar('laura', `/historico?casoId=${alheio.id}`)).status, 404);
  for (const c of ['/indicadores', '/encerrados', '/migracao', '/drive/estrutura']) {
    assert.equal((await s.chamar('laura', c)).status, 403, c);
  }
  const h = await s.chamar('laura', '/historico');
  assert.ok(h.corpo.itens.every((x: { usuarioId: string }) => x.usuarioId === 'laura'));
});

test('honorários: só Gilmar, Paulo e Luis', async (t) => {
  const s = await subir(t);
  for (const q of ['gilmar', 'paulo', 'luis', 'carlos', 'paulo_filho', 'cleide', 'laura']) {
    const { corpo } = await s.chamar(q, '/painel');
    // Quem não tem a permissão recebe a lista sem ela ou nem abre o painel.
    assert.equal(
      Boolean(corpo.permissoes?.includes('honorarios')),
      ['gilmar', 'paulo', 'luis'].includes(q),
      q
    );
  }
});

test('cada linha da tabela de permissões, pelo endereço', async (t) => {
  const s = await subir(t);
  const { casos } = await s.fluxo.listas();
  const minuta = casos.find((c) => c.etapa === 'minuta' && !c.pausado)!;
  const ativo = casos.find((c) => c.etapa === 'ativo')!;
  const pub = (await s.fluxo.listas()).publicacoes.find((p) => p.casoId)!;
  const equipe = ['carlos', 'paulo_filho', 'cleide', 'laura'];
  const recusados: [string, unknown, string[], string?][] = [
    ['/indicadores', undefined, equipe],
    [`/publicacoes/${pub.id}/distribuir`, { tipos: ['outro'] }, ['paulo', 'luis', ...equipe]],
    ['/publicacoes', { numeroProcesso: 'x' }, ['paulo', 'luis', ...equipe]],
    [`/casos/${minuta.id}/substituto`, { versao: minuta.versao }, ['luis', ...equipe]],
    [`/casos/${ativo.id}/abrir-execucao`, { versao: ativo.versao }, equipe],
    ['/casos', { cliente: 'Teste', chave: 'chave-qualquer' }, equipe],
    ['/config', {}, ['paulo', 'luis', ...equipe], 'PUT'],
    ['/usuarios/laura', { perfil: 'gestor' }, ['paulo', 'luis', ...equipe], 'PUT'],
    ['/migracao', { linhas: [] }, ['paulo', 'luis', ...equipe]],
    ['/drive/estrutura', {}, ['paulo', 'luis', ...equipe]],
  ];
  for (const [caminho, corpo, quem, metodo] of recusados) {
    for (const q of quem) assert.equal((await s.chamar(q, caminho, corpo, metodo)).status, 403, `${q} ${caminho}`);
  }
  assert.equal((await s.chamar('paulo', '/painel')).corpo.publicacoes.length, 0);
  assert.equal((await s.chamar('luis', '/painel')).corpo.publicacoes.length, 3);
  assert.equal((await s.chamar('paulo', `/casos/${minuta.id}/substituto`, { versao: minuta.versao })).status, 200);
  assert.equal((await s.chamar('luis', `/casos/${ativo.id}/abrir-execucao`, { versao: ativo.versao })).status, 200);
  assert.equal((await s.chamar('gilmar', `/publicacoes/${pub.id}/distribuir`, { tipos: ['outro'] })).status, 200);
});

test('contratos: a tela manda o código e o servidor confere no ZapSign', async (t) => {
  const s = await subir(t);
  const fila = (await s.chamar('luis', '/contratos')).corpo;
  assert.equal(fila.configurado, true);
  const [c] = fila.contratos;
  assert.equal((await s.chamar('luis', '/casos', { cliente: 'Inventada Teste', contratoToken: 'nao-existe' })).status, 409);
  const r = await s.chamar('luis', '/casos', { cliente: c.cliente, contratoToken: c.token, contratoAssinadoEm: '2020-01-01' });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.caso.contratoAssinadoEm, c.assinadoEm);
  assert.equal((await s.chamar('gilmar', '/contratos')).corpo.contratos.length, fila.contratos.length - 1);
  assert.equal((await s.chamar('laura', '/contratos')).status, 403);
});

/** Quem pode cada endereço do painel. Rota nova sem linha aqui derruba o teste. */
const GESTAO = ['gilmar', 'paulo', 'luis'];
const TODOS = [...GESTAO, 'carlos', 'paulo_filho', 'cleide', 'laura'];
const MATRIZ: Record<string, { quem: string[]; caso?: string; corpo?: Record<string, unknown> }> = {
  'GET /painel': { quem: TODOS },
  'GET /historico': { quem: TODOS },
  'POST /avisos/lidos': { quem: TODOS },
  'GET /indicadores': { quem: GESTAO },
  'GET /encerrados': { quem: GESTAO },
  'POST /drive/verificar': { quem: GESTAO },
  'POST /casos': { quem: GESTAO },
  'GET /contratos': { quem: GESTAO },
  'POST /contratos/dispensar': { quem: GESTAO },
  'POST /casos/:id/abrir-execucao': { quem: GESTAO, caso: 'ativo' },
  // Só quem está com o caso.
  'POST /casos/:id/concluir': { quem: ['carlos'], caso: 'minuta' },
  'POST /casos/:id/devolver': { quem: ['paulo_filho'], caso: 'correcao' },
  'POST /casos/:id/faltam-documentos': { quem: ['laura'], caso: 'execucao' },
  'POST /casos/:id/urgencia': { quem: ['luis'], caso: 'contrato', corpo: { urgente: true } },
  'POST /casos/:id/preparar': { quem: ['gilmar'], caso: 'protocolo' },
  'POST /casos/:id/editar': { quem: [...GESTAO, 'carlos'], caso: 'minuta' },
  'POST /tarefas/:id/concluir': { quem: ['cleide'] },
  'POST /casos/:id/substituto': { quem: ['gilmar', 'paulo'], caso: 'correcao' },
  // Só o Gilmar.
  'POST /tarefas/:id/decidir': { quem: ['gilmar'] },
  'POST /publicacoes': { quem: ['gilmar'] },
  'POST /publicacoes/buscar': { quem: ['gilmar'] },
  'POST /publicacoes/:id/vincular': { quem: ['gilmar'] },
  'POST /publicacoes/:id/distribuir': { quem: ['gilmar'] },
  'PUT /usuarios/:id': { quem: ['gilmar'] },
  'PUT /config': { quem: ['gilmar'] },
  'POST /casos/:id/pasta': { quem: ['gilmar'], caso: 'ativo' },
  'POST /casos/:id/corrigir-pasta': { quem: ['gilmar'], caso: 'ativo' },
  'GET /drive/estrutura': { quem: ['gilmar'] },
  'POST /drive/estrutura': { quem: ['gilmar'] },
  'GET /migracao': { quem: ['gilmar'] },
  'POST /migracao': { quem: ['gilmar'] },
  'GET /processos/importar': { quem: ['gilmar'] },
  'POST /processos/importar': { quem: ['gilmar'] },
};

test('matriz: sete pessoas em todos os endereços do painel', async (t) => {
  const linhas = criarRotas({ fluxo: null as never, rotina: null as never, versaoApp: '' }).stack
    .filter((l) => l.route)
    .map((l) => `${Object.keys((l.route as unknown as { methods: object }).methods)[0].toUpperCase()} ${l.route!.path}`);
  // Desfazer não tem papel: vale só para quem fez a última ação, por alguns segundos.
  assert.deepEqual(linhas.filter((l) => l !== 'POST /casos/:id/desfazer').sort(), Object.keys(MATRIZ).sort());

  await Promise.all(TODOS.map(async (quem) => {
    const s = await subir(t);
    const nova = (id: string, tipo: Tarefa['tipo'], de: string) => ({ ...s.fluxo.novaTarefa({ agora: s.fluxo.agoraISO() }, null, tipo, de, 'Teste'), id });
    await s.fluxo.db.transacao(async (tx) => {
      tx.gravar('tarefas', nova('tarefa-cleide', 'outro', 'cleide'));
      tx.gravar('tarefas', nova('decisao-gilmar', 'decidir_sem_resposta', 'gilmar'));
    });
    for (const [rota, m] of Object.entries(MATRIZ)) {
      const { casos, publicacoes } = await s.fluxo.listas();
      const titular = (await s.fluxo.config()).responsaveis as Record<string, string>;
      const caso = casos.find((c) => c.etapa === m.caso && !c.pausado && (!titular[c.etapa] || c.responsavelId === titular[c.etapa]));
      assert.ok(!m.caso || caso, `demonstração sem caso em ${m.caso}`);
      const id = caso?.id ?? (rota.includes('/tarefas/') ? (rota.endsWith('decidir') ? 'decisao-gilmar' : 'tarefa-cleide') : rota.includes('/usuarios/') ? 'nova_pessoa' : publicacoes[0].id);
      const [metodo, caminho] = rota.split(' ');
      const r = await s.chamar(quem, caminho.replace(':id', id), metodo === 'GET' ? undefined : { versao: caso?.versao, ...m.corpo }, metodo);
      assert.equal(r.status === 403, !m.quem.includes(quem), `${quem} em ${rota}: ${r.status} ${r.corpo?.error ?? ''}`);
      assert.notEqual(r.status, 500, rota);
    }
  }));
  const s = await subir(t);
  for (const rota of Object.keys(MATRIZ)) {
    const [metodo, caminho] = rota.split(' ');
    const r = await s.chamar('fora@exemplo.com', caminho.replace(':id', 'x'), metodo === 'GET' ? undefined : {}, metodo);
    assert.equal(r.status, 403, `conta de fora em ${rota}`);
  }
});

test('cada um recebe só o seu: tarefas, casos, publicações e e-mails', async (t) => {
  const s = await subir(t);
  const cfg = await s.fluxo.config();
  for (const q of TODOS) {
    const { corpo } = await s.chamar(q, '/painel');
    const tudo = GESTAO.includes(q);
    if (!tudo) {
      assert.ok(corpo.tarefas.every((x: Tarefa) => x.responsavelId === q), q);
      assert.ok(corpo.casos.every((c: Caso) => c.responsavelId === q || (cfg.responsaveis as Record<string, string>)[c.etapa] === q), q);
      assert.deepEqual(corpo.permissoes, ['usarPainel'], q);
      const h = await s.chamar(q, '/historico');
      assert.ok(h.corpo.itens.every((x: { usuarioId: string }) => x.usuarioId === q), q);
    }
    assert.equal(corpo.publicacoes.length > 0, ['gilmar', 'luis'].includes(q), q);
    assert.equal(corpo.equipe.some((u: Usuario) => u.email), q === 'gilmar', q);
  }
});

test('só o Gilmar decide o caso parado; tarefa de um não é concluída por outro', async (t) => {
  const s = await subir(t);
  const c = (await s.fluxo.listas()).casos.find((x) => x.etapa === 'minuta' && !x.pausado)!;
  assert.equal((await s.chamar('carlos', `/casos/${c.id}/faltam-documentos`, { versao: c.versao, descricao: 'CPF' })).status, 200);
  await s.fluxo.db.transacao(async (tx) => {
    const [d] = await tx.buscar<{ id: string; limiteEm: string }>('documentosPendentes', 'casoId', c.id);
    tx.gravar('documentosPendentes', { ...d, limiteEm: '2026-03-01' });
  });
  await s.fluxo.rotinaDePrazos();
  const abertas = async () => (await s.fluxo.db.buscar<Tarefa>('tarefas', 'casoId', c.id)).filter((x) => x.situacao === 'aberta');
  const decidir = (await abertas()).find((x) => x.tipo === 'decidir_sem_resposta')!;
  assert.equal(decidir.responsavelId, 'gilmar');
  for (const q of ['paulo', 'luis', 'carlos', 'paulo_filho', 'cleide', 'laura']) {
    assert.equal((await s.chamar(q, `/tarefas/${decidir.id}/decidir`, { opcao: 'seguir' })).status, 403, q);
  }
  const cobrar = (await abertas()).find((x) => x.tipo === 'cobrar_documentos')!;
  assert.ok([403, 404].includes((await s.chamar('laura', `/tarefas/${cobrar.id}/concluir`, {})).status));
  assert.equal((await s.chamar('gilmar', `/tarefas/${decidir.id}/decidir`, { opcao: 'seguir' })).status, 200);
});

test('histórico não tem endereço para editar nem apagar', async (t) => {
  const s = await subir(t);
  const [h] = (await s.chamar('gilmar', '/historico')).corpo.itens;
  for (const m of ['PUT', 'PATCH', 'DELETE', 'POST']) {
    for (const c of ['/historico', `/historico/${h.id}`]) assert.equal((await s.chamar('gilmar', c, { texto: 'x' }, m)).status, 404, `${m} ${c}`);
  }
  assert.doesNotMatch(readFileSync(new URL('./rotas.ts', import.meta.url), 'utf8'), /\br\.(delete|patch)\(/);
});

test('painel e cobrança nascem desligados, e o Firestore nega tudo ao navegador', async () => {
  const ler = (c: string) => readFileSync(new URL(`../../${c}`, import.meta.url), 'utf8');
  assert.equal(await criarPainel({ env: {}, projectId: 'teste' }), null);
  assert.equal(await criarPainel({ env: { PAINEL_ENABLED: '1' }, projectId: 'teste' }), null);
  assert.match(ler('.env.example'), /^PAINEL_ENABLED="false"$/m);
  assert.match(ler('.env.example'), /^COBRANCA_TAREFAS="false"$/m);
  const regras = ler('firestore.rules').match(/^\s*allow .*$/gm)!.map((l) => l.trim());
  assert.deepEqual(regras, ['allow read, write: if false;']);
  // Publicação só em São Paulo.
  for (const c of ['README.md', 'docs/SAO-PAULO.md', 'docs/PAINEL.md', 'docs/OPERATIONS.md']) assert.doesNotMatch(ler(c), /--region=europe/, c);
});

test('erro do Drive chega à tela em português e avisa Gilmar e Luis', async (t) => {
  const s = await subir(t);
  const c = (await s.fluxo.listas()).casos.find((x) => x.etapa === 'minuta' && !x.pausado)!;
  s.api.falhar = 'antes';
  const r = await s.chamar('carlos', `/casos/${c.id}/concluir`, { versao: c.versao, itens: ['minuta_salva'] });
  assert.equal(r.status, 502);
  assert.match(r.corpo.error, /não foi concluída porque o Drive/);
  for (const q of ['gilmar', 'luis']) {
    assert.ok((await s.chamar(q, '/painel')).corpo.avisos.some((a: { texto: string }) => a.texto.includes('Drive falhou')));
  }
  assert.equal((await s.chamar('carlos', `/casos/${c.id}/concluir`, { itens: ['minuta_salva'] })).status, 400);
});

test('tela sem novidade responde 304', async (t) => {
  const s = await subir(t);
  const h = { Authorization: token('luis@demo.local') };
  const a = await fetch(`${s.base}/painel`, { headers: h });
  const b = await fetch(`${s.base}/painel`, { headers: { ...h, 'If-None-Match': a.headers.get('etag')! } });
  assert.equal(b.status, 304);
});

const bruta = (id: string, teor = 'Emende a parte autora a inicial.') => ({
  idFonte: id, numeroProcesso: '00000000000000000000', tribunal: 'TJDFT', orgao: '', dataDisponibilizacao: '2026-03-02', teor, fonte: 'djen', link: null,
});

test('rotina: busca falha avisa e é refeita; o que deu certo não repete; e-mail só tem números', async (t) => {
  let falha = true;
  const emails: string[] = [];
  const s = await subir(t, {
    fonte: { buscar: async () => { if (falha) throw new Error('fora do ar'); return [bruta('9')]; } },
    enviar: async (_p, assunto, texto) => void emails.push(assunto + texto),
  });
  assert.equal(await s.rotina.pendente(), true);
  const r1 = await s.rotina.executar();
  assert.equal(r1?.partes.publicacoes?.ok, false);
  assert.equal(r1?.partes.prazos?.ok, true);
  assert.ok((await s.chamar('gilmar', '/painel')).corpo.avisos.some((a: { texto: string }) => a.texto.includes('busca de publicações falhou')));
  const n = emails.length;
  assert.ok(n >= 5);
  assert.ok(emails.every((e) => !e.includes('Exemplo')));
  falha = false;
  const r2 = await s.rotina.executar();
  assert.equal(r2?.partes.publicacoes?.ok, true);
  assert.equal(emails.length, n);
  assert.equal(await s.rotina.pendente(), false);
  assert.ok((await s.rotina.situacaoBusca())?.ultimaOk);
});

test('Claude só recebe publicação depois da autorização do gestor; fora do ar, fila manual', async (t) => {
  let chamadas = 0;
  let quebrado = false;
  const s = await subir(t, {
    classificar: async () => {
      chamadas += 1;
      if (quebrado) throw new Error('API fora do ar');
      return { tipos: ['emenda'], trecho: 'Emende', motivo: 'ok' };
    },
  });
  const numero = (await s.fluxo.listas()).casos.find((c) => c.etapa === 'ativo')!.numeroProcesso!;
  const receber = async (id: string) => {
    const p = (await s.fluxo.receberPublicacao({ ...bruta(id), numeroProcesso: numero })) as Publicacao;
    await s.rotina.classificarPendentes();
    return (await s.fluxo.db.ler<Publicacao>('publicacoes', p.id))!;
  };
  assert.equal((await receber('a')).situacao, 'nao_classificada');
  assert.equal(chamadas, 0);
  await s.chamar('gilmar', '/config', { claudeAutorizado: true }, 'PUT');
  assert.deepEqual((await receber('b')).tiposSugeridos, ['emenda']);
  quebrado = true;
  assert.equal((await receber('c')).situacao, 'nao_classificada');
});

test('resposta do Claude é validada', () => {
  const teor = 'Vistos. Fixo os alimentos provisórios em 30%.';
  const ok = { tipos: ['decisao'], confianca: 'alta', trecho: 'fixo os  alimentos', motivo: 'm' };
  assert.deepEqual(validarSugestao(JSON.stringify(ok), teor)?.tipos, ['decisao']);
  for (const ruim of [
    { ...ok, confianca: 'baixa' }, { ...ok, tipos: [] }, { ...ok, tipos: ['sentenca'] }, { ...ok, trecho: 'texto inventado' },
  ]) assert.equal(validarSugestao(JSON.stringify(ruim), teor), null);
  assert.equal(validarSugestao('não é json', teor), null);
});

test('resposta do DJEN: formato estranho é erro, não lista vazia', () => {
  const r = lerRespostaDJEN({ count: 1, items: [{ id: 1, data_disponibilizacao: '02/03/2026', numero_processo: '123', texto: 'x', siglaTribunal: 'TJDFT' }] });
  assert.equal(r.itens[0].dataDisponibilizacao, '2026-03-02');
  assert.throws(() => lerRespostaDJEN({ mensagem: 'erro' }));
  assert.throws(() => lerRespostaDJEN({ items: [{ id: 1 }] }));
});

test('agendador sem configuração ou sem token é recusado; demo nunca liga em produção', async () => {
  assert.equal(await chamadaDoAgendador('Bearer x', {}), false);
  assert.equal(await chamadaDoAgendador('Bearer x', { SCHEDULER_AUDIENCE: 'a', SCHEDULER_SERVICE_ACCOUNT: 'b' }), false);
  assert.equal(demoPermitida({ PAINEL_DEMO: 'true', NODE_ENV: 'production' }), false);
  assert.equal(demoPermitida({ PAINEL_DEMO: 'true', K_SERVICE: 'x' }), false);
  assert.deepEqual(lerTeamEmails('gilmar=A@x.com; laura=l@x.com;carlos='), { gilmar: 'a@x.com', laura: 'l@x.com' });
});

test('indicadores ignoram ação desfeita', () => {
  const h = (acao: string, de: string | null, min: number) => ({
    id: String(min), casoId: 'c', usuarioId: 'u', usuarioNome: 'U', acao, texto: '', de: de as never, diasNaEtapa: 2,
    criadoEm: `2026-03-02T13:${String(min).padStart(2, '0')}:00Z`, chaveUsuario: '',
  });
  const [s] = indicadoresSemanais([h('concluir', 'minuta', 1), h('desfazer', 'correcao', 2), h('concluir', 'minuta', 3), h('devolver', 'correcao', 4)], '2026-03-02');
  assert.equal(s.concluidos.minuta, 1);
  assert.equal(s.tempoMedio.minuta, 2);
  assert.equal(s.percentualDevolvido, 50);
});
