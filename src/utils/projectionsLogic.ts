import type {
  AppsScriptPaymentRow,
  ClientCase,
  PortfolioBaseline,
  ProjectionChartPoint,
  SimulatorInputs,
  SimulatorOutputs,
  SimulatorPresetId,
} from '../types/honorarios.ts';
import { flattenInstallments } from './honorariosLogic.ts';
import { fromCents, toCents } from './sheetArchitecture.ts';

const MONTH_ABBR_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

export const DEFAULT_MONTHLY_GOAL = 25000;

export function getMonthSequence(
  centerMonthKey: string,
  monthsBefore: number,
  monthsAfter: number
): Array<{ monthKey: string; label: string; offset: number }> {
  const [y, m] = centerMonthKey.split('-').map(Number);
  const result: Array<{ monthKey: string; label: string; offset: number }> = [];
  for (let offset = -monthsBefore; offset <= monthsAfter; offset++) {
    const dt = new Date(Date.UTC(y, m - 1 + offset, 1));
    const yr = dt.getUTCFullYear();
    const mo = dt.getUTCMonth() + 1;
    const monthKey = `${yr}-${String(mo).padStart(2, '0')}`;
    const label = `${MONTH_ABBR_PT[mo - 1]}/${String(yr).slice(2)}`;
    result.push({ monthKey, label, offset });
  }
  return result;
}

export function computePortfolioBaseline(
  clients: ClientCase[],
  todayISO: string
): PortfolioBaseline {
  const activeClients = clients.filter((c) => !c.isCanceled);
  const fixedClients = activeClients.filter(
    (c) => c.modality !== 'Êxito 30%' && c.contractedTotal > 0
  );
  const ticketSource =
    fixedClients.length > 0
      ? fixedClients
      : activeClients.filter((c) => c.contractedTotal > 0);

  const averageTicket =
    ticketSource.length > 0
      ? Math.round(
          ticketSource.reduce((sum, c) => sum + c.contractedTotal, 0) /
            ticketSource.length
        )
      : 2000;

  const parceladoCounts = fixedClients
    .filter((c) => c.modality === 'Parcelado' && c.installments.length > 0)
    .map((c) => c.installments.length);

  const averageInstallments =
    parceladoCounts.length > 0
      ? Math.max(
          1,
          Math.min(
            24,
            Math.round(
              parceladoCounts.reduce((s, n) => s + n, 0) /
                parceladoCounts.length
            )
          )
        )
      : 10;

  const allInstallments = flattenInstallments(activeClients, todayISO);
  const dueUpToToday = allInstallments.filter((i) => i.dueDate <= todayISO);
  // Protesto e acordo não apagam o atraso do contrato; pagamento sem baixa, sim.
  const overdueCount = dueUpToToday.filter(
    (i) =>
      i.dueDate < todayISO &&
      i.status !== 'Paga' &&
      i.status !== 'Aguardando baixa'
  ).length;

  const observedDefaultPct =
    dueUpToToday.length > 0
      ? Math.min(
          60,
          Math.max(0, Math.round((overdueCount / dueUpToToday.length) * 1000) / 10)
        )
      : 8;

  return {
    averageTicket,
    averageInstallments,
    observedDefaultPct,
    fixedContractsCount: fixedClients.length,
  };
}

export function getPresetSimulatorInputs(
  preset: SimulatorPresetId,
  baseline: PortfolioBaseline
): SimulatorInputs {
  const ticket = baseline.averageTicket > 0 ? baseline.averageTicket : 2000;
  const parcelas =
    baseline.averageInstallments > 0 ? baseline.averageInstallments : 10;
  const baseDefault =
    baseline.observedDefaultPct > 0
      ? Math.min(35, Math.round(baseline.observedDefaultPct))
      : 8;

  if (preset === 'conservador') {
    return {
      monthlyAdsSpend: 2500,
      costPerLead: 45,
      conversionRatePct: 8,
      averageTicket: ticket,
      averageInstallments: parcelas,
      estimatedDefaultPct: Math.max(8, baseDefault),
    };
  }

  if (preset === 'expansao') {
    return {
      monthlyAdsSpend: 8500,
      costPerLead: 38,
      conversionRatePct: 15,
      averageTicket: Math.round(ticket * 1.1),
      averageInstallments: parcelas,
      estimatedDefaultPct: Math.max(5, Math.round(baseDefault * 0.85)),
    };
  }

  // 'meta'
  return {
    monthlyAdsSpend: 4500,
    costPerLead: 40,
    conversionRatePct: 12,
    averageTicket: ticket,
    averageInstallments: parcelas,
    estimatedDefaultPct: baseDefault,
  };
}

export function calculateSimulatorOutputs(
  inputs: SimulatorInputs
): SimulatorOutputs {
  const ads = Math.max(0, inputs.monthlyAdsSpend);
  const cpl = Math.max(0, inputs.costPerLead);
  const conv = Math.min(100, Math.max(0, inputs.conversionRatePct));
  const ticket = Math.max(0, inputs.averageTicket);
  const parcelas = Math.max(1, Math.round(inputs.averageInstallments || 1));
  const defaultRate = Math.min(100, Math.max(0, inputs.estimatedDefaultPct));

  const estimatedLeads = cpl > 0 ? ads / cpl : 0;
  const closedContractsPerMonth = estimatedLeads * (conv / 100);
  const grossContractedRevenue = closedContractsPerMonth * ticket;
  const addedMonthlyRecurringRevenue = grossContractedRevenue / parcelas;
  const netCashAfterDefault =
    grossContractedRevenue * (1 - defaultRate / 100);
  const projectedRoiPct =
    ads > 0 ? ((netCashAfterDefault - ads) / ads) * 100 : 0;
  const roiMultiple = ads > 0 ? netCashAfterDefault / ads : 0;

  return {
    estimatedLeads,
    closedContractsPerMonth,
    grossContractedRevenue,
    addedMonthlyRecurringRevenue,
    netCashAfterDefault,
    projectedRoiPct,
    roiMultiple,
  };
}

function resolveProjectionPaymentMonthKey(
  pay: AppsScriptPaymentRow
): string | undefined {
  if (pay.mesRecebido && /^\d{4}-\d{2}/.test(pay.mesRecebido)) {
    return pay.mesRecebido.slice(0, 7);
  }
  if (pay.dataPagamento && /^\d{4}-\d{2}/.test(pay.dataPagamento)) {
    return pay.dataPagamento.slice(0, 7);
  }
  return undefined;
}

function resolveProjectionPaymentCents(pay: AppsScriptPaymentRow): number {
  const rawVal =
    pay.valorAtivo !== undefined && pay.valorAtivo !== ''
      ? Number(pay.valorAtivo)
      : Number(pay.valor ?? 0);
  if (!Number.isFinite(rawVal) || rawVal <= 0) return 0;
  return toCents(rawVal);
}

export function buildProjectionsChartData(
  clients: ClientCase[],
  goalsByMonth: Record<string, number>,
  inputs: SimulatorInputs,
  outputs: SimulatorOutputs,
  currentMonthKey: string,
  defaultGoal: number = DEFAULT_MONTHLY_GOAL,
  payments?: AppsScriptPaymentRow[]
): ProjectionChartPoint[] {
  const months = getMonthSequence(currentMonthKey, 3, 6);
  const parcelas = Math.max(1, Math.round(inputs.averageInstallments || 1));
  const defaultMultiplier =
    1 - Math.min(100, Math.max(0, inputs.estimatedDefaultPct)) / 100;

  const activeClients = clients.filter((c) => !c.isCanceled);

  const ledgerByMonthCents = new Map<string, number>();
  let hasPaymentsLedger = false;
  if (payments && payments.length > 0) {
    for (const pay of payments) {
      if (String(pay.statusRegistro ?? '').toUpperCase() === 'PENDENTE') {
        continue;
      }
      const payCents = resolveProjectionPaymentCents(pay);
      if (payCents <= 0) continue;
      hasPaymentsLedger = true;
      const mKey = resolveProjectionPaymentMonthKey(pay);
      if (mKey) {
        ledgerByMonthCents.set(
          mKey,
          (ledgerByMonthCents.get(mKey) ?? 0) + payCents
        );
      }
    }
  }

  return months.map(({ monthKey, label, offset }) => {
    let previstoCents = 0;
    let recebidoCents = 0;

    for (const client of activeClients) {
      for (const inst of client.installments) {
        if (inst.isDateConfirmed !== false && inst.dueDate.startsWith(monthKey)) {
          previstoCents += Math.max(0, toCents(inst.amount));
        }
        if (!hasPaymentsLedger) {
          const recCents =
            inst.receivedAmount !== undefined && Number.isFinite(inst.receivedAmount)
              ? Math.max(0, toCents(inst.receivedAmount))
              : inst.paidDate
                ? Math.max(0, toCents(inst.amount))
                : 0;
          const payDate = inst.paidDate ?? inst.lastPaymentDate;
          if (recCents > 0 && payDate && payDate.startsWith(monthKey)) {
            recebidoCents += recCents;
          }
        }
      }
    }

    if (hasPaymentsLedger) {
      recebidoCents = ledgerByMonthCents.get(monthKey) ?? 0;
    }

    const previsto = fromCents(previstoCents);
    const recebido = fromCents(recebidoCents);

    const meta =
      typeof goalsByMonth[monthKey] === 'number' &&
      Number.isFinite(goalsByMonth[monthKey])
        ? Math.max(0, goalsByMonth[monthKey])
        : defaultGoal;

    // For current and future months (offset >= 0), simulate stacking recurring installments
    // from new Ads-acquired cohorts signed each month starting at offset 0.
    const activeCohorts = offset >= 0 ? Math.min(offset + 1, parcelas) : 0;
    const simulatedRecurringNet =
      activeCohorts * outputs.addedMonthlyRecurringRevenue * defaultMultiplier;

    const projecao =
      offset >= 0 ? Math.round(previsto + simulatedRecurringNet) : 0;

    return {
      monthKey,
      label,
      meta: Math.round(meta),
      previsto: Math.round(previsto),
      recebido: Math.round(recebido),
      projecao,
    };
  });
}
