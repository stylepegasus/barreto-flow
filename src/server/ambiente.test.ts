import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EQUIPE_INICIAL, type Usuario } from '../flow/dominio.ts';
import { ambienteDeTeste } from './ambiente.ts';
import { ArmazemMemoria } from './armazem.ts';
import { leitorDeContratosDemo } from './demo.ts';
import { criarPainel } from './painel.ts';
import { ambienteTesteDe } from './roteiro.ts';

const CERTO = {
  AMBIENTE_TESTE: 'true',
  PAINEL_ENABLED: 'true',
  K_SERVICE: 'barreto-flow-teste',
  NODE_ENV: 'production',
  FIRESTORE_DATABASE_ID: 'barreto-flow-teste',
  TEAM_EMAILS: 'gilmar=g@x.com;luis=l@x.com',
};

test('teste só liga com AMBIENTE_TESTE e no lugar certo', () => {
  assert.equal(ambienteDeTeste({}), false);
  assert.equal(ambienteDeTeste({ ...CERTO, AMBIENTE_TESTE: '1' }), false);
  assert.equal(ambienteDeTeste(CERTO), true);
  assert.throws(() => ambienteDeTeste({ ...CERTO, K_SERVICE: 'barreto-flow-git' }), /nome do serviço/);
  assert.throws(() => ambienteDeTeste({ ...CERTO, FIRESTORE_DATABASE_ID: 'barreto-flow' }), /FIRESTORE_DATABASE_ID/);
  assert.throws(() => ambienteDeTeste({ ...CERTO, FIRESTORE_DATABASE_ID: undefined }), /FIRESTORE_DATABASE_ID/);
  assert.throws(() => ambienteDeTeste({ ...CERTO, PAINEL_ENABLED: 'false' }), /PAINEL_ENABLED/);
});

test('modo de teste nasce desligado e o script só alcança o ambiente de teste', () => {
  assert.match(readFileSync('.env.example', 'utf8'), /^AMBIENTE_TESTE="false"$/m);
  const script = readFileSync('scripts/ambiente-teste.sh', 'utf8');
  assert.match(script, /^readonly SERVICO=barreto-flow-teste BANCO=barreto-flow-teste NOME_CONTA=flow-teste$/m);
  assert.doesNotMatch(script, /barreto-flow-git/);
});

test('teste recusa dado real e integração ligada, sem mostrar o valor', () => {
  for (const n of ['PROCESSOS_SHEET_ID', 'GOOGLE_SPREADSHEET_ID', 'APPS_SCRIPT_URL', 'ZAPSIGN_API_TOKEN', 'GEMINI_API_KEY']) {
    assert.throws(
      () => ambienteDeTeste({ ...CERTO, [n]: 'valor-secreto' }),
      (e: Error) => e.message.includes(n) && !e.message.includes('valor-secreto')
    );
  }
  for (const n of ['FLOW_DRIVE_ENABLED', 'DJEN_ENABLED', 'EMAIL_RESUMO', 'COBRANCA_TAREFAS', 'PAINEL_DEMO']) {
    assert.throws(() => ambienteDeTeste({ ...CERTO, [n]: 'true' }), new RegExp(n));
  }
});

test('produção com o painel ligado não recebe caso fictício', async () => {
  const db = new ArmazemMemoria();
  const painel = (await criarPainel({ env: { ...CERTO, AMBIENTE_TESTE: undefined, K_SERVICE: 'barreto-flow-git' }, projectId: 'x', db }))!;
  await painel.preparar();
  assert.equal(painel.teste, false);
  assert.equal((await db.listar('casos')).length, 0);
  assert.equal((await db.listar('publicacoes')).length, 0);
});

test('teste carrega os casos uma vez e guarda o que a equipe fez', async () => {
  const db = new ArmazemMemoria();
  const abrir = async () => {
    const p = (await criarPainel({ env: CERTO, projectId: 'x', db }))!;
    await p.preparar();
    return p;
  };
  const painel = await abrir();
  assert.equal(painel.teste, true);
  assert.equal(painel.fluxo.pastas, null);
  assert.equal(painel.rotina.fonte, null);
  assert.equal((await painel.fluxo.usuarioPorEmail('g@x.com'))?.id, 'gilmar');
  const antes = await db.listar('casos');
  assert.equal(antes.length, 14);
  await abrir();
  assert.deepEqual(await db.listar('casos'), antes);
});

test('carga interrompida não deixa o teste pela metade', async () => {
  const db = new ArmazemMemoria();
  const original = db.transacao.bind(db);
  let recusar = true;
  db.transacao = (fn) =>
    original(async (tx) => {
      const r = await fn(tx);
      if (recusar && (await db.listar('usuarios')).length === EQUIPE_INICIAL.length) throw new Error('sem permissão ainda');
      return r;
    });
  const painel = (await criarPainel({ env: CERTO, projectId: 'x', db }))!;
  await assert.rejects(painel.preparar(), /sem permissão/);
  assert.equal((await db.listar('casos')).length, 0);
  recusar = false;
  await painel.preparar();
  assert.equal((await db.listar('casos')).length, 14);
  assert.equal((await db.listar('publicacoes')).length, 3);
});

test('roteiro: cada caso citado existe e está com quem vai mexer nele', async () => {
  const db = new ArmazemMemoria();
  const painel = (await criarPainel({ env: CERTO, projectId: 'x', db }))!;
  await painel.preparar();
  const casos = await painel.fluxo.listas().then((l) => l.casos);
  const quem = (id: string) => ({ ...EQUIPE_INICIAL.find((u) => u.id === id)!, email: '' }) as Usuario;
  const gilmar = ambienteTesteDe(quem('gilmar'));
  assert.deepEqual(gilmar.roteiro.map((r) => r.id)[0], 'gilmar');
  assert.equal(gilmar.roteiro.length, 7);
  assert.ok(gilmar.roteiro.every((r) => r.passos.length));
  // Quem só tem as próprias tarefas não recebe o roteiro dos outros.
  assert.deepEqual(ambienteTesteDe(quem('laura')).roteiro.map((r) => r.id), ['laura']);
  const citados = new Set(gilmar.roteiro.flatMap((r) => r.passos.join(' ').match(/\p{Lu}\p{L}+ Exemplo/gu) ?? []));
  citados.delete('Vitória Exemplo'); // é o caso que o Luis abre
  // Contrato assinado citado precisa estar mesmo na fila de quem abre o caso.
  const luis = (await painel.fluxo.usuarios()).find((u) => u.id === 'luis')!;
  const fila = await painel.fluxo.contratosParaAbrir(luis, (await leitorDeContratosDemo()()).contratos);
  assert.ok(fila.some((c) => c.cliente === 'Olívia Exemplo'));
  for (const nome of citados) assert.ok([...casos, ...fila].some((c) => c.cliente === nome), nome);
  // Passos sem "Depois do" já precisam achar o cartão na fila da pessoa.
  for (const r of gilmar.roteiro) {
    for (const passo of r.passos.filter((x) => !x.startsWith('Depois do') && /No cartão de|no cartão de/.test(x))) {
      const nome = passo.match(/\p{Lu}\p{L}+ Exemplo/u)![0];
      if (nome === 'Vitória Exemplo') continue;
      assert.equal(casos.find((c) => c.cliente === nome)?.responsavelId, r.id, `${r.id}: ${nome}`);
    }
  }
});
