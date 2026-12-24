import { descreverExcecao, podeCobrar } from '../utils/honorariosLogic';
import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  MessageCircle,
} from 'lucide-react';
import {
  BillingDaySummary,
  ClientCase,
  InstallmentWithStatus,
} from '../types/honorarios';
import {
  MONTH_NAMES_PT,
  formatCurrencyBRL,
  formatCurrencyCompactBRL,
  formatDateBR,
  getInstallmentDisplayAmount,
  groupInstallmentsByBillingDay,
  isPartialInstallment,
} from '../utils/honorariosLogic';

interface CalendarViewProps {
  clients: ClientCase[];
  todayISO: string;
  onQuitarParcela: (item: InstallmentWithStatus) => void;
  onAlterarData: (item: InstallmentWithStatus) => void;
  onOpenWhatsApp: (item: InstallmentWithStatus) => void;
}

const WEEKDAY_NAMES_PT = [
  'Domingo',
  'Segunda-feira',
  'Terça-feira',
  'Quarta-feira',
  'Quinta-feira',
  'Sexta-feira',
  'Sábado',
];

function getWeekdayLabel(dateISO: string): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAY_NAMES_PT[date.getUTCDay()];
}

export const CalendarView: React.FC<CalendarViewProps> = ({
  clients,
  todayISO,
  onQuitarParcela,
  onAlterarData,
  onOpenWhatsApp,
}) => {
  const [initialYear, initialMonth] = todayISO.split('-').map(Number);
  const [viewYear, setViewYear] = useState(initialYear);
  const [viewMonth, setViewMonth] = useState(initialMonth);

  const billingDays: BillingDaySummary[] = groupInstallmentsByBillingDay(
    clients,
    viewYear,
    viewMonth,
    todayISO
  );

  const [selectedDateISO, setSelectedDateISO] = useState<string | null>(() => {
    const day20 = billingDays.find((d) => d.dayOfMonth === 20);
    return day20?.dateISO ?? billingDays[0]?.dateISO ?? null;
  });

  useEffect(() => {
    if (billingDays.length === 0) {
      setSelectedDateISO(null);
      return;
    }
    const stillExists = billingDays.some((d) => d.dateISO === selectedDateISO);
    if (!stillExists) {
      const day20 = billingDays.find((d) => d.dayOfMonth === 20);
      setSelectedDateISO(day20?.dateISO ?? billingDays[0].dateISO);
    }
  }, [viewYear, viewMonth, billingDays, selectedDateISO]);

  const selectedDay =
    billingDays.find((d) => d.dateISO === selectedDateISO) ?? null;

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const monthTotal = billingDays.reduce((sum, d) => sum + d.totalAmount, 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-ink/12 pb-5">
        <div>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Calendário de Cobranças
          </h1>
          <p className="mt-1.5 text-sm text-ink/70 flex items-center gap-2">
            <Clock className="h-4 w-4 text-gold-ink shrink-0" />
            <span>
              Mostrando apenas os dias com clientes para cobrar · Horário padrão:{' '}
              <strong className="font-semibold text-ink tabular-nums">
                13h30 às 14h30
              </strong>
            </span>
          </p>
        </div>

        {/* Month Selector */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={handlePrevMonth}
            aria-label="Mês anterior"
            className="rounded-lg border border-ink/20 bg-card p-2 text-ink hover:bg-ink/5"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[155px] text-center font-serif text-base font-bold text-ink">
            {MONTH_NAMES_PT[viewMonth - 1]} {viewYear}
          </span>
          <button
            type="button"
            onClick={handleNextMonth}
            aria-label="Próximo mês"
            className="rounded-lg border border-ink/20 bg-card p-2 text-ink hover:bg-ink/5"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {billingDays.length === 0 ? (
        <div className="rounded-xl border border-ink/12 bg-card p-12 text-center">
          <CalendarClock className="mx-auto h-9 w-9 text-gold-ink" />
          <h2 className="mt-4 font-serif text-lg font-bold text-ink">
            Nenhuma cobrança agendada em {MONTH_NAMES_PT[viewMonth - 1]}
          </h2>
          <p className="mt-1.5 text-sm text-ink/65">
            Navegue para outro mês para visualizar os dias de vencimento.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left: Clean Calendar of ONLY Billing Days */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between text-xs text-ink/70 px-1">
              <span className="tabular-nums">
                {billingDays.length}{' '}
                {billingDays.length === 1
                  ? 'dia com vencimento no mês'
                  : 'dias com vencimento no mês'}
              </span>
              <span className="tabular-nums">
                Total previsto no mês:{' '}
                <strong className="text-ink">
                  {formatCurrencyBRL(monthTotal)}
                </strong>
              </span>
            </div>

            <div
              className="grid grid-cols-1 sm:grid-cols-2 gap-3"
              data-testid="billing-days-grid"
            >
              {billingDays.map((day) => {
                const isSelected = day.dateISO === selectedDay?.dateISO;
                const isToday = day.dateISO === todayISO;
                const allPaid = day.pendingCount === 0;
                const clientLabel =
                  day.clientCount === 1
                    ? '1 cliente'
                    : `${day.clientCount} clientes`;

                return (
                  <button
                    key={day.dateISO}
                    type="button"
                    onClick={() => setSelectedDateISO(day.dateISO)}
                    aria-pressed={isSelected}
                    className={`w-full text-left rounded-xl border p-4 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-gold ${
                      isSelected
                        ? 'border-ink bg-solid text-white'
                        : 'border-ink/12 bg-card text-ink hover:border-gold'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-medium ${
                          isSelected ? 'text-gold-bright' : 'text-ink/60'
                        }`}
                      >
                        {getWeekdayLabel(day.dateISO)}
                        {isToday ? ' · Hoje' : ''}
                      </span>

                      {day.overdueCount > 0 ? (
                        <span
                          className={`text-xs font-semibold ${
                            isSelected ? 'text-red-300' : 'text-red-700'
                          }`}
                        >
                          {day.overdueCount} atrasada
                          {day.overdueCount > 1 ? 's' : ''}
                        </span>
                      ) : allPaid ? (
                        <span
                          className={`text-xs font-semibold ${
                            isSelected ? 'text-emerald-300' : 'text-emerald-700'
                          }`}
                        >
                          Tudo quitado
                        </span>
                      ) : (
                        <span
                          className={`text-xs font-medium ${
                            isSelected ? 'text-white/80' : 'text-ink/55'
                          }`}
                        >
                          13h30–14h30
                        </span>
                      )}
                    </div>

                    <p className="mt-2 font-serif text-lg font-bold tabular-nums">
                      {String(day.dayOfMonth).padStart(2, '0')} de{' '}
                      {MONTH_NAMES_PT[viewMonth - 1]}
                    </p>

                    <p
                      className={`mt-1.5 inline-block rounded-md px-2 py-0.5 text-xs font-medium tabular-nums ${
                        isSelected
                          ? 'bg-gold/20 text-gold-bright'
                          : 'bg-sunken text-ink/85'
                      }`}
                    >
                      Dia {day.dayOfMonth} • {clientLabel} •{' '}
                      {formatCurrencyCompactBRL(day.totalAmount)}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Lateral Detail Panel for Selected Day */}
          <aside
            aria-label="Detalhes das cobranças do dia selecionado"
            className="lg:col-span-5 rounded-xl border border-ink/12 bg-card p-6 lg:sticky lg:top-6"
          >
            {selectedDay ? (
              <div>
                <div className="border-b border-ink/12 pb-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-serif text-xl font-bold text-ink tabular-nums">
                      Dia {String(selectedDay.dayOfMonth).padStart(2, '0')} —{' '}
                      {MONTH_NAMES_PT[viewMonth - 1]}
                    </h2>
                    <span className="text-xs font-semibold text-gold-ink tabular-nums whitespace-nowrap">
                      13h30 às 14h30
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-ink/70 tabular-nums">
                    {selectedDay.clientCount}{' '}
                    {selectedDay.clientCount === 1 ? 'cliente' : 'clientes'} ·
                    Total do dia:{' '}
                    <strong className="font-semibold text-ink">
                      {formatCurrencyBRL(selectedDay.totalAmount)}
                    </strong>
                  </p>
                </div>

                <div className="mt-4 divide-y divide-ink/10 max-h-[600px] overflow-y-auto pr-1">
                  {selectedDay.items.map((item) => {
                    const isPaid = item.status === 'Paga';
                    const isOverdue = item.status === 'Atrasada';

                    return (
                      <div key={item.id} className="py-4 first:pt-1 last:pb-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-ink">
                              {item.clientName}
                            </p>
                            <p className="mt-0.5 text-xs text-ink/65 tabular-nums">
                              Parcela {item.installmentNumber}/
                              {item.totalInstallments} ·{' '}
                              <span
                                className={`font-semibold ${
                                  isPaid
                                    ? 'text-emerald-700'
                                    : isOverdue
                                      ? 'text-red-700'
                                      : 'text-gold-ink'
                                }`}
                              >
                                {item.status}
                              </span>
                            </p>
                          </div>

                          <div className="text-right shrink-0">
                            <p className="font-semibold text-sm text-ink tabular-nums whitespace-nowrap">
                              {formatCurrencyBRL(getInstallmentDisplayAmount(item))}
                            </p>
                            {isPartialInstallment(item) && (
                              <p className="text-[10px] font-medium text-gold-ink tabular-nums whitespace-nowrap">
                                parcial de {formatCurrencyBRL(item.amount)}
                              </p>
                            )}
                          </div>
                        </div>

                        {isPaid ? (
                          <div className="mt-2.5 flex items-center gap-1.5 text-xs text-emerald-800">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span className="tabular-nums">
                              Quitada em{' '}
                              {formatDateBR(item.paidDate ?? item.dueDate)}
                            </span>
                          </div>
                        ) : (
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onQuitarParcela(item)}
                              aria-label={`Quitar parcela de ${item.clientName}`}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-xs font-medium text-white hover:bg-solid/90 whitespace-nowrap shrink-0"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-gold-bright" />
                              Quitar Parcela
                            </button>
                            <button
                              type="button"
                              onClick={() => onAlterarData(item)}
                              aria-label={`Alterar data da parcela de ${item.clientName}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-ink/20 bg-card px-3 py-1.5 text-xs font-medium text-ink hover:bg-sunken whitespace-nowrap shrink-0"
                            >
                              <CalendarClock className="h-3.5 w-3.5 text-ink/65" />
                              Alterar Data
                            </button>
                            {podeCobrar(item.status) && <button
                              type="button"
                              onClick={() => onOpenWhatsApp(item)}
                              aria-label={`Enviar lembrete no WhatsApp para ${item.clientName}`}
                              title="Enviar lembrete no WhatsApp"
                              className="inline-flex items-center gap-1 rounded-lg border border-ink/20 bg-card px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-sunken whitespace-nowrap shrink-0"
                            >
                              <MessageCircle className="h-3.5 w-3.5 text-gold-ink" />
                              WhatsApp
                            </button>}
                          </div>
                        )}

                        {descreverExcecao(item) && (
                          <p className="mt-2 text-[11px] text-ink/70 tabular-nums">
                            {descreverExcecao(item)}
                          </p>
                        )}
                        {isOverdue && !item.excecao && (
                          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-red-700 tabular-nums">
                            <AlertCircle className="h-3 w-3 shrink-0" />
                            Vencimento original: {formatDateBR(item.dueDate)}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-sm text-ink/65">
                Selecione um dia ao lado para ver as cobranças.
              </p>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
