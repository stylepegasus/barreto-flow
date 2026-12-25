/** Quem é quem: e-mail, papel e os limites que nem o gestor passa por cima. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { CONFIG_PADRAO, EQUIPE_INICIAL, NOME_PERFIL, assina, notasDeAcesso, permissoesDaPessoa, pode } from '../flow/dominio.ts';
import { lerTeamEmails, situacaoDasListas } from './acesso.ts';
import { ArmazemMemoria } from './armazem.ts';
import { ErroFluxo, Fluxo } from './fluxo.ts';

const EMAILS = Object.fromEntries(EQUIPE_INICIAL.map((u) => [u.id, `${u.id}@exemplo.com`]));
const TEXTO = Object.entries(EMAILS).map(([id, e]) => `${id}=${e.toUpperCase()}`).join(';');

async function montar(emails: Record<string, string> = EMAILS) {
  const db = new ArmazemMemoria();
  const fluxo = new Fluxo({ db, pastas: null, agora: () => new Date('2026-12-28T13:00:00Z') });
  await fluxo.semearEquipe(emails);
  const quem = async (id: string) => (await fluxo.usuarios()).find((u) => u.id === id)!;
  return { db, fluxo, quem, gilmar: await quem('gilmar') };
}
const recusa = (p: Promise<unknown>, status: number, re: RegExp) =>
  assert.rejects(p, (e: unknown) => e instanceof ErroFluxo && e.status === status && re.test(e.message));

test('referência: papel, função e substituto de cada um', () => {
  assert.deepEqual(
    EQUIPE_INICIAL.map((u) => [u.id, u.perfil, pode(u, 'honorarios'), pode(u, 'verPublicacoes'), pode(u, 'distribuir'), assina(u)]),
    [
      ['gilmar', 'gestor', true, true, true, true],
      ['paulo', 'socio', true, false, false, true],
      ['luis', 'visao', true, true, false, false],
      ['carlos', 'equipe', false, false, false, false],
      ['paulo_filho', 'equipe', false, false, false, false],
      ['cleide', 'equipe', false, false, false, false],
      ['laura', 'equipe', false, false, false, false],
    ]
  );
  const { responsaveis: r, substitutos: s } = CONFIG_PADRAO;
  assert.deepEqual([r.contrato, r.minuta, r.execucao, r.correcao, r.protocolo, r.emenda], ['luis', 'carlos', 'laura', 'paulo_filho', 'gilmar', 'cleide']);
  assert.deepEqual([s.contrato, s.minuta, s.execucao, s.correcao, s.protocolo, s.emenda], ['laura', 'laura', 'carlos', 'cleide', 'paulo_filho', 'gilmar']);
  assert.deepEqual([CONFIG_PADRAO.cobraDocumentos, CONFIG_PADRAO.recebeAudiencia, CONFIG_PADRAO.avisaCasoParado], ['carlos', 'laura', 'paulo']);
});

test('TEAM_EMAILS: maiúscula não importa; erro para o servidor sem mostrar e-mail', () => {
  assert.deepEqual(lerTeamEmails(TEXTO), EMAILS);
  assert.deepEqual(lerTeamEmails(undefined), {});
  for (const [ruim, motivo] of [
    ['gilmar=a@x.com;carlos=A@X.com', /gilmar e carlos estão com o mesmo e-mail/],
    ['gilmar=a@x.com;gilmar=b@x.com', /gilmar aparece mais de uma vez/],
    ['paulinho=a@x.com', /use só gilmar, paulo/],
    ['a@x.com', /use só/],
    ['laura=sem-arroba', /o e-mail de laura é inválido/],
  ] as const) {
    assert.throws(() => lerTeamEmails(ruim), (e: Error) => motivo.test(e.message) && !/@|sem-arroba/.test(e.message), ruim);
  }
});

test('retrato das listas: nomes e contagens, nunca e-mail', () => {
  const { gilmar, paulo, luis, carlos } = EMAILS;
  const certo = situacaoDasListas(EMAILS, [gilmar, paulo, luis].join());
  assert.deepEqual(certo, { entram: ['gilmar', 'paulo', 'luis'], semPessoa: 0, semPessoaEntra: false, foraDaLista: [], ok: true });
  assert.equal(situacaoDasListas(EMAILS, [gilmar, paulo, luis, carlos].join()).ok, false);
  assert.deepEqual(situacaoDasListas(EMAILS, '').foraDaLista, ['gilmar', 'paulo', 'luis']);
  const antigo = situacaoDasListas({}, 'a@x.com,b@x.com');
  assert.deepEqual([antigo.semPessoa, antigo.semPessoaEntra, antigo.ok], [2, true, false]);
  assert.doesNotMatch(JSON.stringify([certo, antigo]), /@/);
});

test('nem o gestor dá honorários ou assinatura a quem não pode ter', async () => {
  const { fluxo, quem, gilmar } = await montar();
  for (const id of ['carlos', 'paulo_filho', 'cleide', 'laura']) {
    for (const perfil of ['gestor', 'socio', 'visao'] as const) {
      const u = await fluxo.salvarUsuario(gilmar, id, { email: EMAILS[id], perfil });
      assert.ok(pode(u, 'verTudo') && !permissoesDaPessoa(u).includes('honorarios'), `${id} como ${perfil}`);
    }
    await recusa(fluxo.salvarUsuario(gilmar, id, { email: EMAILS[id], assinaProtocolo: true }), 409, /Só Gilmar e Paulo assinam/);
  }
  const nova = await fluxo.salvarUsuario(gilmar, 'Ana Nova', { nome: 'Ana Nova', email: 'ana@exemplo.com', perfil: 'socio', nova: true });
  assert.equal(pode(nova, 'honorarios'), false);
  // Gravado à força no banco, também não vale.
  assert.equal(assina({ id: 'paulo_filho', assinaProtocolo: true }), false);
  assert.ok(pode(await quem('luis'), 'honorarios'));
});

test('nova pessoa com nome repetido não toma o acesso de quem já existe', async () => {
  const { fluxo, quem, gilmar } = await montar();
  await recusa(fluxo.salvarUsuario(gilmar, 'Luis', { nome: 'Luis', email: 'outro@exemplo.com', nova: true }), 409, /Já existe Luis/);
  assert.equal((await quem('luis')).email, EMAILS.luis);
});

test('cobrança de honorários só vai para quem vê honorários', async () => {
  const { fluxo, gilmar } = await montar();
  await recusa(fluxo.salvarConfig(gilmar, { avisaCasoParado: 'carlos' }), 400, /não vê honorários/);
  assert.equal((await fluxo.config()).avisaCasoParado, 'paulo');
  assert.equal((await fluxo.salvarConfig(gilmar, { avisaCasoParado: 'luis' })).avisaCasoParado, 'luis');
});

test('primeira carga: completa o vazio, não desfaz o que o gestor fez nem repete e-mail', async () => {
  const { fluxo, quem, gilmar } = await montar({ gilmar: EMAILS.gilmar, carlos: EMAILS.carlos });
  await fluxo.semearEquipe(EMAILS);
  assert.equal((await quem('laura')).email, EMAILS.laura);
  await fluxo.salvarUsuario(gilmar, 'carlos', { email: '' });
  await fluxo.semearEquipe(EMAILS);
  assert.equal((await quem('carlos')).email, '');

  const outro = await montar({ gilmar: EMAILS.gilmar });
  await outro.fluxo.salvarUsuario(outro.gilmar, 'Ana', { nome: 'Ana', email: EMAILS.laura, nova: true });
  await outro.fluxo.semearEquipe(EMAILS);
  assert.equal((await outro.quem('laura')).email, '');
});

test('nota de auditoria: e-mail pessoal do Luis fica registrado uma vez, sem mudar nada', async () => {
  const pessoal = { ...EMAILS, luis: 'luis.exemplo@gmail.com', carlos: 'carlos.exemplo@gmail.com' };
  const { db, fluxo, quem } = await montar(pessoal);
  await fluxo.semearEquipe(pessoal);
  const notas = (await db.listar<{ id: string; acao: string; texto: string }>('historico')).filter((h) => h.acao === 'auditoria');
  assert.equal(notas.length, 1);
  assert.match(notas[0].texto, /Luis entra com e-mail pessoal/);
  assert.doesNotMatch(notas[0].texto, /@/);
  assert.equal((await quem('luis')).email, pessoal.luis);

  assert.deepEqual(notasDeAcesso(await quem('luis')), ['Entra com e-mail pessoal. Avaliar um do escritório.']);
  assert.deepEqual(notasDeAcesso(await quem('carlos')), []);
  assert.deepEqual(notasDeAcesso({ ...(await quem('luis')), email: 'luis@escritorio.adv.br' }), []);
  assert.deepEqual(notasDeAcesso({ ...(await quem('carlos')), perfil: 'visao' }), [`Fora da referência, que é "${NOME_PERFIL.equipe}".`]);
});

test('servidor: toda rota /api tem trava, e só estas ficam fora dela', () => {
  const fonte = readFileSync('server.ts', 'utf8');
  const rotas = [...fonte.matchAll(/app\.(get|post|put|patch|delete)\(\s*'(\/api\/[^']+)'([\s\S]{0,140})/g)];
  assert.ok(rotas.length >= 10);
  const abertas = rotas.filter(([, , , resto]) => !/requireAuthorizedUser,\s*requirePermission\('/.test(resto)).map(([, m, c]) => `${m} ${c}`);
  // health não traz dado; session diz só quem é a pessoa; o agendador apresenta o próprio token.
  assert.deepEqual(abertas.sort(), ['get /api/auth/session', 'get /api/health', 'post /api/jobs/diario']);
  assert.match(fonte, /'\/api\/flow',\s*requireAuthorizedUser,/);
});

test('nenhum e-mail pessoal nas regras de acesso, nos scripts e na documentação', () => {
  const ficticios = ['email1', 'email2', 'estranho', 'luis.exemplo', 'carlos.exemplo'];
  const arquivos = ['src/flow', 'src/server', 'scripts', 'docs'].flatMap((d) =>
    readdirSync(d, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => join(x.parentPath, x.name))
  );
  const achados = [...arquivos, '.env.example', 'server.ts', 'src/utils/authAllowlist.ts', 'src/utils/authAllowlist.test.ts'].flatMap((a) =>
    [...readFileSync(a, 'utf8').matchAll(/([\w.+-]+)@(?:gmail|hotmail|outlook|yahoo)\.com/gi)].filter((m) => !ficticios.includes(m[1])).map((m) => `${a}: ${m[1].slice(0, 3)}…`)
  );
  assert.deepEqual(achados, []);
});
