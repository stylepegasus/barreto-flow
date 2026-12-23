import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeDriveArchitecture,
  buildAppsScriptPayloadFromSheetTabs,
  chooseBestClientsTab,
  detectHeaderRowIndex,
  formatArchitectureReport,
  hasOfficialBarretoRelationalTabs,
  inspectTabArchitecture,
  parseBRLAmount,
  parseFlexibleDateISO,
  parsePortugueseMonthKey,
  parseSheetTabToClients,
  resolveStage,
} from './sheetArchitecture';
import { mapAppsScriptPayload } from './appsScriptMapper';

test('parseBRLAmount handles Brazilian and decimal numeric formats accurately', () => {
  assert.equal(parseBRLAmount('R$ 1.500,00'), 1500);
  assert.equal(parseBRLAmount('250,50'), 250.5);
  assert.equal(parseBRLAmount('1500.75'), 1500.75);
  assert.equal(parseBRLAmount('1.400'), 1400);
  assert.equal(parseBRLAmount(800), 800);
});

test('parseFlexibleDateISO handles BR dates, ISO dates, and Google Sheets serial numbers', () => {
  assert.equal(parseFlexibleDateISO('20/11/2026'), '2026-11-20');
  assert.equal(parseFlexibleDateISO('2026-11-20'), '2026-11-20');
  assert.equal(parseFlexibleDateISO('5/2/26'), '2026-02-05');
  // 46000 days after 1899-12-30
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(parseFlexibleDateISO(46000) ?? ''));
});

test('analyzeDriveArchitecture matches Clientes Tráfego Pago, stage folders, and client subfolders', () => {
  const driveSummary = analyzeDriveArchitecture([
    {
      id: 'root-1',
      name: 'Clientes Tráfego Pago',
      webViewLink: 'https://drive.google.com/drive/folders/root-1',
    },
    {
      id: 'stage-1',
      name: '01- Etapa Luis',
      parents: ['root-1'],
      webViewLink: 'https://drive.google.com/drive/folders/stage-1',
    },
    {
      id: 'stage-2',
      name: '03- Etapa Gilmar',
      parents: ['root-1'],
      webViewLink: 'https://drive.google.com/drive/folders/stage-2',
    },
    {
      id: 'client-a',
      name: 'Maria Aparecida Souza',
      parents: ['stage-1'],
      webViewLink: 'https://drive.google.com/drive/folders/client-a',
    },
    {
      id: 'client-b',
      name: 'Fernanda Oliveira Lima',
      parents: ['stage-2'],
      webViewLink: 'https://drive.google.com/drive/folders/client-b',
    },
    {
      id: 'client-c',
      name: 'Juliana Costa',
      parents: ['root-1'],
      webViewLink: 'https://drive.google.com/drive/folders/client-c',
    },
  ]);

  assert.equal(driveSummary.rootFolderId, 'root-1');
  assert.equal(driveSummary.rootFolderName, 'Clientes Tráfego Pago');
  assert.equal(driveSummary.stageFolders.length, 2);
  assert.equal(driveSummary.directClientFoldersCount, 1);
  assert.equal(driveSummary.totalClientFoldersCount, 3);
  assert.equal(
    driveSummary.clientStageByName['maria aparecida souza'],
    '01- Etapa Luis'
  );
  assert.equal(
    driveSummary.clientStageByName['fernanda oliveira lima'],
    '03- Etapa Gilmar'
  );
  assert.equal(
    driveSummary.clientFolderLinks['juliana costa'],
    'https://drive.google.com/drive/folders/client-c'
  );
});

test('detectHeaderRowIndex and chooseBestClientsTab skip title rows and pick the billing tab', () => {
  const summaryRows = [
    ['BARRETO ADVOCACIA — RESUMO MENSAL'],
    ['Mês', 'Total'],
    ['Novembro', 'R$ 10.000,00'],
  ];

  const billingRows = [
    ['BARRETO — HONORÁRIOS (ADS FAMÍLIA)'],
    ['Atualizado em Novembro/2026'],
    [
      'Cliente',
      'WhatsApp',
      'Ação',
      'Valor da Parcela',
      'Parcela',
      'Vencimento',
      'Status / Quitação',
    ],
    [
      'Maria Aparecida Souza',
      '11988887777',
      'Divórcio Consensual',
      'R$ 500,00',
      '1/6',
      '20/11/2026',
      'Em aberto',
    ],
    [
      'Maria Aparecida Souza',
      '11988887777',
      'Divórcio Consensual',
      'R$ 500,00',
      '2/6',
      '20/12/2026',
      'Pago',
    ],
    [
      'Fernanda Oliveira Lima',
      '11977776666',
      'Guarda e Alimentos',
      'R$ 400,00',
      '1/4',
      '15/11/2026',
      '15/11/2026',
    ],
    ['Total', '', '', 'R$ 1.400,00', '', '', ''],
  ];

  assert.equal(detectHeaderRowIndex(billingRows), 2);

  const tabResumo = inspectTabArchitecture('Resumo', 0, summaryRows);
  const tabHonorarios = inspectTabArchitecture('Honorários Família', 1, billingRows);

  assert.equal(tabHonorarios.headerRowNumber, 3);
  assert.equal(tabHonorarios.dataRowsCount, 4);
  assert.equal(tabHonorarios.recognizedColumns.clientName, 'Cliente');
  assert.equal(tabHonorarios.recognizedColumns.dueDate, 'Vencimento');

  const best = chooseBestClientsTab([tabResumo, tabHonorarios]);
  assert.equal(best?.title, 'Honorários Família');

  const driveSummary = analyzeDriveArchitecture([
    { id: 'root-1', name: 'Clientes Tráfego Pago' },
    { id: 'stage-2', name: '03- Etapa Gilmar', parents: ['root-1'] },
    {
      id: 'client-b',
      name: 'Fernanda Oliveira Lima',
      parents: ['stage-2'],
      webViewLink: 'https://drive.google.com/drive/folders/client-b',
    },
  ]);

  const clients = parseSheetTabToClients(billingRows, driveSummary, '2026-11-14');
  assert.equal(clients.length, 2);

  const maria = clients.find((c) => c.fullName === 'Maria Aparecida Souza');
  assert.ok(maria);
  assert.equal(maria.installments.length, 2);
  assert.equal(maria.contractedTotal, 1000);
  assert.equal(maria.installments[0].paidDate, undefined);
  assert.equal(maria.installments[1].paidDate, '2026-12-20');

  const fernanda = clients.find((c) => c.fullName === 'Fernanda Oliveira Lima');
  assert.ok(fernanda);
  assert.equal(fernanda.driveStage, '03- Etapa Gilmar');
  assert.equal(
    fernanda.driveFolderUrl,
    'https://drive.google.com/drive/folders/client-b'
  );
  assert.equal(fernanda.installments[0].paidDate, '2026-11-15');

  const report = formatArchitectureReport({
    inspectedAt: '2026-11-14T12:00:00Z',
    spreadsheetId: 'abc',
    spreadsheetTitle: 'Barreto — Honorários (Ads Família)',
    activeTabTitle: 'Honorários Família',
    tabs: [tabResumo, tabHonorarios],
    drive: driveSummary,
    parsedClientsCount: clients.length,
    parsedInstallmentsCount: 3,
  });
  assert.ok(report.includes('SOMENTE LEITURA'));
  assert.ok(report.includes('Honorários Família'));
  assert.ok(report.includes('Clientes Tráfego Pago'));
});

test('detectHeaderRowIndex finds headers on rows 9, 14, and 15 of the real Barreto workbook and builds exact relational payload', () => {
  assert.equal(parsePortugueseMonthKey('dezembro/2026'), '2026-12');
  assert.equal(parsePortugueseMonthKey('nov./2026'), '2026-11');
  assert.equal(parsePortugueseMonthKey('01/09/2026'), '2026-09');

  const clientesRows: unknown[][] = [
    [],
    ['Clientes'],
    ['Consulte os saldos...'],
    [],
    ['Cadastro atualizado.'],
    [],
    ['Cliente', 'Tainá Ferreira Araujo'],
    ['Ação', 'Cancelar por desistência'],
    ['Cancelar...'],
    ['FALSE', 'CONFIRMAR'],
    [],
    ['Desistência...'],
    [],
    [
      'Cliente',
      'CPF',
      'Honorário total',
      'Recebido',
      'Falta receber',
      '1º vencimento',
      'Situação',
      'ID cliente',
      'Tipo',
      'Parcelas regulares',
      'Entrada',
      'Crédito anterior',
      'Mês crédito',
      'Êxito %',
    ],
    [
      'Adelma Maria Viturino da Silva',
      '032.626.821-95',
      'R$ 2.500,00',
      'R$ 500,00',
      'R$ 2.000,00',
      '10/11/2026',
      'EM DIA',
      'BA-048',
      'Parcelado',
      '10',
      '0',
      '0',
      '',
      '',
    ],
  ];

  const cobrancasRows: unknown[][] = [
    ['para cad'],
    ['Cobranças'],
    ['Quitar hoje...'],
    ['Mês', 'dezembro/2026'],
    [''],
    ['Previsto no mês', '', 'R$ 250,00'],
    ['Atrasadas hoje', '', 'R$ 0,00'],
    ['A lista pode incluir...'],
    [
      'Cliente',
      'Parcela',
      'Vencimento',
      'Previsto',
      'Recebido',
      'Falta receber',
      'Situação',
      'Último pagamento',
      'Alerta',
      'Quitar hoje',
      'ID parcela',
      'ID cliente',
      'Valor manual',
      'Tipo',
      'Data confirmada',
      'Sequência',
      'Data original',
      'Valor conferido',
      'Vencimento conferido',
      'Cliente ativo',
      'Previsto ativo',
      'Recebido ativo',
      'Saldo ativo',
    ],
    [
      'Adelma Maria Viturino da Silva',
      '1/10',
      '10/11/2026',
      'R$ 250,00',
      'R$ 250,00',
      'R$ 0,00',
      'PAGO',
      '10/11/2026',
      '',
      'FALSE',
      'BA-048-01',
      'BA-048',
      'FALSE',
      'Parcela',
      'TRUE',
      '1',
      '10/11/2026',
      '250',
      '10/11/2026',
      'TRUE',
      'R$ 250,00',
      'R$ 250,00',
      'R$ 0,00',
    ],
    [
      'Adelma Maria Viturino da Silva',
      '2/10',
      '10/12/2026',
      'R$ 250,00',
      'R$ 250,00',
      'R$ 0,00',
      'PAGO',
      '10/12/2026',
      '',
      'FALSE',
      'BA-048-02',
      'BA-048',
      'FALSE',
      'Parcela',
      'TRUE',
      '2',
      '10/12/2026',
      '250',
      '10/12/2026',
      'TRUE',
      'R$ 250,00',
      'R$ 250,00',
      'R$ 0,00',
    ],
    [
      'Adelma Maria Viturino da Silva',
      '3/10',
      '10/01/2027',
      'R$ 250,00',
      'R$ 0,00',
      'R$ 250,00',
      'PENDENTE',
      '',
      '',
      'FALSE',
      'BA-048-03',
      'BA-048',
      'FALSE',
      'Parcela',
      'TRUE',
      '3',
      '10/01/2027',
      '250',
      '10/01/2027',
      'TRUE',
      'R$ 250,00',
      'R$ 0,00',
      'R$ 250,00',
    ],
  ];

  const pagamentosRows: unknown[][] = [
    ...Array.from({ length: 14 }, () => []),
    [
      'Cliente',
      'Parcela',
      'Valor recebido',
      'Data pagamento',
      'Registro',
      'Observação',
      'ID pagamento',
      'ID parcela',
      'ID cliente',
      'Mês recebido',
      'Valor ativo',
    ],
    [
      'Adelma Maria Viturino da Silva',
      '2/10',
      'R$ 250,00',
      '10/12/2026',
      'PAGO',
      '',
      'PAG-1',
      'BA-048-02',
      'BA-048',
      '01/12/2026',
      'R$ 250,00',
    ],
  ];

  const dashboardRows: unknown[][] = [
    [],
    ['', 'Dashboard de honorários'],
    [],
    ['', 'Mês', 'dezembro/2026'],
    [],
    ['', 'SALDO TOTAL A RECEBER', '', '', '', 'TOTAL JÁ RECEBIDO', '', '', '', 'PARCELAS ATRASADAS'],
    ['', 'R$ 2.000,00', '', '', '', 'R$ 500,00', '', '', '', 'R$ 0,00'],
    [],
    ['', 'PREVISTO NO MÊS', '', '', '', 'RECEBIDO NO MÊS', '', '', '', 'FALTA DAS PARCELAS DO MÊS'],
    ['', 'R$ 250,00', '', '', '', 'R$ 250,00', '', '', '', 'R$ 0,00'],
  ];

  assert.equal(detectHeaderRowIndex(clientesRows), 13);
  assert.equal(detectHeaderRowIndex(cobrancasRows), 8);
  assert.equal(detectHeaderRowIndex(pagamentosRows), 14);

  const tabs = {
    Dashboard: dashboardRows,
    Clientes: clientesRows,
    Cobranças: cobrancasRows,
    Pagamentos: pagamentosRows,
  };
  assert.equal(hasOfficialBarretoRelationalTabs(tabs), true);

  const payload = buildAppsScriptPayloadFromSheetTabs(tabs, { todayISO: '2026-12-23' });
  const mapped = mapAppsScriptPayload(payload, '2026-12-23');

  assert.equal(mapped.clients.length, 1);
  assert.equal(mapped.clients[0].fullName, 'Adelma Maria Viturino da Silva');
  assert.equal(mapped.clients[0].installments.length, 3);
  assert.equal(mapped.officialDashboard?.mesReferencia, '2026-12');
  assert.equal(mapped.officialDashboard?.saldoTotalAReceber, 2000);
  assert.equal(mapped.officialDashboard?.recebidoNoMes, 250);
  assert.equal(mapped.payments?.length, 1);
});

test('etapas renomeadas do Drive não caem na etapa errada', () => {
  assert.equal(resolveStage('03- Etapa Gilmar/Paulo Henrique Filho'), '03- Etapa Gilmar');
  assert.equal(resolveStage('03- Etapa Paulo Filho'), '03- Etapa Paulo Filho');
  assert.equal(resolveStage('04- Etapa Gilmar'), '03- Etapa Gilmar');
  assert.equal(resolveStage('05- Execução'), '05- Execução');
  assert.equal(resolveStage('Emendas'), '04- Emendas');
});
