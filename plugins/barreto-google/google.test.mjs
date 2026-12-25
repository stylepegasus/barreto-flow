import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { FERRAMENTAS, criarConsultas, explicarErro, mascarar, validar } from './google.mjs';

/** Google de mentira: responde conforme o trecho da URL e guarda os pedidos. */
function google(respostas) {
  const pedidos = [];
  const buscar = async (url, opcoes) => {
    pedidos.push({ url: String(url), ...opcoes });
    const achado = Object.entries(respostas).find(([trecho]) => String(url).includes(trecho));
    const [status, corpo] = achado?.[1] ?? [200, {}];
    return new Response(JSON.stringify(corpo), { status });
  };
  return { pedidos, consultas: criarConsultas({ buscar, token: async () => 'token-de-teste' }) };
}

test('mascara o que identifica pessoa, processo ou credencial', () => {
  const casos = {
    'erro de maria.silva@exemplo.com.br': 'erro de [e-mail]',
    'CPF 123.456.789-09 e 12345678909': 'CPF [CPF] e [CPF]',
    'CNPJ 12.345.678/0001-90': 'CNPJ [CNPJ]',
    'autos 0001234-56.2026.8.07.0001': 'autos [processo]',
    'autos 00012345620268070001': 'autos [processo]',
    'ligar para (61) 99999-1234': 'ligar para [telefone]',
    'fixo (61) 3333-4444, 61 3333-4444 e +55 61 3333-4444': 'fixo [telefone], [telefone] e [telefone]',
    'Authorization: Bearer abc.def-123': 'Authorization: [credencial]',
    'GET https://site.app/api/x?nome=Maria': 'GET https://site.app/api/x?[...]',
  };
  for (const [entrada, saida] of Object.entries(casos)) assert.equal(mascarar(entrada), saida);
  for (const intacto of ['porta 8080, revisão 00042-abc', 'período 2025-2026', '2026-12-25T04:10:02Z']) {
    assert.equal(mascarar(intacto), intacto);
  }
});

test('valor de variável do serviço nunca sai', async () => {
  const { consultas } = google({
    '/services': [200, { services: [{
      name: 'projects/p/locations/l/services/barreto-flow-git',
      template: { containers: [{ env: [
        { name: 'TEAM_EMAILS', value: 'VALOR-SIGILOSO' },
        { name: 'GEMINI_API_KEY', valueSource: { secretKeyRef: { secret: 's' } } },
      ] }] },
    }] }],
  });
  const saida = await consultas.servicos();
  assert.deepEqual(saida[0].variaveis, ['TEAM_EMAILS (texto)', 'GEMINI_API_KEY (segredo)']);
  assert.ok(!JSON.stringify(saida).includes('VALOR-SIGILOSO'));
});

test('login devolve só os domínios, sem chave de provedor', async () => {
  const { consultas } = google({
    '/config': [200, { authorizedDomains: ['a.app'], signIn: { hashConfig: { signerKey: 'SIGILO' } } }],
  });
  assert.deepEqual(await consultas.login(), { dominios_autorizados: ['a.app'] });
});

test('nenhuma consulta escreve nem abre documento, segredo ou usuário', async () => {
  const { consultas, pedidos } = google({
    '/releases': [200, { releases: [{ name: 'projects/p/releases/cloud.firestore', rulesetName: 'projects/p/rulesets/1' }] }],
  });
  await consultas.conexao();
  assert.ok(pedidos.length >= 9);
  for (const { url, method } of pedidos) {
    assert.ok(method === 'GET' || url === 'https://logging.googleapis.com/v2/entries:list', url);
    assert.doesNotMatch(url, /\/documents|:access|accounts/);
    assert.match(new URL(url).hostname, /\.googleapis\.com$/);
  }
});

test('registro traz o motivo da falha, mascarado, e omite os demais campos', async () => {
  const { consultas } = google({
    'entries:list': [200, { entries: [{ severity: 'ERROR', jsonPayload: {
      message: 'A planilha não foi lida.', codigo: 'sem_acesso', erro: 'negado a ana@exemplo.com', cliente: 'SIGILO',
    } }] }],
  });
  const { linhas } = await consultas.registros();
  assert.equal(linhas[0].texto, 'A planilha não foi lida. | codigo=sem_acesso | erro=negado a [e-mail]');
});

test('lista de várias páginas vem inteira', async () => {
  const buscar = async (url) => new Response(JSON.stringify(
    String(url).includes('pageToken=2')
      ? { secrets: [{ name: 'x/B' }] }
      : { secrets: [{ name: 'x/A' }], nextPageToken: '2' }));
  const saida = await criarConsultas({ buscar, token: async () => 't' }).segredos();
  assert.deepEqual(saida.map((s) => s.segredo), ['A', 'B']);
});

test('conexão separa o que funciona do que falta liberar', async () => {
  const { consultas } = google({ firestore: [403, { error: { message: 'datastore.databases.list negada' } }] });
  const { consultas: r } = await consultas.conexao();
  assert.equal(r.servicos, 'OK');
  assert.match(r.bancos, /^FALHA.*datastore\.databases\.list/);
});

test('erros do Google viram orientação', () => {
  assert.match(explicarErro(401), /credencial/);
  assert.match(explicarErro(403, { error: { message: 'm', details: [{ reason: 'SERVICE_DISABLED' }] } }), /API desligada/);
});

test('recusa argumento que alteraria a URL ou o filtro', () => {
  assert.throws(() => validar('registros', { servico: 'x" OR severity>="DEFAULT' }));
  assert.throws(() => validar('revisoes', { servico: '../../outro' }));
  assert.throws(() => validar('registros', { horas: 9999 }));
  assert.throws(() => validar('registros', { constructor: 1 }));
  assert.throws(() => validar('toString'));
  assert.doesNotThrow(() => validar('registros', { servico: 'barreto-flow-git', horas: 2, gravidade: 'INFO' }));
});

test('o servidor conversa em MCP', async () => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('servidor.mjs', import.meta.url))]);
  let saida = '';
  p.stdout.on('data', (d) => { saida += d; });
  p.stdin.end([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'apagar' } },
    { jsonrpc: '2.0', id: 4, method: 'inexistente' },
  ].map((m) => JSON.stringify(m)).join('\n'));
  await once(p, 'close');
  const r = Object.fromEntries(saida.trim().split('\n').map((l) => JSON.parse(l)).map((m) => [m.id, m]));
  assert.equal(Object.keys(r).length, 4);
  assert.equal(r[1].result.serverInfo.name, 'barreto-google');
  assert.deepEqual(r[2].result.tools.map((t) => t.name), Object.keys(FERRAMENTAS));
  assert.equal(r[3].result.isError, true);
  assert.equal(r[4].error.code, -32601);
});
