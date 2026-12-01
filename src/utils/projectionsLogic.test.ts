import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectionsChartData,
  calculateSimulatorOutputs,
  computePortfolioBaseline,
  DEFAULT_MONTHLY_GOAL,
  getMonthSequence,
  getPresetSimulatorInputs,
} from './projectionsLogic';
import { createDemoClients } from '../data/demoData';

const TODAY = '2026-11-14';

test('getMonthSequence builds ordered recent + upcoming month window', () => {
  const seq = getMonthSequence('2026-11', 3, 6);
  assert.equal(seq.length, 10);
  assert.equal(seq[0].monthKey, '2026-08');
  assert.equal(seq[3].monthKey, '2026-11');
  assert.equal(seq[9].monthKey, '2027-05');
});

test('computePortfolioBaseline extracts realistic ticket, installments, and default rate from portfolio', () => {
  const clients = createDemoClients(TODAY);
  const baseline = computePortfolioBaseline(clients, TODAY);
  assert.ok(baseline.averageTicket > 0);
  assert.ok(baseline.averageInstallments >= 1 && baseline.averageInstallments <= 24);
  assert.ok(baseline.observedDefaultPct >= 0 && baseline.observedDefaultPct <= 60);
  assert.ok(baseline.fixedContractsCount > 0);
});

test('getPresetSimulatorInputs and calculateSimulatorOutputs compute funnel, cash, and ROI accurately', () => {
  const baseline = {
    averageTicket: 2500,
    averageInstallments: 10,
    observedDefaultPct: 10,
    fixedContractsCount: 8,
  };

  const conservador = getPresetSimulatorInputs('conservador', baseline);
  const meta = getPresetSimulatorInputs('meta', baseline);
  const expansao = getPresetSimulatorInputs('expansao', baseline);

  assert.ok(conservador.monthlyAdsSpend < meta.monthlyAdsSpend);
  assert.ok(meta.monthlyAdsSpend < expansao.monthlyAdsSpend);
  assert.equal(meta.averageInstallments, 10);

  const outputs = calculateSimulatorOutputs({
    monthlyAdsSpend: 4000,
    costPerLead: 40,
    conversionRatePct: 10,
    averageTicket: 2500,
    averageInstallments: 10,
    estimatedDefaultPct: 10,
  });

  assert.equal(outputs.estimatedLeads, 100);
  assert.equal(outputs.closedContractsPerMonth, 10);
  assert.equal(outputs.grossContractedRevenue, 25000);
  assert.equal(outputs.addedMonthlyRecurringRevenue, 2500);
  assert.equal(outputs.netCashAfterDefault, 22500);
  assert.equal(outputs.roiMultiple, 22500 / 4000);
});

test('buildProjectionsChartData returns 10 points with goals and growing simulated projection', () => {
  const clients = createDemoClients(TODAY);
  const baseline = computePortfolioBaseline(clients, TODAY);
  const inputs = getPresetSimulatorInputs('meta', baseline);
  const outputs = calculateSimulatorOutputs(inputs);

  const chart = buildProjectionsChartData(
    clients,
    { '2026-11': 32000, '2026-12': 35000 },
    inputs,
    outputs,
    '2026-11',
    DEFAULT_MONTHLY_GOAL
  );

  assert.equal(chart.length, 10);
  const aug = chart.find((p) => p.monthKey === '2026-08');
  const nov = chart.find((p) => p.monthKey === '2026-11');
  const dec = chart.find((p) => p.monthKey === '2026-12');

  assert.ok(aug && aug.projecao === 0);
  assert.ok(nov && nov.meta === 32000 && nov.projecao >= nov.previsto);
  assert.ok(dec && dec.meta === 35000 && dec.projecao >= dec.previsto);
});

test('Phase 2: computePortfolioBaseline and buildProjectionsChartData exclude canceled clients, handle partial payments, and align recebido with Pagamentos ledger', () => {
  const mixedClients = [
    {
      id: 'active-1',
      fullName: 'Mariana Ativa',
      phone: '61991234567',
      caseType: 'Divórcio',
      driveStage: '01- Etapa Luis' as const,
      driveFolderUrl: 'https://drive.google.com/drive/folders/1',
      modality: 'Parcelado' as const,
      contractedTotal: 2000,
      installments: [
        {
          id: 'a-1',
          clientId: 'active-1',
          clientName: 'Mariana Ativa',
          installmentNumber: 1,
          totalInstallments: 2,
          amount: 1000,
          receivedAmount: 600,
          remainingAmount: 400,
          dueDate: '2026-11-10',
          lastPaymentDate: '2026-11-12',
        },
        {
          id: 'a-2',
          clientId: 'active-1',
          clientName: 'Mariana Ativa',
          installmentNumber: 2,
          totalInstallments: 2,
          amount: 1000,
          dueDate: '2026-12-10',
        },
      ],
    },
    {
      id: 'canceled-1',
      fullName: 'Carla Desistente',
      phone: '61998887777',
      caseType: 'Alimentos',
      driveStage: '01- Etapa Luis' as const,
      driveFolderUrl: 'https://drive.google.com/drive/folders/2',
      modality: 'Parcelado' as const,
      contractedTotal: 50000,
      isCanceled: true,
      installments: [
        {
          id: 'c-1',
          clientId: 'canceled-1',
          clientName: 'Carla Desistente',
          installmentNumber: 1,
          totalInstallments: 1,
          amount: 50000,
          dueDate: '2026-11-10',
        },
      ],
    },
  ];

  const baseline = computePortfolioBaseline(mixedClients, TODAY);
  assert.equal(baseline.averageTicket, 2000);
  assert.equal(baseline.fixedContractsCount, 1);

  const inputs = getPresetSimulatorInputs('meta', baseline);
  const outputs = calculateSimulatorOutputs(inputs);

  // Without Pagamentos ledger -> uses partial receivedAmount (600) and excludes canceled 50000
  const chartNoLedger = buildProjectionsChartData(
    mixedClients,
    {},
    inputs,
    outputs,
    '2026-11',
    DEFAULT_MONTHLY_GOAL
  );
  const novNoLedger = chartNoLedger.find((p) => p.monthKey === '2026-11');
  assert.equal(novNoLedger?.previsto, 1000);
  assert.equal(novNoLedger?.recebido, 600);

  // With Pagamentos ledger -> aligns recebido with active Pagamentos entries
  const chartWithLedger = buildProjectionsChartData(
    mixedClients,
    {},
    inputs,
    outputs,
    '2026-11',
    DEFAULT_MONTHLY_GOAL,
    [
      {
        idPagamento: 'P1',
        valor: 620,
        valorAtivo: 620,
        mesRecebido: '2026-11',
        statusRegistro: 'PAGO',
      },
      {
        idPagamento: 'P2',
        valor: 9999,
        valorAtivo: 9999,
        mesRecebido: '2026-11',
        statusRegistro: 'PENDENTE',
      },
    ]
  );
  const novLedger = chartWithLedger.find((p) => p.monthKey === '2026-11');
  assert.equal(novLedger?.previsto, 1000);
  assert.equal(novLedger?.recebido, 620);
});
