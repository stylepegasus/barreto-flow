import { Titulo } from './flow/ui';
import { dataDeCobranca, descreverExcecao } from '../utils/honorariosLogic';
import { ConferenciaPanel } from './ConferenciaPanel';
import { Dica } from './Dica';
import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSignature,
  FolderOpen,
  MessageCircle,
  RefreshCw,
  UserPlus,
} from 'lucide-react';
import {
  AppsScriptDashboardSnapshot,
  AppsScriptPaymentRow,
  ClientCase,
  InstallmentWithStatus,
  ZapSignCrossReferenceItem,
  ZapSignSignedDoc,
} from '../types/honorarios';
import type {
  PortfolioHealthReport,
  RowParseIssue,
} from '../utils/appsScriptMapper';
import {
  calculateDashboardKPIs,
  calculateMonthlyChartData,
  formatCurrencyBRL,
  formatCurrencyCompactBRL,
  formatDateBR,
  getAttentionTodayList,
  getAvailableMonthOptions,
  getInstallmentDisplayAmount,
  isPartialInstallment,
  safeExternalHttpsUrl,
} from '../utils/honorariosLogic';
import {
  extractPrimarySignerName,
  formatZapSignDateBR,
} from '../utils/zapsignLogic';

interface DashboardViewProps {
  clients: ClientCase[];
  todayISO: string;
  officialDashboard?: AppsScriptDashboardSnapshot | null;
  payments?: AppsScriptPaymentRow[];
  unmatchedZapSignDocs?: ZapSignSignedDoc[];
  unmatchedZapSignItems?: ZapSignCrossReferenceItem[];
  proceduralZapSignCount?: number;
  zapSignSignedCount?: number;
  healthReport?: PortfolioHealthReport | null;
  parseIssues?: RowParseIssue[];
  isSyncing?: boolean;
  isRevalidatingSWR?: boolean;
  onRefreshPortfolio?: () => void;
  onMarkPaid: (item: InstallmentWithStatus) => void;
  onOpenWhatsApp: (item: InstallmentWithStatus) => void;
  onNavigateTab: (tab: 'calendario' | 'clientes' | 'metas') => void;
  onSelectedMonthChange?: (monthKey: string) => void;
  onPrefillZapSignItem?: (item: ZapSignCrossReferenceItem) => void;
}

function Kpi({ nome, valor, linha, dica, alerta }: { nome: string; valor: string; linha?: string; dica: string; alerta?: boolean }) {
  return (
    <div className="rounded-xl border border-ink/12 bg-card p-5">
      <p className="flex items-center gap-2 text-sm text-ink/70">
        {nome} <Dica texto={dica} sobre={nome} />
      </p>
      <p className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${alerta ? 'text-red-800' : 'text-ink'}`}>{valor}</p>
      {linha && <p className="mt-1 text-sm text-ink/65 tabular-nums">{linha}</p>}
    </div>
  );
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  clients,
  todayISO,
  officialDashboard,
  payments = [],
  unmatchedZapSignDocs = [],
  unmatchedZapSignItems,
  proceduralZapSignCount = 0,
  healthReport,
  parseIssues = [],
  isSyncing = false,
  isRevalidatingSWR = false,
  onRefreshPortfolio,
  onMarkPaid,
  onOpenWhatsApp,
  onNavigateTab,
  onSelectedMonthChange,
  onPrefillZapSignItem,
}) => {
  const defaultMonthKey = todayISO.slice(0, 7);
  const [selectedMonthKey, setSelectedMonthKey] =
    useState<string>(defaultMonthKey);

  useEffect(() => {
    onSelectedMonthChange?.(selectedMonthKey);
  }, [selectedMonthKey, onSelectedMonthChange]);
  const [hoveredMonthKey, setHoveredMonthKey] = useState<string | null>(null);
  const [zapSignExpanded, setZapSignExpanded] = useState(false);

  const effectiveParseIssues =
    parseIssues.length > 0 ? parseIssues : (healthReport?.parseIssues ?? []);

  const auditItems: ZapSignCrossReferenceItem[] = useMemo(() => {
    if (unmatchedZapSignItems) return unmatchedZapSignItems;
    return unmatchedZapSignDocs.map((doc) => ({
      doc,
      primarySignerName: extractPrimarySignerName(doc),
      auditStatus: 'missing_in_spreadsheet',
      inSpreadsheet: false,
    }));
  }, [unmatchedZapSignItems, unmatchedZapSignDocs]);

  const monthOptions = useMemo(
    () => getAvailableMonthOptions(clients, todayISO, payments),
    [clients, todayISO, payments]
  );

  const [refYear, refMonth] = selectedMonthKey.split('-').map(Number);
  const kpis = calculateDashboardKPIs(clients, todayISO, selectedMonthKey, {
    officialDashboard,
    payments,
  });
  const chartData = calculateMonthlyChartData(
    clients,
    refYear,
    refMonth,
    payments
  );
  const attentionList = getAttentionTodayList(clients, todayISO);

  const selectedMonthLabel =
    monthOptions.find((m) => m.monthKey === selectedMonthKey)?.label ??
    selectedMonthKey;
  const isCurrentMonth = selectedMonthKey === defaultMonthKey;

  const maxChartValue = Math.max(
    1000,
    ...chartData.map((d) => Math.max(d.previsto, d.recebido))
  );

  const activePoint =
    chartData.find((p) => p.monthKey === hoveredMonthKey) ??
    chartData.find((p) => p.monthKey === selectedMonthKey) ??
    chartData[chartData.length - 1];

  return (
    <div className="space-y-8">
      <Titulo
        sub="O que entrou, o que atrasou e o que vence."
        dica="Vale a planilha oficial. O Bambu só ajusta data e situação da cobrança; a agenda e o Drive servem para conferir."
        acao={
        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <select
              id="dashboard-month-select"
              aria-label="Mês"
              value={selectedMonthKey}
              onChange={(e) => {
                setSelectedMonthKey(e.target.value);
                setHoveredMonthKey(e.target.value);
              }}
              className="rounded-lg border border-ink/20 bg-card px-3 py-1.5 text-xs font-medium text-ink focus:border-gold focus:outline-none"
            >
              {monthOptions.map((opt) => (
                <option key={opt.monthKey} value={opt.monthKey}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {onRefreshPortfolio && (
            <button
              type="button"
              onClick={onRefreshPortfolio}
              disabled={isSyncing}
              data-testid="dashboard-refresh-portfolio-btn"
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink/20 bg-card px-3 py-1.5 text-xs font-medium text-ink hover:border-gold hover:bg-sunken disabled:opacity-55 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 text-gold-ink ${
                  isSyncing || isRevalidatingSWR ? 'animate-spin' : ''
                }`}
              />
              <span>
                {isSyncing
                  ? 'Atualizando...'
                  : isRevalidatingSWR
                    ? 'Sincronizando...'
                    : 'Atualizar'}
              </span>
            </button>
          )}
        </div>
        }
      >
        Honorários
      </Titulo>

      {/* Discrete ZapSign Unmatched Audit Notice */}
      {auditItems.length > 0 && (
        <div
          role="status"
          data-testid="dashboard-zapsign-banner"
          className="rounded-xl border border-gold bg-card px-4 py-3 text-xs text-ink space-y-3"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <FileSignature className="mt-0.5 h-4 w-4 shrink-0 text-gold-ink" />
              <span>
                <strong className="font-semibold">
                  {auditItems.length}{' '}
                  {auditItems.length === 1
                    ? 'contrato assinado no ZapSign'
                    : 'contratos assinados no ZapSign'}
                </strong>{' '}
                fora da planilha{' '}
                <Dica
                  sobre="contratos do ZapSign"
                  texto={`Um por cliente, sem as pastas de encerrados.${proceduralZapSignCount > 0 ? ` ${proceduralZapSignCount} documentos processuais ficaram de fora.` : ''}`}
                />
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setZapSignExpanded((prev) => !prev)}
                aria-expanded={zapSignExpanded}
                data-testid="dashboard-zapsign-toggle-btn"
                className="inline-flex items-center gap-1 rounded-md border border-ink/20 bg-sunken px-2.5 py-1 text-[11px] font-medium text-ink hover:border-gold hover:bg-card whitespace-nowrap"
              >
                <span>
                  {zapSignExpanded
                    ? 'Ocultar lista'
                    : `Ver lista (${auditItems.length})`}
                </span>
                {zapSignExpanded ? (
                  <ChevronUp className="h-3 w-3 text-gold-ink" />
                ) : (
                  <ChevronDown className="h-3 w-3 text-gold-ink" />
                )}
              </button>
            </div>
          </div>

          {zapSignExpanded && (
            <ul className="max-h-72 overflow-y-auto divide-y divide-ink/10 rounded-lg border border-ink/10 bg-sunken/60">
              {auditItems.map((item) => {
                const signedDateLabel = formatZapSignDateBR(item.doc.signedAt);
                const cleanName =
                  item.extractedProfile?.cleanName || item.primarySignerName;
                const cpfLabel = item.extractedProfile?.cpf;
                return (
                  <li
                    key={item.doc.token}
                    className="flex flex-col gap-2 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-ink">
                          {cleanName}
                        </p>
                        {cpfLabel && (
                          <span className="text-[10px] text-ink/60 tabular-nums">
                            CPF {cpfLabel}
                          </span>
                        )}
                        {signedDateLabel && (
                          <span className="text-[10px] text-ink/60 tabular-nums">
                            Assinado em {signedDateLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-ink/65 truncate">
                        Documento: {item.doc.name}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {item.driveFolder &&
                        safeExternalHttpsUrl(item.driveFolder.urlPasta) ? (
                          <a
                            href={safeExternalHttpsUrl(item.driveFolder.urlPasta)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-gold/70 bg-card px-2 py-0.5 text-[10px] font-medium text-ink hover:border-gold-ink"
                          >
                            <FolderOpen className="h-3 w-3 text-gold-ink" />
                            Pasta Drive encontrada ({item.driveFolder.etapa})
                            <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                          </a>
                        ) : (
                          <span className="inline-flex items-center rounded border border-ink/15 bg-card/70 px-2 py-0.5 text-[10px] text-ink/60">
                            Sem pasta no Drive
                          </span>
                        )}
                        {item.calendarMatch && (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-700/30 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-900">
                            <CalendarDays className="h-3 w-3 text-emerald-700" />
                            Evento no Calendar ({item.calendarMatch.eventCount})
                          </span>
                        )}
                        <span className="inline-flex items-center rounded border border-amber-700/25 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-900">
                          Não encontrado na planilha
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {onPrefillZapSignItem && (
                        <button
                          type="button"
                          onClick={() => onPrefillZapSignItem(item)}
                          className="inline-flex items-center gap-1 rounded-md bg-solid px-2.5 py-1 text-[11px] font-medium text-gold-bright hover:bg-solid/90 whitespace-nowrap"
                        >
                          <UserPlus className="h-3 w-3" />
                          Pré-preencher cadastro
                        </button>
                      )}
                      {safeExternalHttpsUrl(item.doc.signedFileUrl) && (
                        <a
                          href={safeExternalHttpsUrl(item.doc.signedFileUrl)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-ink/20 bg-card px-2.5 py-1 text-[11px] font-medium text-gold-ink hover:border-gold whitespace-nowrap"
                        >
                          Ver PDF
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {healthReport && (
        <ConferenciaPanel relatorio={healthReport} celulas={effectiveParseIssues} hojeISO={todayISO} />
      )}

      <section aria-label="Indicadores principais" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Kpi
          nome="Total a receber"
          valor={formatCurrencyBRL(kpis.totalAReceber)}
          linha={kpis.totalACobrar < kpis.totalAReceber ? `A cobrar: ${formatCurrencyBRL(kpis.totalACobrar)}` : undefined}
          dica={[
            `Total da planilha oficial${(kpis.saldoSemData ?? 0) > 0 ? `, com ${formatCurrencyBRL(kpis.saldoSemData ?? 0)} sem data` : ''}.`,
            kpis.aguardandoBaixaValor > 0 ? `Pago, falta baixa: ${formatCurrencyBRL(kpis.aguardandoBaixaValor)}.` : '',
            kpis.foraDaCobrancaValor > 0 ? `Fora da cobrança: ${formatCurrencyBRL(kpis.foraDaCobrancaValor)}.` : '',
            (kpis.creditoAVincular ?? 0) > 0 ? `Crédito a vincular: ${formatCurrencyBRL(kpis.creditoAVincular ?? 0)}.` : '',
          ].filter(Boolean).join(' ')}
        />
        <Kpi
          nome="Recebido no mês"
          valor={formatCurrencyBRL(kpis.recebidoNoMes)}
          linha={`de ${formatCurrencyBRL(kpis.previstoNoMes)} previstos`}
          dica={`Aba Pagamentos, com juros e parciais.${(kpis.totalJaRecebido ?? 0) > 0 ? ` Desde o início: ${formatCurrencyBRL(kpis.totalJaRecebido ?? 0)}.` : ''}`}
        />
        <Kpi
          nome="Em atraso"
          valor={formatCurrencyBRL(kpis.parcelasEmAtrasoValor)}
          linha={`${kpis.parcelasEmAtrasoCount} ${kpis.parcelasEmAtrasoCount === 1 ? 'parcela' : 'parcelas'}${isCurrentMonth ? '' : ` em ${selectedMonthLabel}`}`}
          dica="Vencidas e não pagas, sem as realinhadas, as pagas no Bambu e as fora da cobrança."
          alerta={kpis.parcelasEmAtrasoCount > 0}
        />
        <Kpi
          nome="Vence em 7 dias"
          valor={formatCurrencyBRL(kpis.vencimentosSemanaValor)}
          linha={`${kpis.vencimentosSemanaCount} ${kpis.vencimentosSemanaCount === 1 ? 'parcela' : 'parcelas'}`}
          dica="De hoje até daqui a 7 dias, pela data de cobrança."
        />
        <Kpi
          nome="Ticket médio"
          valor={formatCurrencyBRL(kpis.ticketMedioCarteira)}
          linha={`${clients.filter((c) => !c.isCanceled).length} clientes ativos`}
          dica="Média dos contratos ativos com valor cadastrado."
        />
        <Kpi
          nome="Adimplência"
          valor={`${kpis.taxaAdimplencia.toFixed(1).replace('.', ',')}%`}
          linha={isCurrentMonth ? undefined : selectedMonthLabel}
          dica="Parcelas pagas entre todas as que já venceram na planilha oficial."
        />
      </section>

      {/* Main Content Split: Chart + Atenção Hoje */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* Monthly Bar Chart: Previsto vs. Recebido */}
        <section
          aria-label="Comparativo mensal Previsto vs. Recebido"
          className="xl:col-span-5 rounded-xl border border-ink/12 bg-card p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="font-serif text-lg font-bold text-ink">Previsto e recebido</h2>

            <div className="flex items-center gap-4 text-xs text-ink/75">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-ink/45" />
                Previsto
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-gold" />
                Recebido
              </span>
            </div>
          </div>

          {/* Focused Month Readout */}
          {activePoint && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sunken px-4 py-2.5 text-xs">
              <span className="font-semibold text-ink">
                {activePoint.label}
              </span>
              <div className="flex items-center gap-4 tabular-nums">
                <span className="text-ink/75">
                  Previsto:{' '}
                  <strong className="text-ink">
                    {formatCurrencyBRL(activePoint.previsto)}
                  </strong>
                </span>
                <span className="text-ink/75">
                  Recebido:{' '}
                  <strong className="text-gold-ink">
                    {formatCurrencyBRL(activePoint.recebido)}
                  </strong>
                </span>
              </div>
            </div>
          )}

          {/* Accessible Bar Chart */}
          <div
            className="mt-6 grid grid-cols-6 gap-2 sm:gap-3 items-end h-56 pt-4 border-b border-ink/12 pb-2"
            data-testid="monthly-bar-chart"
          >
            {chartData.map((point) => {
              const prevHeightPct = Math.round(
                (point.previsto / maxChartValue) * 100
              );
              const recHeightPct = Math.round(
                (point.recebido / maxChartValue) * 100
              );
              const isSelected = activePoint?.monthKey === point.monthKey;

              return (
                <button
                  key={point.monthKey}
                  type="button"
                  onMouseEnter={() => setHoveredMonthKey(point.monthKey)}
                  onFocus={() => setHoveredMonthKey(point.monthKey)}
                  onClick={() => setHoveredMonthKey(point.monthKey)}
                  aria-label={`${point.label}: Previsto ${formatCurrencyBRL(point.previsto)}, Recebido ${formatCurrencyBRL(point.recebido)}`}
                  className={`group flex h-full flex-col justify-end items-center rounded-md px-1 pt-2 transition-colors focus-visible:outline-2 focus-visible:outline-gold ${
                    isSelected ? 'bg-sunken' : 'hover:bg-sunken/70'
                  }`}
                >
                  <div className="flex w-full flex-1 items-end justify-center gap-1.5 px-1">
                    <div
                      className="w-3.5 sm:w-4 rounded-t bg-ink/45 transition-all duration-200"
                      style={{
                        height:
                          point.previsto > 0
                            ? `${Math.max(4, prevHeightPct)}%`
                            : '0%',
                      }}
                    />
                    <div
                      className="w-3.5 sm:w-4 rounded-t bg-gold transition-all duration-200"
                      style={{
                        height:
                          point.recebido > 0
                            ? `${Math.max(4, recHeightPct)}%`
                            : '0%',
                      }}
                    />
                  </div>
                  <span className="mt-2 text-[11px] font-medium text-ink/70 tabular-nums whitespace-nowrap">
                    {point.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between text-[11px] text-ink/55 tabular-nums">
            <span>Escala até {formatCurrencyCompactBRL(maxChartValue)}</span>
            <button
              type="button"
              onClick={() => onNavigateTab('metas')}
              className="font-medium text-gold-ink hover:text-ink underline underline-offset-4"
            >
              Ver metas
            </button>
          </div>
        </section>

        {/* Lista Rápida: Atenção Hoje */}
        <section
          aria-label="Cobrar hoje"
          className="xl:col-span-7 rounded-xl border border-ink/12 bg-card p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/12 pb-4">
            <h2 className="font-serif text-lg font-bold text-ink">
              Cobrar hoje{' '}
              <span className="font-sans text-sm font-normal text-ink/60 tabular-nums">{attentionList.length || ''}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab('calendario')}
              className="text-xs font-medium text-gold-ink hover:text-ink underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Ver calendário
            </button>
          </div>

          {attentionList.length === 0 ? (
            <div className="py-12 text-center">
              <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-700" />
              <p className="mt-3 text-sm text-ink/75">Nenhuma parcela a cobrar hoje.</p>
            </div>
          ) : (
            <div className="divide-y divide-ink/10">
              {attentionList.map((item) => {
                const isOverdue = item.status === 'Atrasada';
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium text-sm text-ink truncate">
                          {item.clientName}
                        </p>
                        <span
                          className={`text-xs font-semibold ${
                            isOverdue ? 'text-red-700' : 'text-gold-ink'
                          }`}
                        >
                          {isOverdue ? 'Atrasada' : 'Vence hoje'}
                        </span>
                      </div>
                      <p className="text-xs text-ink/65 tabular-nums">
                        Parcela {item.installmentNumber}/
                        {item.totalInstallments}, {formatDateBR(dataDeCobranca(item))},{' '}
                        <strong className="font-semibold text-ink">
                          {formatCurrencyBRL(getInstallmentDisplayAmount(item))}
                        </strong>
                        {isPartialInstallment(item) && (
                          <span className="ml-1 text-[11px] text-gold-ink">
                            (saldo parcial de {formatCurrencyBRL(item.amount)})
                          </span>
                        )}
                      </p>
                      {descreverExcecao(item) && (
                        <p className="text-[11px] text-ink/70">{descreverExcecao(item)}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenWhatsApp(item)}
                        aria-label={`Cobrar ${item.clientName} no WhatsApp`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-ink/20 bg-card px-3 py-2 text-xs font-medium text-ink hover:bg-sunken whitespace-nowrap shrink-0"
                      >
                        <MessageCircle className="h-3.5 w-3.5 text-gold-ink" />
                        Cobrar
                      </button>
                      <button
                        type="button"
                        onClick={() => onMarkPaid(item)}
                        aria-label={`Marcar parcela de ${item.clientName} como paga`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-2 text-xs font-medium text-white hover:bg-solid/90 whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 text-gold-bright" />
                        Paga
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
