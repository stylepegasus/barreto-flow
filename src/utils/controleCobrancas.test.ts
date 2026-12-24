/** Planilha de controle sobre a oficial. Todos os nomes são fictícios. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ArmazemMemoria } from '../server/armazem.ts';
import { Fluxo } from '../server/fluxo.ts';
import { Rotina } from '../server/rotina.ts';
import { permissoesDe, type Tarefa } from '../flow/dominio.ts';
import type { AppsScriptCalendarEventRow } from '../types/honorarios.ts';
import { mapAppsScriptPayload } from './appsScriptMapper.ts';
import { buildPortfolioContextSummary } from './assistantContext.ts';
import {
  avisoControle,
  lerDataAcordada,
  lerPlanilhaDeControle,
  type ControleBruto,
} from './controleCobrancas.ts';
import {
  fetchWorkspaceFromGoogleCloudAPIs,
  resolveGoogleCloudNativeConfig,
} from './googleCloudWorkspace.ts';
import {
  calculateClientTotals,
  calculateDashboardKPIs,
  computeInstallmentStatus,
  dataDeCobranca,
  getAttentionTodayList,
  groupInstallmentsByBillingDay,
} from './honorariosLogic.ts';

const HOJE = '2026-12-23';
const CAB_REAL = ['Cliente', 'Situação', 'Valor', 'Observação'];
const CAB_PROT = ['Cliente', 'Situação', 'Valor em aberto', 'Observação'];
const CAB_ATR = ['Vencimento', 'Cliente', 'Valor', 'Ação no painel', 'Observação'];

type Parcela = [vencimento: string, pago?: string];
function carteira(clientes: Record<string, Parcela[]>) {
  return (abas: ControleBruto['abas'], eventos: AppsScriptCalendarEventRow[] = []) =>
    mapAppsScriptPayload(
      {
        clientes: Object.keys(clientes).map((nome, i) => ({ id: `C${i + 1}`, nome })),
        parcelas: Object.entries(clientes).flatMap(([nome, ps], i) =>
          ps.map(([vencimento, pago], j) => ({
            idParcela: `C${i + 1}-P${j + 1}`,
            idCliente: `C${i + 1}`,
            cliente: nome,
            parcela: `${j + 1}/${ps.length}`,
            vencimento,
            previsto: 200,
            recebido: pago ? 200 : 0,
            faltaReceber: pago ? 0 : 200,
            ultimoPagamento: pago,
          }))
        ),
        eventosAgenda: eventos,
        agendaLeitura: { status: 'lida', origem: 'agenda_configurada', de: '2026-10-01', ate: '2027-12-31' },
        controleCobrancas: { leitura: { status: 'lida' }, abas },
      },
      HOJE
    );
}
const ev = (id: string, titulo: string, dia: string): AppsScriptCalendarEventRow => ({
  id,
  titulo,
  inicio: `${dia}T13:30:00-03:00`,
  fim: `${dia}T14:30:00-03:00`,
});
const codigos = (r: ReturnType<ReturnType<typeof carteira>>) =>
  r.healthReport.controle!.alertas.map((a) => a.codigo);
const alertasAgenda = (r: ReturnType<ReturnType<typeof carteira>>) =>
  r.healthReport.calendarAudit!.eventos.flatMap((e) => e.alertas.map((a) => a.codigo));

test('data acordada: lê o que o escritório escreve e ignora avisos e audiências', () => {
  const casos: Array<[string, unknown]> = [
    ['Vencimento dia 04', { tipo: 'dia', dia: 4 }],
    ['Primeira em janeiro/2027', { tipo: 'mes', ano: 2027, mes: 1, dia: undefined }],
    ['Começa janeiro/2027, dia 20', { tipo: 'mes', ano: 2027, mes: 1, dia: 20 }],
    ['Começa a pagar em janeiro/2027 (informado 23/12/2026)', { tipo: 'mes', ano: 2027, mes: 1, dia: undefined }],
    ['Vencimento dia 7; próxima 07/01/2027', { tipo: 'exata', iso: '2027-01-07' }],
    ['Cobrar dia 07/01/2027; respondeu em 23/12/2026. Tem liminar e audiência em 05/03/2027', { tipo: 'exata', iso: '2027-01-07' }],
    ['Cobrar só em 05/01/2027; cliente já avisada (Paulo, 23/12/2026)', { tipo: 'exata', iso: '2027-01-05' }],
    ['05/01/2027 ou 10/01/2027', undefined],
    ['Vai ver com o marido', undefined],
    ['', undefined],
  ];
  for (const [obs, esperado] of casos) assert.deepEqual(lerDataAcordada(obs), esperado, obs);
});

test('realinhada: a cobrança vai para a nova data e o contrato não muda', () => {
  const ler = carteira({ 'Helena Quintela': [['2026-11-10'], ['2026-12-10'], ['2027-01-10']] });
  const antes = ler({});
  const r = ler({
    'Realinhados e pagos': [CAB_REAL, ['HELENA QUINTELA', 'Realinhada', '250', 'Cobrar só em 05/01/2027']],
  });
  const p = r.clients[0].installments;
  assert.deepEqual(p.map(dataDeCobranca), ['2027-01-05', '2027-01-05', '2027-01-10']);
  assert.deepEqual(p.map((i) => [i.dueDate, i.amount]), antes.clients[0].installments.map((i) => [i.dueDate, i.amount]));
  assert.equal(getAttentionTodayList(antes.clients, HOJE).length, 2);
  assert.equal(getAttentionTodayList(r.clients, HOJE).length, 0);
  // Passou a data acordada sem pagar: volta a ser atraso.
  assert.equal(computeInstallmentStatus(p[0], '2027-01-06'), 'Atrasada');
  assert.deepEqual(codigos(r), ['VALOR_DIVERGENTE']);
  assert.equal(
    calculateDashboardKPIs(r.clients, HOJE).totalAReceber,
    calculateDashboardKPIs(antes.clients, HOJE).totalAReceber
  );
  const janeiro = groupInstallmentsByBillingDay(r.clients, 2027, 1, HOJE);
  assert.equal(janeiro.find((d) => d.dateISO === '2027-01-05')?.items.length, 2);
});

test('realinhada: data incompleta é avisada; sem data legível nada muda', () => {
  const ler = carteira({
    'Helena Quintela': [['2026-12-10'], ['2027-01-10']],
    'Mariana Prado': [['2026-12-31']],
    'Olívia Sampaio': [['2026-12-10']],
  });
  const r = ler({
    'Realinhados e pagos': [
      CAB_REAL,
      ['Helena Quintela', 'Realinhada', '200', 'Vencimento dia 04'],
      ['Mariana Prado', 'Realinhada', '200', 'Começa em fevereiro/2027'],
      ['Olivia Sampaio', 'Realinhada', '200', 'Vai avisar'],
    ],
  });
  assert.deepEqual(
    r.clients.map((c) => c.installments.map(dataDeCobranca)),
    [['2027-01-04', '2027-02-04'], ['2027-02-28'], ['2026-12-10']]
  );
  assert.deepEqual(codigos(r).sort(), ['DATA_INCOMPLETA', 'DATA_INCOMPLETA', 'SEM_DATA_ACORDADA']);
  assert.equal(r.clients[2].installments[0].excecao, undefined);
});

test('realinhada: a agenda é conferida na nova data', () => {
  const ler = carteira({ 'Helena Quintela': [['2026-12-10']] });
  const abas = {
    'Realinhados e pagos': [CAB_REAL, ['Helena Quintela', 'Realinhada', '200', 'Cobrar em 05/01/2027']],
  };
  const certo = ler(abas, [
    ev('velho', 'Cobrança Helena Quintela', '2026-12-10'),
    ev('novo', 'Cobrança Helena Quintela', '2027-01-05'),
  ]);
  assert.equal(certo.clients[0].installments[0].calendarEventId, 'novo');
  assert.deepEqual(alertasAgenda(certo), ['DATA_ANTIGA']);
  const soVelho = ler(abas, [ev('velho', 'Cobrança Helena Quintela', '2026-12-10')]);
  assert.deepEqual(alertasAgenda(soVelho), ['DATA_DIVERGENTE']);
  assert.equal(soVelho.clients[0].installments[0].calendarEventId, undefined);
});

test('paga no controle e aberta na oficial: aguarda baixa, sem nova cobrança', () => {
  const ler = carteira({ 'Helena Quintela': [['2026-12-20'], ['2027-01-20']] });
  const r = ler(
    { 'Realinhados e pagos': [CAB_REAL, ['Helena Quintela', 'Pago', '200', 'Pix 14/12/2026, confirmado por Paulo em 23/12/2026']] },
    [ev('e1', 'Cobrança Helena Quintela', '2026-12-23')]
  );
  const [p1, p2] = r.clients[0].installments;
  assert.equal(computeInstallmentStatus(p1, HOJE), 'Aguardando baixa');
  assert.equal(computeInstallmentStatus(p2, HOJE), 'Em dia');
  assert.equal(p1.paidDate, undefined);
  assert.equal(getAttentionTodayList(r.clients, HOJE).length, 0);
  assert.match(r.healthReport.controle!.aguardandoBaixa[0].texto, /paga em 14\/12\/2026\. Dê baixa na planilha oficial/);
  assert.ok(alertasAgenda(r).includes('AGUARDANDO_BAIXA'));
});

test('paga já baixada na oficial não consome a parcela seguinte', () => {
  const ler = carteira({ 'Helena Quintela': [['2026-12-10', '2026-12-11'], ['2027-01-05']] });
  const r = ler({ 'Realinhados e pagos': [CAB_REAL, ['Helena Quintela', 'Paga', '200', 'Pix 14/12/2026']] });
  assert.equal(r.healthReport.controle!.baixasConfirmadas, 1);
  assert.equal(r.healthReport.controle!.aguardandoBaixa.length, 0);
  assert.equal(computeInstallmentStatus(r.clients[0].installments[1], HOJE), 'Em dia');
});

test('paga sem data, sem parcela ou com situação desconhecida: alerta e a cobrança fica', () => {
  const ler = carteira({
    'Helena Quintela': [['2026-12-10']],
    'Mariana Prado': [['2027-06-10']],
    'Olívia Sampaio': [['2026-12-10']],
  });
  const r = ler({
    'Realinhados e pagos': [
      CAB_REAL,
      ['Helena Quintela', 'Paga', '200', 'Pix'],
      ['Mariana Prado', 'Paga (execução)', '200', 'Pix 20/12/2026'],
      ['Olívia Sampaio', 'Não paga', '200', ''],
    ],
  });
  assert.deepEqual(codigos(r), ['PAGA_SEM_DATA', 'PAGA_SEM_PARCELA', 'SITUACAO_DESCONHECIDA']);
  assert.equal(getAttentionTodayList(r.clients, HOJE).length, 2);
});

test('protesto, arquivada e desistência saem da fila e acusam cobrança futura na agenda', () => {
  const nomes = ['Helena Quintela', 'Mariana Prado', 'Olívia Sampaio'];
  const ler = carteira(Object.fromEntries(nomes.map((n) => [n, [['2026-11-10', '2026-11-10'], ['2026-12-10'], ['2027-01-10']] as Parcela[]])));
  const abas = {
    Protesto: [CAB_PROT, [nomes[0], 'Arquivada', '200', 'Para protesto'], [nomes[1], 'Não responde', '200', '']],
    'Realinhados e pagos': [
      CAB_REAL,
      [nomes[2], 'Desistiu', '', 'Fora da cobrança 21/12/2026'],
      // Protesto vence o realinhamento da mesma cliente.
      [nomes[0], 'Realinhada', '200', 'Cobrar em 05/01/2027'],
    ],
  };
  const r = ler(abas, [
    ...nomes.map((n, i) => ev(`f${i}`, `Cobrança ${n}`, '2027-01-10')),
    ev('passado', `Cobrança ${nomes[0]}`, '2026-12-10'),
  ]);
  const antes = ler({});
  assert.equal(getAttentionTodayList(antes.clients, HOJE).length, 3);
  assert.equal(getAttentionTodayList(r.clients, HOJE).length, 0);
  for (const c of r.clients) {
    assert.deepEqual(c.installments.map((i) => computeInstallmentStatus(i, HOJE)), ['Paga', 'Fora da cobrança', 'Fora da cobrança']);
    assert.equal(calculateClientTotals(c, HOJE).situacao, 'Fora da cobrança');
  }
  assert.deepEqual(alertasAgenda(r), ['FORA_DA_COBRANCA', 'FORA_DA_COBRANCA', 'FORA_DA_COBRANCA']);
  assert.equal(r.healthReport.calendarAudit!.totais.parcelasSemEvento, 0);
  assert.deepEqual(codigos(r), ['CANCELAR_NA_OFICIAL']);
  assert.equal(
    calculateDashboardKPIs(r.clients, HOJE).totalAReceber,
    calculateDashboardKPIs(antes.clients, HOJE).totalAReceber
  );
});

test('atrasos sem ação ou sem contrato vão para a equipe e seguem cobrados', () => {
  const r = carteira({ 'Helena Quintela': [['2026-12-10']], 'Mariana Prado': [['2026-12-10']] })({
    'Lista objetiva': [['Lista'], ['10/12'], ['', 'Helena Quintela', 'R$ 200,00']],
    Atrasos: [
      CAB_ATR,
      ['10/12/2026', 'Helena Quintela', '200', 'Sem ação no painel', 'Conferir contrato'],
      ['', 'TOTAL EM ATRASO', '200', '', ''],
    ],
  });
  assert.deepEqual(r.healthReport.controle!.conferencia, [
    { clienteId: 'C1', cliente: 'Helena Quintela', motivos: ['contrato', 'acao'] },
  ]);
  assert.equal(getAttentionTodayList(r.clients, HOJE).length, 2);
  assert.deepEqual(codigos(r), ['ATRASO_FORA_DO_CONTROLE']);
});

test('nome divergente, ambíguo ou ausente nunca altera cliente', () => {
  const r = carteira({
    'João Prado Filho': [['2026-12-10']],
    'Mariana Prado (Guarda)': [['2026-12-10']],
    'Mariana Prado (Divórcio)': [['2026-12-10']],
  })({
    Protesto: [
      CAB_PROT,
      ['João Prado', 'Arquivada', '200', ''],
      ['Zuleica Montes', 'Arquivada', '200', ''],
      ['Mariana Prado', 'Arquivada', '200', ''],
    ],
    'Contratos novos': [['Data', 'Cliente'], ['23/12/2026', 'Beatriz Fontes']],
  });
  assert.equal(r.clients.length, 3);
  assert.equal(getAttentionTodayList(r.clients, HOJE).length, 3);
  assert.deepEqual(codigos(r), ['NOME_DIVERGENTE', 'NOME_NAO_CONSTA', 'NOME_AMBIGUO', 'CONTRATO_SEM_CADASTRO']);
});

test('controle não lido: carteira aparece, nada é inventado e o aviso é visível', () => {
  const ler = carteira({ 'Helena Quintela': [['2026-12-10']] });
  assert.equal(avisoControle(ler({}).healthReport.controle), undefined);
  for (const leitura of [
    { status: 'falhou', motivo: 'Sem acesso (HTTP 403).' },
    { status: 'nao_configurada' },
  ] as const) {
    const x = mapAppsScriptPayload(
      {
        clientes: [{ id: 'C1', nome: 'Helena Quintela' }],
        parcelas: [{ idParcela: 'P1', idCliente: 'C1', cliente: 'Helena Quintela', parcela: '1/1', vencimento: '2026-12-10', previsto: 200, faltaReceber: 200 }],
        controleCobrancas: { leitura, abas: { Protesto: [CAB_PROT, ['Helena Quintela', 'Arquivada']] } },
      },
      HOJE
    );
    assert.equal(getAttentionTodayList(x.clients, HOJE).length, 1);
    assert.match(avisoControle(x.healthReport.controle)!, /Antes de cobrar, confira/);
    assert.match(
      buildPortfolioContextSummary(x.clients, [], HOJE, { healthReport: x.healthReport }),
      /CONTROLE NÃO CONFERIDO/
    );
  }
  assert.match(avisoControle(undefined)!, /não foi lida/);
  const semCabecalho = ler({ Protesto: [['Nome', 'Status'], ['Helena Quintela', 'Arquivada']] });
  assert.equal(semCabecalho.healthReport.controle!.leitura.status, 'parcial');
});

test('Dona recebe a nova data e a ordem de não cobrar', () => {
  const r = carteira({ 'Helena Quintela': [['2026-12-10']], 'Mariana Prado': [['2026-12-10']] })({
    'Realinhados e pagos': [CAB_REAL, ['Helena Quintela', 'Realinhada', '200', 'Cobrar em 28/12/2026']],
    Protesto: [CAB_PROT, ['Mariana Prado', 'Arquivada', '200', '']],
  });
  const c = buildPortfolioContextSummary(r.clients, [], HOJE, { healthReport: r.healthReport });
  assert.match(c, /Helena Quintela .*Venc: 28\/12\/2026 \(Realinhada; vencimento do contrato em 10\/12\/2026\)/);
  assert.match(c, /FORA DA COBRANÇA, não cobrar \(1\):\n- Mariana Prado: Arquivada/);
});

test('leitura no Google: abas lidas pelo nome, falha e aba ausente informadas', async () => {
  const responder = (titulos: string[], status = 200) => async (url: string) =>
    new Response(
      JSON.stringify(
        url.includes('batchGet')
          ? { valueRanges: titulos.map((t) => ({ values: [[t]] })) }
          : { sheets: titulos.map((title) => ({ properties: { title } })) }
      ),
      { status }
    );
  const ler = (buscar: (u: string) => Promise<Response>, spreadsheetId = 'planilha', accessToken: string | null = 't') =>
    lerPlanilhaDeControle({ spreadsheetId, accessToken, buscar });
  const todas = ['Lista objetiva', 'Atrasos', 'Realinhados e pagos', 'Protesto', 'Contratos novos'];
  const ok = await ler(responder([...todas].reverse()));
  assert.equal(ok.leitura.status, 'lida');
  assert.equal(Object.keys(ok.abas).length, 5);
  const semProtesto = await ler(responder(todas.filter((t) => t !== 'Protesto')));
  assert.deepEqual(semProtesto.leitura, { status: 'parcial', motivo: 'Aba não encontrada: Protesto.' });
  assert.match((await ler(responder([], 403))).leitura.motivo!, /HTTP 403.*Compartilhe/);
  assert.equal((await ler(async () => { throw new Error('rede'); })).leitura.status, 'falhou');
  assert.equal((await ler(responder(todas), 'planilha', null)).leitura.status, 'falhou');
  assert.equal((await ler(responder(todas), '')).leitura.status, 'nao_configurada');
  assert.equal(resolveGoogleCloudNativeConfig({ CONTROLE_PAULO_BAMBU_SHEET_ID: ' abc ' }).controleSheetId, 'abc');
});

test('ordem de leitura: oficial, controle, Drive e Calendar; controle negado não para a leitura', async () => {
  const original = globalThis.fetch;
  const ordem: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const fonte = url.includes('/oficial') ? 'oficial' : url.includes('/controle') ? 'controle' : url.includes('drive/v3') ? 'drive' : 'calendar';
    if (ordem.at(-1) !== fonte) ordem.push(fonte);
    if (fonte === 'controle') return new Response('{}', { status: 403 });
    if (fonte !== 'oficial') return new Response(JSON.stringify({ files: [], items: [] }));
    const abas = { Clientes: [['Cliente', 'ID cliente'], ['Helena Quintela', 'C1']], 'Cobranças': [['Cliente', 'Parcela', 'Vencimento', 'Previsto']] };
    return new Response(
      JSON.stringify(
        url.includes('batchGet')
          ? { valueRanges: Object.entries(abas).map(([t, values]) => ({ range: `'${t}'!A1:Z9`, values })) }
          : { sheets: Object.keys(abas).map((title) => ({ properties: { title } })) }
      )
    );
  }) as typeof fetch;
  try {
    const r = await fetchWorkspaceFromGoogleCloudAPIs({
      spreadsheetId: 'oficial',
      controleSheetId: 'controle',
      driveRootFolderId: 'raiz',
      calendarId: 'agenda@example.com',
      todayISO: HOJE,
      accessTokenOverride: 't',
    });
    assert.deepEqual(ordem, ['oficial', 'controle', 'drive', 'calendar']);
    assert.equal(r.payload.controleCobrancas?.leitura.status, 'falhou');
  } finally {
    globalThis.fetch = original;
  }
});

test('tarefas de conferência: Luis e Carlos, uma por mês, sem valor; desligadas sem a fonte', async () => {
  const fluxo = new Fluxo({ db: new ArmazemMemoria(), pastas: null, agora: () => new Date('2026-12-23T13:00:00Z') });
  await fluxo.semearEquipe({});
  await new Rotina({ fluxo }).executar();
  assert.equal((await fluxo.db.listar<Tarefa>('tarefas')).length, 0);

  const itens = [{ clienteId: 'C1', cliente: 'Helena Quintela', motivos: ['contrato', 'acao'] as Array<'contrato' | 'acao'> }];
  assert.equal((await new Rotina({ fluxo, conferencias: async () => itens }).executar())?.partes.conferencia?.ok, true);
  assert.equal(await fluxo.tarefasDeConferencia(itens), 0);
  const tarefas = await fluxo.db.listar<Tarefa>('tarefas');
  assert.deepEqual(tarefas.map((t) => t.responsavelId).sort(), ['carlos', 'luis']);
  for (const t of tarefas) assert.doesNotMatch(t.descricao, /R\$|\d|parcela|venc|atras|cobran|honor/i);
  const carlos = (await fluxo.usuarios()).find((u) => u.id === 'carlos')!;
  assert.ok(!permissoesDe(carlos.perfil).includes('honorarios'));
});
