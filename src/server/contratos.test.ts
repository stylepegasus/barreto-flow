/** Do contrato assinado ao caso aberto, e o painel com o Drive só em leitura. */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ContratoAssinado } from '../flow/contrato.ts';
import { CONFIG_PADRAO, type Caso, type RegistroHistorico, type Usuario } from '../flow/dominio.ts';
import type { ZapSignSignedDoc } from '../types/honorarios.ts';
import { ArmazemFirestore, ArmazemMemoria } from './armazem.ts';
import { contratosDoZapSign, contratosNaFila } from './contratos.ts';
import { ApiDriveFalsa, ApiDriveSoLeitura, GerenteDePastas } from './drive.ts';
import { ErroFluxo, Fluxo } from './fluxo.ts';
import { criarPainel } from './painel.ts';

const HOJE = '2026-03-02';
const doc = (token: string, cliente: string, dia: string, extra: Partial<ZapSignSignedDoc> = {}): ZapSignSignedDoc => ({
  token, name: `Contrato - ${cliente}`, status: 'signed', createdAt: dia, signedAt: `${dia}T15:00:00Z`,
  signers: [{ name: cliente, phone: '+55 61900000000', email: 'cliente@exemplo.com', cpf: '000.000.000-00' }], ...extra,
});
const contrato = (token: string, cliente: string, dia: string) => contratosDoZapSign([doc(token, cliente, dia)])[0];
const caso = (cliente: string, etapa: Caso['etapa'], criadoEm: string) => ({ id: `c-${cliente}`, cliente, etapa, criadoEm: `${criadoEm}T12:00:00Z` }) as Caso;
const recusa = (p: Promise<unknown>, status: number, re?: RegExp) =>
  assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof ErroFluxo, String(e));
    assert.equal(e.status, status, e.message);
    if (re) assert.match(e.message, re);
    return true;
  });

// Com FIRESTORE_EMULATOR_HOST definido, os mesmos testes rodam no Firestore.
let bancos = 0;
const novoBanco = () =>
  process.env.FIRESTORE_EMULATOR_HOST ? new ArmazemFirestore({ projectId: `contratos-${process.pid}-${++bancos}` }) : new ArmazemMemoria();

/** As pastas como o escritório usa hoje: nomes antigos, etapa dividida e grupos numerados. */
async function escritorio() {
  const real = new ApiDriveFalsa();
  const raiz = real.adicionar('Raiz', null);
  const etapas = Object.fromEntries(
    ['01- Etapa Luis', '02- Etapa Carlos', '03- Etapa Gilmar/Paulo Henrique Filho', '04- Emendas / Protocolos', 'Protocolados / Processo Ativo']
      .map((n) => [n, real.adicionar(n, raiz)])
  );
  const db = novoBanco();
  const leitura = new GerenteDePastas(new ApiDriveSoLeitura(real), raiz);
  const fluxo = new Fluxo({ db, leitura, agora: () => new Date(`${HOJE}T13:00:00Z`) });
  await fluxo.semearEquipe({});
  const u = Object.fromEntries((await fluxo.usuarios()).map((x) => [x.id, x])) as Record<string, Usuario>;
  const ler = async (id: string) => (await db.ler<Caso>('casos', id))!;
  const retrato = () => JSON.stringify([...real.pastas.values()]);
  return { real, raiz, etapas, db, leitura, fluxo, u, ler, retrato };
}

test('contratos: um item por pessoa, sem CPF nem e-mail, e sem documento de processo', () => {
  const lista = contratosDoZapSign([
    doc('a', 'Olívia Teste', '2026-02-27'),
    doc('b', 'OLIVIA TESTE', '2026-02-28', { name: 'Procuração - Olívia Teste' }),
    doc('c', 'Patrícia Teste', '2026-03-01', { name: 'Processo_1 - Patrícia Teste' }),
    doc('d', 'Rita Teste', 'sem data', { signedAt: '' }),
  ]);
  assert.equal(lista.length, 1);
  assert.deepEqual(lista[0], { token: 'b', tokens: ['a', 'b'], cliente: 'Olívia Teste', telefone: '+55 61900000000', assinadoEm: '2026-02-28' });
  assert.doesNotMatch(JSON.stringify(lista), /exemplo\.com|000\.000/);
});

test('fila de contratos: na dúvida mostra; só some quando é o mesmo contrato', () => {
  const ver = (c: ContratoAssinado, casos: Caso[], tratados: string[] = []) => contratosNaFila([c], casos, new Set(tratados), HOJE);
  const c = contrato('a', 'Olívia Teste', '2026-02-27');
  assert.equal(ver(c, []).length, 1);
  assert.equal(ver(c, [], ['a']).length, 0);
  // Caso aberto depois de assinar, ou aberto antes e ainda em Contrato: é este.
  assert.equal(ver(c, [caso('Olivia Teste', 'minuta', '2026-02-28')]).length, 0);
  assert.equal(ver(c, [caso('Olívia Teste', 'contrato', '2026-02-20')]).length, 0);
  // Cliente antiga que assinou outro contrato continua na fila, com o caso anterior à vista.
  assert.equal(ver(c, [caso('Olívia Teste', 'ativo', '2025-10-01')])[0].parecido?.etapa, 'ativo');
  // Nome só parecido nunca esconde.
  assert.equal(ver(c, [caso('Olívia Outra', 'minuta', '2026-03-01')]).length, 1);
  assert.equal(ver(contrato('v', 'Vera Teste', '2026-01-10'), []).length, 0, 'mais de 30 dias');
});

test('contrato assinado vira um caso só, com a data que veio do ZapSign', async () => {
  const { fluxo, u, db } = await escritorio();
  const c = contrato('contrato-abc', 'Olívia Teste', '2026-02-27');
  await recusa(fluxo.contratosParaAbrir(u.carlos, [c]), 403);
  await recusa(fluxo.dispensarContrato(u.laura, c), 403);
  assert.equal((await fluxo.contratosParaAbrir(u.luis, [c])).length, 1);
  const novo = await fluxo.criarCaso(u.luis, { cliente: c.cliente, chave: 'qualquer-coisa' }, c);
  assert.equal(novo.contratoAssinadoEm, '2026-02-27');
  await recusa(fluxo.criarCaso(u.gilmar, { cliente: c.cliente, chave: 'outra-coisa' }, c), 409);
  assert.equal((await db.listar('casos')).length, 1);
  assert.equal((await fluxo.contratosParaAbrir(u.luis, [c])).length, 0);
});

test('contrato dispensado sai da fila e fica no histórico', async () => {
  const { fluxo, u, db } = await escritorio();
  const c = contrato('contrato-abc', 'Olívia Teste', '2026-02-27');
  await fluxo.dispensarContrato(u.luis, c);
  await recusa(fluxo.dispensarContrato(u.gilmar, c), 409);
  assert.equal((await fluxo.contratosParaAbrir(u.luis, [c])).length, 0);
  const h = await db.listar<RegistroHistorico>('historico');
  assert.ok(h.some((x) => x.acao === 'dispensar_contrato' && x.usuarioId === 'luis'));
});

test('Drive só em leitura: nenhuma ação do painel muda uma pasta', async () => {
  const e = await escritorio();
  const { fluxo, u, real, etapas, ler } = e;
  const pasta = real.adicionar('Olívia Teste', etapas['01- Etapa Luis']);
  const antes = e.retrato();
  const { id } = await fluxo.criarCaso(u.luis, { chave: 'caso-leitura', cliente: 'Olívia Teste' });
  // O Luis liga a pasta que ele montou; quem não abre caso não liga.
  await recusa(fluxo.vincularPasta(id, u.carlos, ''), 403);
  await fluxo.vincularPasta(id, u.luis, '');
  assert.equal((await ler(id)).pastaDriveId, pasta);
  await recusa(fluxo.vincularPasta(id, u.luis, ''), 403, /Gilmar/);

  const itens = ['contrato_assinado', 'procuracao', 'hipossuficiencia', 'residencia', 'minuta_salva', 'qualificacao', 'provisorios'];
  const concluir = async () => {
    const c = await ler(id);
    return fluxo.concluir(id, u[c.responsavelId!], { versao: c.versao, itens, tipo: 'acao_nova' });
  };
  assert.equal((await concluir()).moverPara, '02- Etapa Carlos');
  real.pastas.get(pasta)!.paiId = etapas['02- Etapa Carlos']; // o Luis levou a pasta
  assert.equal((await concluir()).moverPara, '03- Etapa Gilmar/Paulo Henrique Filho');
  // O Carlos esqueceu: a conferência aponta, sem mover.
  const v = await fluxo.verificarPastas();
  assert.deepEqual(v.divergencias.map((d) => [d.esperada, d.atual]), [['03- Etapa Gilmar/Paulo Henrique Filho', '02- Etapa Carlos']]);
  real.pastas.get(pasta)!.paiId = etapas['03- Etapa Gilmar/Paulo Henrique Filho'];
  assert.deepEqual((await fluxo.verificarPastas()).divergencias, []);
  // Correção e protocolo dividem a mesma pasta: nada a mover.
  assert.equal((await concluir()).moverPara, null);
  await recusa(fluxo.corrigirPasta(id, u.gilmar), 409, /não mexe/);
  await assert.rejects(e.leitura.prepararEstrutura(CONFIG_PADRAO.pastas, true), /só lê/);
  real.pastas.get(pasta)!.paiId = etapas['01- Etapa Luis'];
  assert.equal(e.retrato(), antes);
  assert.equal(real.movimentos, 0);
});

test('Drive fora do ar não segura nem desfaz a conclusão', async () => {
  const { fluxo, u, real, etapas, ler } = await escritorio();
  real.adicionar('Olívia Teste', etapas['01- Etapa Luis']);
  const { id } = await fluxo.criarCaso(u.luis, { chave: 'caso-queda', cliente: 'Olívia Teste' });
  await fluxo.vincularPasta(id, u.luis, '');
  real.obter = async () => { throw new Error('fora do ar'); };
  const c = await ler(id);
  const r = await fluxo.concluir(id, u.luis, { versao: c.versao, itens: ['contrato_assinado', 'procuracao', 'hipossuficiencia', 'residencia'], tipo: 'acao_nova' });
  assert.equal(r.moverPara, null);
  assert.equal((await ler(id)).etapa, 'minuta');
});

test('achar a pasta pelo nome: só com uma, e nunca a de outra pessoa', async () => {
  const { fluxo, u, real, etapas, ler } = await escritorio();
  const abrir = (cliente: string) => fluxo.criarCaso(u.luis, { chave: `chave-${cliente}`, cliente });
  const semPasta = await abrir('Rita Teste');
  await recusa(fluxo.vincularPasta(semPasta.id, u.luis, ''), 404);
  real.adicionar('Rita Teste Souza', etapas['01- Etapa Luis']);
  await recusa(fluxo.vincularPasta(semPasta.id, u.luis, ''), 404);
  real.adicionar('Rita Teste - falta CPF', etapas['01- Etapa Luis']);
  real.adicionar('Rita Teste', etapas['01- Etapa Luis']);
  await recusa(fluxo.vincularPasta(semPasta.id, u.luis, ''), 409, /mais de uma/);
  await recusa(fluxo.vincularPasta(semPasta.id, u.luis, 'https://exemplo.com/x'), 400, /link/);
  assert.equal((await ler(semPasta.id)).pastaDriveId, null);
});

test('primeira carga pelas pastas atuais: etapa certa, grupos abertos e nenhum caso em dobro', async () => {
  const e = await escritorio();
  const { fluxo, u, real, etapas, db, ler } = e;
  const carlos = real.adicionar('Ana Teste - Fazer ligação de retorno', etapas['02- Etapa Carlos']);
  const corrigida = real.adicionar('Bia Teste- corrigida', etapas['03- Etapa Gilmar/Paulo Henrique Filho']);
  const emendas = real.adicionar('1. Emendas', etapas['04- Emendas / Protocolos']);
  const emenda = real.adicionar('Célia Teste', emendas);
  const protocolos = real.adicionar('2. Protocolos', etapas['04- Emendas / Protocolos']);
  const protocolo = real.adicionar('Dora Teste', protocolos);
  const habilitacao = real.adicionar('1. Habilitação (Acompanhar)', etapas['02- Etapa Carlos']);
  const dentro = real.adicionar('Eva Teste', habilitacao);
  const ativo = real.adicionar('Flora Teste', etapas['Protocolados / Processo Ativo']);
  const antes = e.retrato();
  // A Flora já veio da planilha de processos, sem pasta.
  const flora = await fluxo.criarCaso(u.gilmar, { chave: 'caso-flora', cliente: 'Flora Teste' });
  await db.transacao(async (tx) => tx.gravar('casos', { ...(await ler(flora.id)), etapa: 'ativo', numeroProcesso: '0700001-61.2026.8.07.0001', aberto: true }));

  const linhas = await fluxo.simularMigracao(u.gilmar);
  const l = (id: string) => linhas.find((x) => x.pastaDriveId === id)!;
  assert.equal(linhas.length, 6, 'grupo não é cliente');
  assert.deepEqual([l(carlos).cliente, l(carlos).etapaSugerida, l(carlos).avisos], ['Ana Teste', 'minuta', ['Fazer ligação de retorno']]);
  assert.equal(l(corrigida).etapaSugerida, 'protocolo');
  assert.equal(l(emenda).etapaSugerida, 'emenda');
  assert.equal(l(protocolo).etapaSugerida, 'protocolo');
  assert.equal(l(dentro).etapaSugerida, 'minuta');
  assert.match(l(dentro).alertas.join(), /Habilitação/);
  assert.equal(l(ativo).casoId, flora.id);
  assert.deepEqual(l(ativo).alertas, []);

  const enviar = [carlos, corrigida, ativo].map((id) => ({ ...l(id), etapa: l(id).etapaSugerida }));
  assert.deepEqual(await fluxo.aplicarMigracao(u.gilmar, enviar), { criados: 2, ligados: 1, ignorados: 0 });
  assert.equal((await db.listar('casos')).length, 3);
  assert.equal((await ler(flora.id)).pastaDriveId, ativo);
  assert.equal((await ler(`m-${carlos}`)).responsavelId, 'carlos');
  assert.deepEqual(await fluxo.aplicarMigracao(u.gilmar, enviar), { criados: 0, ligados: 0, ignorados: 3 });
  assert.equal(e.retrato(), antes);
});

test('primeira carga: nome parecido é sugerido, nunca marcado; aviso da pasta segue com o caso', async () => {
  const { fluxo, u, real, etapas, ler, db } = await escritorio();
  const abrir = async (cliente: string, n: number) => {
    const c = await fluxo.criarCaso(u.gilmar, { chave: `processo-${n}`, cliente });
    await db.transacao(async (tx) => tx.gravar('casos', { ...(await ler(c.id)), etapa: 'ativo', numeroProcesso: `070000${n}-61.2026.8.07.0001` }));
    return c.id;
  };
  const gina = await abrir('Gina Lima Teste', 1);
  const hilda = await abrir('Hilda Teste', 2);
  await abrir('Iara Lima Teste', 3);
  await abrir('Iara Souza Teste', 4);
  const ativos = etapas['Protocolados / Processo Ativo'];
  const pGina = real.adicionar('Gina Teste', ativos);
  const pHilda = real.adicionar('Hilda Teste - falta RG', ativos);
  const pIara = real.adicionar('Iara Teste', ativos);
  const linhas = await fluxo.simularMigracao(u.gilmar);
  const l = (id: string) => linhas.find((x) => x.pastaDriveId === id)!;
  assert.equal(l(pGina).casoId, gina);
  assert.match(l(pGina).alertas.join(), /Gina Lima Teste: confirme/);
  assert.equal(l(pHilda).casoId, hilda);
  assert.deepEqual(l(pHilda).alertas, []);
  // Serviria às duas: não escolhe.
  assert.equal(l(pIara).casoId, null);
  assert.ok(l(pIara).alertas.length);
  await fluxo.aplicarMigracao(u.gilmar, [{ ...l(pHilda), etapa: 'ativo' }]);
  assert.deepEqual((await ler(hilda)).avisos, ['falta RG']);
  assert.equal((await ler(hilda)).etapa, 'ativo');
});

test('servidor: sem a mudança ligada, lê a pasta atual; com ela, usa a configurada; no teste, nenhuma', async () => {
  const montar = (env: Record<string, string>) =>
    criarPainel({ env: { PAINEL_ENABLED: 'true', ...env }, projectId: 'x', db: new ArmazemMemoria(), tokenDeLeitura: async () => 'chave' });
  const lendo = (await montar({ GOOGLE_DRIVE_ROOT_FOLDER_ID: 'raiz-atual' }))!;
  assert.equal(lendo.fluxo.pastas, null);
  assert.equal(lendo.fluxo.leitor?.raizId, 'raiz-atual');
  await assert.rejects(lendo.fluxo.leitor!.criarPastaDoCliente('X', 'Y'));
  // Raiz de escrita preenchida sem o interruptor não liga nada.
  assert.equal((await montar({ FLOW_DRIVE_ROOT_FOLDER_ID: 'copia' }))!.fluxo.leitor, null);
  const movendo = (await montar({ GOOGLE_DRIVE_ROOT_FOLDER_ID: 'raiz-atual', FLOW_DRIVE_ENABLED: 'true', FLOW_DRIVE_ROOT_FOLDER_ID: 'copia' }))!;
  assert.equal(movendo.fluxo.leitor, movendo.fluxo.pastas);
  assert.equal(movendo.fluxo.pastas?.raizId, 'copia');
});
