/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { dataDeCobranca } from '../utils/honorariosLogic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, X } from 'lucide-react';
import {
  ActiveTab,
  AppsScriptCalendarEventRow,
  AppsScriptContractRow,
  AppsScriptDashboardSnapshot,
  AppsScriptDriveEtapaRow,
  AppsScriptPaymentRow,
  AppsScriptSyncResult,
  AppsScriptZapSignRefRow,
  ChatMessage,
  ClientCase,
  DriveArchitectureSummary,
  DriveFileItem,
  InstallmentWithStatus,
  SimulatorInputs,
  SimulatorPresetId,
  SyncConfig,
  WorkspaceArchitectureSnapshot,
  ZapSignCrossReferenceItem,
  ZapSignSignedDoc,
  ZapSignState,
} from '../types/honorarios';
import {
  formatCurrencyBRL,
  formatDateBR,
  getInstallmentDisplayAmount,
  getTodayISO,
  isPartialInstallment,
  markInstallmentPaid,
  rescheduleInstallment,
} from '../utils/honorariosLogic';
import { toSafeUiErrorMessage } from '../utils/uiSafety';
import {
  buildProjectionsChartData,
  calculateSimulatorOutputs,
  computePortfolioBaseline,
  DEFAULT_MONTHLY_GOAL,
  getMonthSequence,
  getPresetSimulatorInputs,
} from '../utils/projectionsLogic';
import { matchZapSignToClients } from '../utils/zapsignLogic';
import { AssistantContextExtras } from '../utils/assistantContext';
import { parseSheetTabToClients } from '../utils/sheetArchitecture';
import {
  runPortfolioHealthCheck,
  type EnrichedAppsScriptSyncResult,
  type EnrichedClientCase,
  type PortfolioHealthReport,
  type RowParseIssue,
} from '../utils/appsScriptMapper';
import { createDemoClients } from '../data/demoData';
import {
  getFirebaseIdToken,
  getWorkspaceAccessToken,
  signInWithGoogleWorkspace,
} from '../services/googleAuth';
import {
  discoverBarretoWorkspace,
  executeAtomicClientRegistration,
  executeAtomicInstallmentPayment,
  executeAtomicRetryAction,
  definirAgendaCobrancas,
  fetchWorkspaceStatusAuthenticated,
  getCachedAppsScriptSync,
  inspectAndFetchGoogleSheet,
  invalidateServerWorkspaceCache,
  syncCalendarBillingEvent,
  syncWorkspaceWithSWR,
  updateInstallmentInGoogleSheet,
  type AtomicRetryAction,
  type WorkspaceRuntimeStatus,
} from '../services/googleWorkspace';
import { DashboardView } from './DashboardView';
import { CalendarView } from './CalendarView';
import { ClientsView } from './ClientsView';
import { ProjectionsView } from './ProjectionsView';
import { SettingsView } from './SettingsView';
import { ConfirmDialog } from './ConfirmDialog';
import { WhatsAppModal } from './WhatsAppModal';
import { RescheduleModal } from './RescheduleModal';
import {
  AssistantChatWidget,
  PendingDocumentAnalysisRequest,
} from './AssistantChatWidget';
import {
  ZapSignPrefilledClientDraft,
  ZapSignRegistrationModal,
} from './ZapSignRegistrationModal';

const STORAGE_CONFIG_KEY = 'barreto_honorarios_config_v1';

// Clientes fictícios só existem no servidor de desenvolvimento, com ?demo= no
// endereço. Em uso real, sem leitura da planilha não há número nenhum na tela.
const DEMO_LOCAL =
  import.meta.env.DEV && new URLSearchParams(window.location.search).has('demo');
const clientesIniciais = (hoje: string): EnrichedClientCase[] =>
  import.meta.env.DEV && DEMO_LOCAL ? createDemoClients(hoje) : [];
const STORAGE_GOALS_KEY = 'barreto_honorarios_goals_v1';
const STORAGE_SIMULATOR_KEY = 'barreto_honorarios_simulator_v1';
const STORAGE_ZAPSIGN_LINKS_KEY = 'barreto_honorarios_zapsign_links_v1';

// Aggressive SWR policy for the official Google Sheets SSOT ("Barreto — Honorários (Ads Família)")
const SSOT_SWR_FRESH_TTL_MS = 15_000; // 15s fresh window before background revalidation
const SSOT_SWR_MAX_STALE_MS = 24 * 60 * 60_000; // 24h instant stale-while-revalidate window
const SSOT_REVALIDATE_COOLDOWN_MS = 10_000; // Minimum 10s interval between focus/tab triggers

interface PendingConfirmAction {
  type: 'pay' | 'reschedule';
  item: InstallmentWithStatus;
  newDueDateISO?: string;
}

interface PendingAtomicRetryItem {
  id: string;
  clientName: string;
  action: AtomicRetryAction;
  lastError?: string;
}

interface HonorariosAppProps {
  email: string;
  serverReadOnlyMode: boolean;
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onSignOut: () => Promise<void>;
}

/** Telas de honorários. Só são montadas para quem tem a permissão. */
// Aba avulsa escolhida à mão: só planilha, sem Drive nem agenda.
const LEITURA_ABA_AVULSA = {
  agendaLeitura: {
    status: 'nao_configurada' as const,
    motivo: 'Aba avulsa carregada direto da planilha.',
  },
};

export default function HonorariosApp({
  email,
  serverReadOnlyMode,
  activeTab,
  onSelectTab: setActiveTab,
  onSignOut,
}: HonorariosAppProps) {
  const todayISO = useMemo(() => getTodayISO(), []);

  const initialBootstrap = useMemo(() => {
    let savedConfig: Partial<SyncConfig> | null = null;
    try {
      const saved = localStorage.getItem(STORAGE_CONFIG_KEY);
      if (saved) {
        savedConfig = JSON.parse(saved) as Partial<SyncConfig>;
      }
    } catch {
      // ignore storage errors
    }

    const initialConfig: SyncConfig = {
      appsScriptUrl: '',
      spreadsheetId: savedConfig?.spreadsheetId ?? '',
      spreadsheetName:
        savedConfig?.spreadsheetName ?? 'Barreto — Honorários (Ads Família)',
      driveRootFolderName: 'Clientes Tráfego Pago',
      lastSyncedAt: null,
      sourceMode: 'demo',
      readOnlyMode: serverReadOnlyMode || (savedConfig?.readOnlyMode ?? true),
    };

    return {
      initialConfig,
    };
  }, []);


  const [config, setConfig] = useState<SyncConfig>(
    () => initialBootstrap.initialConfig
  );

  const [clients, setClients] = useState<EnrichedClientCase[]>(() =>
    clientesIniciais(todayISO)
  );

  const [sheetTabTitle, setSheetTabTitle] = useState<string>('Página1');
  const [architectureSnapshot, setArchitectureSnapshot] =
    useState<WorkspaceArchitectureSnapshot | null>(null);
  const [appsScriptSummary, setAppsScriptSummary] = useState<
    AppsScriptSyncResult['summary'] | null
  >(null);
  const [runtimeStatus, setRuntimeStatus] =
    useState<WorkspaceRuntimeStatus | null>(null);
  const [isLoadingRuntimeStatus, setIsLoadingRuntimeStatus] = useState(false);
  const [parseIssues, setParseIssues] = useState<RowParseIssue[]>([]);
  const [healthReport, setHealthReport] =
    useState<PortfolioHealthReport | null>(null);
  const [isRevalidatingSWR, setIsRevalidatingSWR] = useState(false);
  const [pendingRetryActions, setPendingRetryActions] = useState<
    PendingAtomicRetryItem[]
  >([]);
  const [retryingActionId, setRetryingActionId] = useState<string | null>(null);
  const [cachedTabRowsByTitle, setCachedTabRowsByTitle] = useState<
    Record<string, unknown[][]>
  >({});
  const [cachedDriveSummary, setCachedDriveSummary] =
    useState<DriveArchitectureSummary | null>(null);

  const googleUserEmail = email;
  const [googleConnected, setGoogleConnected] = useState(() =>
    Boolean(getWorkspaceAccessToken())
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [whatsAppItem, setWhatsAppItem] =
    useState<InstallmentWithStatus | null>(null);
  const [rescheduleItem, setRescheduleItem] =
    useState<InstallmentWithStatus | null>(null);
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingConfirmAction | null>(null);
  const [isSavingAction, setIsSavingAction] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const [calendarEvents, setCalendarEvents] = useState<
    AppsScriptCalendarEventRow[]
  >([]);
  const [driveEtapas, setDriveEtapas] = useState<AppsScriptDriveEtapaRow[]>([]);
  const [officialDashboard, setOfficialDashboard] =
    useState<AppsScriptDashboardSnapshot | null>(null);
  const [paymentsLedger, setPaymentsLedger] = useState<AppsScriptPaymentRow[]>(
    []
  );
  const [contractsRef, setContractsRef] = useState<AppsScriptContractRow[]>([]);
  const [zapSignRefs, setZapSignRefs] = useState<AppsScriptZapSignRefRow[]>([]);
  const [isAutoSyncing, setIsAutoSyncing] = useState(false);
  const [autoSyncError, setAutoSyncError] = useState<string | null>(null);
  const autoSyncTriggeredRef = useRef(false);
  const isMountedRef = useRef(true);
  const syncRequestSeqRef = useRef(0);
  const isSyncingRef = useRef(false);
  const isRevalidatingRef = useRef(false);
  const lastBackgroundRevalidateAtRef = useRef(0);
  const prevActiveTabRef = useRef<ActiveTab>('dashboard');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [pendingDocumentRequest, setPendingDocumentRequest] =
    useState<PendingDocumentAnalysisRequest | null>(null);
  const [zapSignPrefillItem, setZapSignPrefillItem] =
    useState<ZapSignCrossReferenceItem | null>(null);
  const [manualZapSignLinks, setManualZapSignLinks] = useState<
    Record<string, string>
  >(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ZAPSIGN_LINKS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, string>;
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });

  const currentMonthKey = todayISO.slice(0, 7);
  const [dashboardSelectedMonthKey, setDashboardSelectedMonthKey] =
    useState<string>(currentMonthKey);
  const [clientsSessionContext, setClientsSessionContext] = useState<{
    search: string;
    stage: string;
    modality: string;
    focusedClientName: string | null;
  }>({
    search: '',
    stage: 'Todas',
    modality: 'Todas',
    focusedClientName: null,
  });

  const baseline = useMemo(
    () => computePortfolioBaseline(clients, todayISO),
    [clients, todayISO]
  );

  const [goalsByMonth, setGoalsByMonth] = useState<Record<string, number>>(
    () => {
      try {
        const saved = localStorage.getItem(STORAGE_GOALS_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as Record<string, number>;
          if (parsed && typeof parsed === 'object') {
            return parsed;
          }
        }
      } catch {
        // ignore storage errors
      }
      return {};
    }
  );

  const [activePreset, setActivePreset] = useState<
    SimulatorPresetId | 'custom'
  >(() => {
    try {
      const saved = localStorage.getItem(STORAGE_SIMULATOR_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          preset?: SimulatorPresetId | 'custom';
        };
        if (parsed.preset) return parsed.preset;
      }
    } catch {
      // ignore storage errors
    }
    return 'meta';
  });

  const [simulatorInputs, setSimulatorInputs] = useState<SimulatorInputs>(
    () => {
      try {
        const saved = localStorage.getItem(STORAGE_SIMULATOR_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as {
            inputs?: Partial<SimulatorInputs>;
          };
          if (parsed.inputs && typeof parsed.inputs.monthlyAdsSpend === 'number') {
            return {
              ...getPresetSimulatorInputs('meta', baseline),
              ...parsed.inputs,
            };
          }
        }
      } catch {
        // ignore storage errors
      }
      return getPresetSimulatorInputs('meta', baseline);
    }
  );

  const [zapSignState, setZapSignState] = useState<ZapSignState>({
    configured: false,
    loading: false,
    docs: [],
    error: null,
    lastFetchedAt: null,
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(config));
    } catch {
      // ignore storage errors
    }
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_GOALS_KEY, JSON.stringify(goalsByMonth));
    } catch {
      // ignore storage errors
    }
  }, [goalsByMonth]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_SIMULATOR_KEY,
        JSON.stringify({ preset: activePreset, inputs: simulatorInputs })
      );
    } catch {
      // ignore storage errors
    }
  }, [activePreset, simulatorInputs]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_ZAPSIGN_LINKS_KEY,
        JSON.stringify(manualZapSignLinks)
      );
    } catch {
      // ignore storage errors
    }
  }, [manualZapSignLinks]);

  const fetchZapSignSigned = useCallback(
    async (forceRefresh = false) => {
        const idToken = await getFirebaseIdToken();
      if (!idToken) return;

      setZapSignState((prev) => ({ ...prev, loading: true, error: null }));
      try {
        const res = await fetch(
          `/api/zapsign/signed${forceRefresh ? '?force=true' : ''}`,
          {
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
          }
        );
      const payload = (await res.json().catch(() => ({}))) as {
        configured?: boolean;
        docs?: ZapSignSignedDoc[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(
          payload.error || 'Erro ao consultar documentos assinados no ZapSign.'
        );
      }
      setZapSignState({
        configured: Boolean(payload.configured),
        loading: false,
        docs: Array.isArray(payload.docs) ? payload.docs : [],
        error: null,
        lastFetchedAt: new Date().toISOString(),
      });
    } catch (err: unknown) {
      setZapSignState((prev) => ({
        ...prev,
        loading: false,
        error: toSafeUiErrorMessage(err, 'Falha ao consultar o ZapSign.'),
      }));
    }
  }, []);

  const fetchRuntimeStatus = useCallback(async () => {
    setIsLoadingRuntimeStatus(true);
    try {
      const idToken = await getFirebaseIdToken();
      if (!idToken) return;
      const status = await fetchWorkspaceStatusAuthenticated(idToken);
      definirAgendaCobrancas(status.integrations.googleCloudNative.calendarId);
      if (isMountedRef.current) {
        setRuntimeStatus(status);
      }
    } catch {
      // Non-blocking status check
    } finally {
      if (isMountedRef.current) {
        setIsLoadingRuntimeStatus(false);
      }
    }
  }, []);

  useEffect(() => {
    if (DEMO_LOCAL) return;
    void fetchZapSignSigned();
    void fetchRuntimeStatus();
  }, [fetchZapSignSigned, fetchRuntimeStatus]);

  const showToast = useCallback((msg: string) => {
    setActionFeedback(msg);
    setTimeout(() => {
      setActionFeedback((curr) => (curr === msg ? null : curr));
    }, 5000);
  }, []);

  const invalidateWorkspaceCaches = useCallback(async () => {
    const idToken = await getFirebaseIdToken().catch(() => null);
    await invalidateServerWorkspaceCache(idToken);
  }, []);

  const enqueueAtomicRetryActions = useCallback(
    (clientName: string, retryActions: AtomicRetryAction[]) => {
      if (retryActions.length === 0) return;
      const stamped = Date.now();
      setPendingRetryActions((prev) => [
        ...retryActions.map((action, idx) => ({
          id: `retry-${stamped}-${idx}-${action.step}`,
          clientName,
          action,
        })),
        ...prev,
      ]);
    },
    []
  );

  const handleSyncGoogleWorkspace = async (
    customSpreadsheetId?: string,
    overrideToken?: string,
    preferredTabTitle?: string
  ) => {
    const token = overrideToken ?? getWorkspaceAccessToken();
    if (!token) {
      setSyncMessage({
        type: 'error',
        text: 'Faça login com sua conta Google antes de ler a planilha.',
      });
      return;
    }

    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const discovery = await discoverBarretoWorkspace(
        token,
        config.spreadsheetName,
        config.driveRootFolderName
      );
      const targetSpreadsheetId =
        customSpreadsheetId || discovery.spreadsheetId;

      setCachedDriveSummary(discovery.driveSummary);

      if (!targetSpreadsheetId) {
        setSyncMessage({
          type: 'error',
          text: 'Nenhuma planilha chamada "Barreto — Honorários (Ads Família)" foi encontrada no Google Drive desta conta. Informe o ID manualmente.',
        });
        return;
      }

      const sheetResult = await inspectAndFetchGoogleSheet(
        token,
        targetSpreadsheetId,
        discovery.driveSummary,
        preferredTabTitle
      );

      const parsedInstallmentsCount = sheetResult.clients.reduce(
        (sum, c) => sum + c.installments.length,
        0
      );

      setCachedTabRowsByTitle(sheetResult.tabRowsByTitle);
      setArchitectureSnapshot({
        inspectedAt: new Date().toISOString(),
        spreadsheetId: targetSpreadsheetId,
        spreadsheetTitle: sheetResult.spreadsheetTitle,
        activeTabTitle: sheetResult.activeTabTitle,
        tabs: sheetResult.tabs,
        drive: discovery.driveSummary,
        parsedClientsCount: sheetResult.clients.length,
        parsedInstallmentsCount,
      });

      setSheetTabTitle(sheetResult.activeTabTitle);

      if (sheetResult.clients.length === 0) {
        setSyncMessage({
          type: 'error',
          text: `Nenhum cliente na aba "${sheetResult.activeTabTitle}". Escolha outra aba abaixo.`,
        });
        return;
      }

      if (sheetResult.relationalSync) {
        const rel = sheetResult.relationalSync;
        setClients(rel.clients);
        setCalendarEvents(rel.calendarEvents);
        setOfficialDashboard(rel.officialDashboard ?? null);
        setPaymentsLedger(rel.payments ?? []);
        setContractsRef(rel.contracts ?? []);
        setZapSignRefs(rel.zapSignRefs ?? []);
        setDriveEtapas(rel.driveEtapas);
        setAppsScriptSummary(rel.summary);
        setParseIssues(rel.parseIssues);
        setHealthReport(rel.healthReport);
      } else {
        const wsHealthReport = runPortfolioHealthCheck(
          sheetResult.clients,
          [],
          [],
          [],
          LEITURA_ABA_AVULSA
        );
        const enrichedClients: EnrichedClientCase[] = sheetResult.clients.map(
          (c) => ({
            ...c,
            syncWarnings: wsHealthReport.warningsByClientId[c.id] ?? [],
            healthCheck: wsHealthReport.healthByClientId[c.id],
          })
        );

        setClients(enrichedClients);
        setOfficialDashboard(null);
        setPaymentsLedger([]);
        setContractsRef([]);
        setZapSignRefs([]);
        setParseIssues(wsHealthReport.parseIssues);
        setHealthReport(wsHealthReport);
      }
      setConfig((prev) => ({
        ...prev,
        spreadsheetId: targetSpreadsheetId,
        spreadsheetName: sheetResult.spreadsheetTitle,
        lastSyncedAt: new Date().toISOString(),
        sourceMode: 'google_workspace',
      }));
      setSyncMessage({
        type: 'success',
        text: sheetResult.relationalSync
          ? `Planilha lida: ${sheetResult.relationalSync.summary.clientesCount} clientes, ${sheetResult.relationalSync.summary.parcelasCount} parcelas e ${sheetResult.relationalSync.summary.pagamentosCount ?? 0} pagamentos.`
          : `Aba "${sheetResult.activeTabTitle}" lida: ${sheetResult.clients.length} clientes e ${parsedInstallmentsCount} parcelas.`,
      });
    } catch (err: unknown) {
      setSyncMessage({
        type: 'error',
        text: toSafeUiErrorMessage(
          err,
          'Erro ao ler os dados no Google Sheets e Google Drive.'
        ),
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSelectSheetTab = (tabTitle: string) => {
    const rows = cachedTabRowsByTitle[tabTitle];
    if (!rows || !architectureSnapshot) return;

    const parsedClients = parseSheetTabToClients(
      rows,
      cachedDriveSummary ?? undefined,
      todayISO
    );
    const parsedInstallmentsCount = parsedClients.reduce(
      (sum, c) => sum + c.installments.length,
      0
    );

    setSheetTabTitle(tabTitle);
    setArchitectureSnapshot((prev) =>
      prev
        ? {
            ...prev,
            activeTabTitle: tabTitle,
            parsedClientsCount: parsedClients.length,
            parsedInstallmentsCount,
          }
        : null
    );

    if (parsedClients.length > 0) {
      const tabHealthReport = runPortfolioHealthCheck(
        parsedClients,
        [],
        [],
        [],
        LEITURA_ABA_AVULSA
      );
      const enrichedTabClients: EnrichedClientCase[] = parsedClients.map(
        (c) => ({
          ...c,
          syncWarnings: tabHealthReport.warningsByClientId[c.id] ?? [],
          healthCheck: tabHealthReport.healthByClientId[c.id],
        })
      );
      setClients(enrichedTabClients);
      setParseIssues(tabHealthReport.parseIssues);
      setHealthReport(tabHealthReport);
      setConfig((prev) => ({
        ...prev,
        sourceMode: 'google_workspace',
        lastSyncedAt: new Date().toISOString(),
      }));
      setSyncMessage({
        type: 'success',
        text: `Aba "${tabTitle}" carregada no painel (${parsedClients.length} clientes, ${parsedInstallmentsCount} parcelas).`,
      });
    } else {
      setSyncMessage({
        type: 'error',
        text: `A aba "${tabTitle}" não tem colunas de clientes e valores.`,
      });
    }
  };

  const handleToggleReadOnlyMode = (readOnly: boolean) => {
    if (serverReadOnlyMode && !readOnly) {
      setConfig((prev) => ({ ...prev, readOnlyMode: true }));
      showToast(
        'O servidor mantém a somente leitura ligada.'
      );
      return;
    }
    setConfig((prev) => ({ ...prev, readOnlyMode: readOnly }));
    showToast(
      readOnly
        ? 'Somente leitura ligada.'
        : 'Somente leitura desligada: baixas e datas mudam a planilha e a agenda.'
    );
  };

  const handleGoogleSignIn = async () => {
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const { accessToken } = await signInWithGoogleWorkspace();
      setGoogleConnected(true);
      await handleSyncGoogleWorkspace(undefined, accessToken);
    } catch (err: unknown) {
      setSyncMessage({
        type: 'error',
        text: toSafeUiErrorMessage(
          err,
          'Não foi possível concluir o login com o Google.'
        ),
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const applyAppsScriptSyncResult = useCallback(
    (
      result: EnrichedAppsScriptSyncResult,
      meta?: { fromCache?: boolean; isStale?: boolean; isBackground?: boolean }
    ) => {
      if (result.clients.length === 0) {
        const emptyMsg =
          'O servidor respondeu, mas não retornou registros de clientes.';
        setAutoSyncError(emptyMsg);
        setSyncMessage({
          type: 'error',
          text: emptyMsg,
        });
        return false;
      }
      setClients(result.clients);
      setCalendarEvents(result.calendarEvents);
      setDriveEtapas(result.driveEtapas);
      setOfficialDashboard(result.officialDashboard ?? null);
      setPaymentsLedger(result.payments ?? []);
      setContractsRef(result.contracts ?? []);
      setZapSignRefs(result.zapSignRefs ?? []);
      setAppsScriptSummary(result.summary);
      setParseIssues(result.parseIssues ?? []);
      setHealthReport(result.healthReport ?? null);
      setAutoSyncError(null);
      setConfig((prev) => ({
        ...prev,
        appsScriptUrl: '',
        lastSyncedAt: new Date().toISOString(),
        sourceMode: 'apps_script',
      }));

      const agendaLida =
        result.healthReport?.calendarAudit?.verificavel ?? false;

      setSyncMessage({
        type: 'success',
        text: `${meta?.isStale ? 'Leitura anterior' : 'Planilha lida'}: ${result.summary.clientesCount} clientes e ${result.summary.parcelasCount} parcelas. ${agendaLida ? 'Agenda conferida.' : 'Agenda NÃO conferida.'}`,
      });
      return true;
    },
    []
  );

  const handleSyncAppsScript = useCallback(
    async (options?: { forceRefresh?: boolean; background?: boolean }) => {
      const forceRefresh = options?.forceRefresh ?? false;
      const isBackground = options?.background ?? false;
      const requestSeq = ++syncRequestSeqRef.current;

      if (isBackground) {
        isRevalidatingRef.current = true;
        setIsRevalidatingSWR(true);
      } else {
        isSyncingRef.current = true;
        setIsSyncing(true);
        setSyncMessage(null);
        setAutoSyncError(null);
      }

      try {
        const swrResult = await syncWorkspaceWithSWR(getFirebaseIdToken, {
          forceRefresh,
          freshTtlMs: SSOT_SWR_FRESH_TTL_MS,
          maxStaleMs: SSOT_SWR_MAX_STALE_MS,
          onRevalidated: (fresh) => {
            if (!isMountedRef.current || requestSeq !== syncRequestSeqRef.current) {
              return;
            }
            isRevalidatingRef.current = false;
            setIsRevalidatingSWR(false);
            lastBackgroundRevalidateAtRef.current = Date.now();
            applyAppsScriptSyncResult(fresh, {
              isBackground: true,
            });
          },
          onRevalidationError: () => {
            if (!isMountedRef.current || requestSeq !== syncRequestSeqRef.current) {
              return;
            }
            isRevalidatingRef.current = false;
            setIsRevalidatingSWR(false);
          },
        });

        // Prevent unhandled promise rejection if background revalidation fails on a stale hit
        swrResult.backgroundRevalidation?.catch(() => {});

        if (!isMountedRef.current || requestSeq !== syncRequestSeqRef.current) {
          return;
        }

        isRevalidatingRef.current = swrResult.revalidating;
        setIsRevalidatingSWR(swrResult.revalidating);
        if (!swrResult.revalidating) {
          lastBackgroundRevalidateAtRef.current = Date.now();
        }

        // Apply mapped snapshot immediately (0ms wait on cache hit / stale hit)
        if (!isBackground || !swrResult.fromCache || swrResult.isStale) {
          applyAppsScriptSyncResult(swrResult.data, {
            fromCache: swrResult.fromCache,
            isStale: swrResult.isStale,
            isBackground: isBackground && !swrResult.fromCache,
          });
        }
      } catch (err: unknown) {
        if (!isMountedRef.current) return;
        isRevalidatingRef.current = false;
        setIsRevalidatingSWR(false);
        if (!isBackground) {
          const errorText = toSafeUiErrorMessage(
            err,
            'Não foi possível sincronizar a planilha oficial no servidor.'
          );
          setAutoSyncError(errorText);
          setSyncMessage({
            type: 'error',
            text: errorText,
          });
        }
      } finally {
        if (isMountedRef.current) {
          if (isBackground) {
            if (!isRevalidatingRef.current) {
              setIsRevalidatingSWR(false);
            }
          } else {
            isSyncingRef.current = false;
            setIsSyncing(false);
          }
        }
      }
    },
    [applyAppsScriptSyncResult]
  );

  const triggerBackgroundSsotRevalidation = useCallback(() => {
    if (config.sourceMode === 'google_workspace') return;
    if (isSyncingRef.current || isRevalidatingRef.current) return;

    const now = Date.now();
    if (now - lastBackgroundRevalidateAtRef.current < SSOT_REVALIDATE_COOLDOWN_MS) {
      return;
    }

    const cached = getCachedAppsScriptSync();
    if (cached && now <= cached.freshUntil) {
      return;
    }

    lastBackgroundRevalidateAtRef.current = now;
    void handleSyncAppsScript({
      forceRefresh: false,
      background: true,
    });
  }, [config.sourceMode, handleSyncAppsScript]);

  const handleRefreshPortfolio = useCallback(async () => {
    if (config.sourceMode === 'google_workspace' && googleConnected) {
      await handleSyncGoogleWorkspace(config.spreadsheetId || undefined);
      return;
    }
    await handleSyncAppsScript({ forceRefresh: true });
  }, [
    config.sourceMode,
    config.spreadsheetId,
    googleConnected,
    handleSyncAppsScript,
  ]);

  // Initial aggressive SWR load strictly after authorization (0ms when warm session cache exists)
  useEffect(() => {
    if (!DEMO_LOCAL && !autoSyncTriggeredRef.current) {
      autoSyncTriggeredRef.current = true;
      const warmCache = getCachedAppsScriptSync();
      if (warmCache?.data?.clients?.length) {
        const isStale = Date.now() > warmCache.freshUntil;
        applyAppsScriptSyncResult(warmCache.data, {
          fromCache: true,
          isStale,
        });
        void handleSyncAppsScript({
          forceRefresh: false,
          background: true,
        });
      } else {
        setIsAutoSyncing(true);
        void handleSyncAppsScript({
          forceRefresh: false,
          background: false,
        }).finally(() => {
          setIsAutoSyncing(false);
        });
      }
    }
  }, [applyAppsScriptSyncResult, handleSyncAppsScript]);

  // Agile SWR revalidation when returning to window or browser tab
  useEffect(() => {
    const onFocus = () => {
      triggerBackgroundSsotRevalidation();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerBackgroundSsotRevalidation();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [triggerBackgroundSsotRevalidation]);

  // Refresh runtime Cloud Run status whenever entering Configurações
  useEffect(() => {
    if (activeTab === 'configuracoes') {
      void fetchRuntimeStatus();
    }
  }, [activeTab, fetchRuntimeStatus]);

  // Agile SWR revalidation when navigating back to the Dashboard tab
  useEffect(() => {
    const previousTab = prevActiveTabRef.current;
    prevActiveTabRef.current = activeTab;
    if (previousTab !== 'dashboard' && activeTab === 'dashboard') {
      triggerBackgroundSsotRevalidation();
    }
  }, [activeTab, triggerBackgroundSsotRevalidation]);

  const handleResetDemo = () => {
    const fresh = clientesIniciais(todayISO);
    setClients(fresh);
    setCalendarEvents([]);
    setDriveEtapas([]);
    setOfficialDashboard(null);
    setPaymentsLedger([]);
    setContractsRef([]);
    setZapSignRefs([]);
    setAppsScriptSummary(null);
    setRuntimeStatus(null);
    setParseIssues([]);
    setHealthReport(null);
    setIsRevalidatingSWR(false);
    setPendingRetryActions([]);
    setAutoSyncError(null);
    setConfig((prev) => ({
      ...prev,
      sourceMode: 'demo',
      lastSyncedAt: null,
    }));
    setSyncMessage({
      type: 'success',
      text: 'Dados de teste restaurados.',
    });
  };

  const handleAnalyzeDocument = (client: ClientCase, file: DriveFileItem) => {
    setPendingDocumentRequest({
      requestId: `doc-${file.id}-${Date.now()}`,
      client,
      file,
    });
    setChatOpen(true);
  };

  const requestMarkPaid = (item: InstallmentWithStatus) => {
    setPendingConfirm({ type: 'pay', item });
  };

  const requestRescheduleConfirm = (
    item: InstallmentWithStatus,
    newDueDateISO: string
  ) => {
    setRescheduleItem(null);
    setPendingConfirm({ type: 'reschedule', item, newDueDateISO });
  };

  const executeConfirmedAction = async () => {
    if (!pendingConfirm) return;
    setIsSavingAction(true);

    const { type, item, newDueDateISO } = pendingConfirm;
    const targetClient = clients.find((c) => c.id === item.clientId);

    try {
      const accessToken = getWorkspaceAccessToken();
      let atomicPaymentHandled = false;
      let atomicPaymentToast: string | null = null;
      let updatedDriveFolderUrl: string | undefined;
      let updatedCalendarEventId: string | undefined;

      if (!config.readOnlyMode) {
        if (
          type === 'pay' &&
          accessToken &&
          config.spreadsheetId &&
          targetClient &&
          item.sheetRowNumber
        ) {
          const txResult = await executeAtomicInstallmentPayment({
            accessToken,
            spreadsheetId: config.spreadsheetId,
            sheetTabTitle,
            client: targetClient,
            installment: item,
            paidDateISO: todayISO,
            parentDriveFolderId: cachedDriveSummary?.rootFolderId ?? undefined,
            readOnlyMode: config.readOnlyMode,
          });

          if (!txResult.ssotCommitted) {
            showToast(
              txResult.warnings[0] ??
                'A baixa não foi gravada na planilha oficial.'
            );
            return;
          }

          atomicPaymentHandled = true;
          updatedDriveFolderUrl = txResult.data?.driveFolderUrl;
          updatedCalendarEventId = txResult.data?.calendarEventId;
          void invalidateWorkspaceCaches();

          if (txResult.partialFailure && txResult.retryActions.length > 0) {
            enqueueAtomicRetryActions(
              targetClient.fullName,
              txResult.retryActions
            );
            atomicPaymentToast = `Baixa de ${item.clientName} (${item.installmentNumber}/${item.totalInstallments}) gravada na planilha. A agenda ou o Drive falhou: tente de novo acima.`;
          } else {
            atomicPaymentToast = `Baixa de ${item.clientName} (${item.installmentNumber}/${item.totalInstallments}) gravada na planilha e na agenda.`;
          }
        } else if (
          config.sourceMode === 'google_workspace' &&
          accessToken &&
          config.spreadsheetId
        ) {
          if (type === 'pay' && item.sheetRowNumber) {
            await updateInstallmentInGoogleSheet(
              accessToken,
              config.spreadsheetId,
              sheetTabTitle,
              item.sheetRowNumber,
              { statusOrPaidDate: formatDateBR(todayISO) }
            );
            void invalidateWorkspaceCaches();
          } else if (type === 'reschedule' && newDueDateISO) {
            if (item.sheetRowNumber) {
              await updateInstallmentInGoogleSheet(
                accessToken,
                config.spreadsheetId,
                sheetTabTitle,
                item.sheetRowNumber,
                { newDueDate: formatDateBR(newDueDateISO) }
              );
            }
            await syncCalendarBillingEvent(accessToken, {
              summary: `Cobrança Honorários — ${item.clientName}`,
              description: `Parcela ${item.installmentNumber}/${item.totalInstallments} (${formatCurrencyBRL(item.amount)})`,
              dateISO: newDueDateISO,
              eventId: item.calendarEventId,
            });
            void invalidateWorkspaceCaches();
          }
        }
      }

      if (type === 'pay') {
        setClients((prev) => {
          const paidClients = markInstallmentPaid(
            prev,
            item.id,
            todayISO
          ) as EnrichedClientCase[];
          if (!updatedDriveFolderUrl && !updatedCalendarEventId) {
            return paidClients;
          }
          return paidClients.map((c) => {
            if (c.id !== item.clientId) return c;
            return {
              ...c,
              driveFolderUrl: updatedDriveFolderUrl || c.driveFolderUrl,
              installments: updatedCalendarEventId
                ? c.installments.map((inst) =>
                    inst.id === item.id
                      ? { ...inst, calendarEventId: updatedCalendarEventId }
                      : inst
                  )
                : c.installments,
            };
          });
        });

        showToast(
          atomicPaymentHandled && atomicPaymentToast
            ? atomicPaymentToast
            : config.readOnlyMode && !DEMO_LOCAL
              ? `Parcela ${item.installmentNumber}/${item.totalInstallments} de ${item.clientName} paga só neste painel. Dê a baixa na planilha oficial.`
              : `Parcela ${item.installmentNumber}/${item.totalInstallments} de ${item.clientName} paga.`
        );
      } else if (type === 'reschedule' && newDueDateISO) {
        setClients((prev) =>
          rescheduleInstallment(
            prev,
            item.id,
            newDueDateISO
          ) as EnrichedClientCase[]
        );
        showToast(
          config.readOnlyMode && !DEMO_LOCAL
            ? `Cobrança de ${item.clientName} em ${formatDateBR(newDueDateISO)}, só neste painel.`
            : `Cobrança de ${item.clientName} em ${formatDateBR(newDueDateISO)}.`
        );
      }
    } catch (err: unknown) {
      showToast(
        toSafeUiErrorMessage(
          err,
          'A alteração não foi concluída.'
        )
      );
    } finally {
      setIsSavingAction(false);
      setPendingConfirm(null);
    }
  };

  const simulatorOutputs = useMemo(
    () => calculateSimulatorOutputs(simulatorInputs),
    [simulatorInputs]
  );

  const projectionsChartData = useMemo(
    () =>
      buildProjectionsChartData(
        clients,
        goalsByMonth,
        simulatorInputs,
        simulatorOutputs,
        currentMonthKey,
        DEFAULT_MONTHLY_GOAL,
        paymentsLedger
      ),
    [
      clients,
      goalsByMonth,
      simulatorInputs,
      simulatorOutputs,
      currentMonthKey,
      paymentsLedger,
    ]
  );

  const zapSignMatchResult = useMemo(() => {
    const base = matchZapSignToClients(
      clients,
      zapSignState.docs,
      driveEtapas,
      calendarEvents,
      {
        contracts: contractsRef,
        zapSignRefs,
      }
    );

    const hasManualLinks = Object.keys(manualZapSignLinks).length > 0;
    if (!hasManualLinks) return base;

    const clientById = new Map(clients.map((c) => [c.id, c]));
    const matchedByClientId: Record<string, ZapSignSignedDoc[]> = {
      ...base.matchedByClientId,
    };
    const remainingAuditItems: ZapSignCrossReferenceItem[] = [];
    const remainingDocs: ZapSignSignedDoc[] = [];

    for (const item of base.unmatchedAuditItems) {
      const linkedClientId = manualZapSignLinks[item.doc.token];
      const linkedClient = linkedClientId
        ? clientById.get(linkedClientId)
        : undefined;
      if (linkedClient) {
        const list = matchedByClientId[linkedClient.id]
          ? [...matchedByClientId[linkedClient.id]]
          : [];
        if (!list.some((d) => d.token === item.doc.token)) {
          list.push(item.doc);
        }
        matchedByClientId[linkedClient.id] = list;
      } else {
        remainingAuditItems.push(item);
        remainingDocs.push(item.doc);
      }
    }

    return {
      ...base,
      matchedByClientId,
      unmatchedAuditItems: remainingAuditItems,
      unmatchedDocs: remainingDocs,
    };
  }, [
    clients,
    zapSignState.docs,
    driveEtapas,
    calendarEvents,
    contractsRef,
    zapSignRefs,
    manualZapSignLinks,
  ]);

  const handleCreateClientFromZapSign = async (
    draft: ZapSignPrefilledClientDraft
  ) => {
    const newId = `zapsign-cli-${Date.now()}`;
    const newClient: EnrichedClientCase = {
      id: newId,
      fullName: draft.fullName,
      cpf: draft.cpf,
      phone: draft.phone,
      caseType: draft.caseType,
      driveStage: draft.driveStage,
      driveFolderUrl: draft.driveFolderUrl,
      modality: draft.modality,
      contractedTotal: draft.contractedTotal,
      notes: `Pré-cadastrado via ZapSign (assinado em ${draft.signedAt.slice(0, 10)})`,
      installments: [],
    };

    const accessToken = getWorkspaceAccessToken();

    if (!config.readOnlyMode && accessToken && config.spreadsheetId) {
      setIsSavingAction(true);
      try {
        const txResult = await executeAtomicClientRegistration({
          accessToken,
          spreadsheetId: config.spreadsheetId,
          sheetTabTitle,
          client: newClient,
          parentDriveFolderId: cachedDriveSummary?.rootFolderId ?? undefined,
          readOnlyMode: config.readOnlyMode,
        });

        if (!txResult.ssotCommitted) {
          showToast(
            txResult.warnings[0] ??
              'O cliente não foi gravado na planilha oficial.'
          );
          return;
        }

        void invalidateWorkspaceCaches();
        const persistedClient: EnrichedClientCase = {
          ...newClient,
          driveFolderUrl:
            txResult.data?.driveFolderUrl || newClient.driveFolderUrl,
        };
        setClients((prev) => [persistedClient, ...prev]);
        setManualZapSignLinks((prev) => ({ ...prev, [draft.docToken]: newId }));
        setZapSignPrefillItem(null);

        if (txResult.partialFailure && txResult.retryActions.length > 0) {
          enqueueAtomicRetryActions(draft.fullName, txResult.retryActions);
          showToast(
            `${draft.fullName} entrou na planilha. A agenda ou o Drive falhou: tente de novo acima.`
          );
        } else {
          showToast(
            `${draft.fullName} entrou na planilha, na agenda e no Drive.`
          );
        }
      } finally {
        setIsSavingAction(false);
      }
      return;
    }

    setClients((prev) => [newClient, ...prev]);
    setManualZapSignLinks((prev) => ({ ...prev, [draft.docToken]: newId }));
    setZapSignPrefillItem(null);
    showToast(
      config.readOnlyMode && !DEMO_LOCAL
        ? `${draft.fullName} cadastrado só neste painel.`
        : `${draft.fullName} cadastrado.`
    );
  };

  const handleRetryAtomicAction = async (retryId: string) => {
    const target = pendingRetryActions.find((item) => item.id === retryId);
    if (!target) return;

    const accessToken = getWorkspaceAccessToken();
    if (!accessToken) {
      showToast(
        'Conecte sua conta Google em Conexões para tentar de novo.'
      );
      return;
    }

    setRetryingActionId(retryId);
    try {
      const result = await executeAtomicRetryAction(accessToken, target.action);
      if (!result.ok) {
        setPendingRetryActions((prev) =>
          prev.map((item) =>
            item.id === retryId
              ? { ...item, lastError: result.error }
              : item
          )
        );
        showToast(
          result.error ?? 'A ação falhou de novo.'
        );
        return;
      }

      const clientId = String(target.action.payload.clientId ?? '');
      const installmentId = String(target.action.payload.installmentId ?? '');
      if (clientId && (result.driveFolderUrl || result.calendarEventId)) {
        setClients((prev) =>
          prev.map((c) => {
            if (c.id !== clientId) return c;
            return {
              ...c,
              driveFolderUrl: result.driveFolderUrl || c.driveFolderUrl,
              installments:
                result.calendarEventId && installmentId
                  ? c.installments.map((inst) =>
                      inst.id === installmentId
                        ? { ...inst, calendarEventId: result.calendarEventId }
                        : inst
                    )
                  : c.installments,
            };
          })
        );
      }

      setPendingRetryActions((prev) => prev.filter((item) => item.id !== retryId));
      void invalidateWorkspaceCaches();
      showToast(`Feito: ${target.action.description}.`);
    } finally {
      setRetryingActionId(null);
    }
  };

  const handleRetryAllAtomicActions = async () => {
    for (const item of [...pendingRetryActions]) {
      await handleRetryAtomicAction(item.id);
    }
  };

  const handleLinkZapSignToExistingClient = (
    docToken: string,
    clientId: string
  ) => {
    const target = clients.find((c) => c.id === clientId);
    setManualZapSignLinks((prev) => ({ ...prev, [docToken]: clientId }));
    setZapSignPrefillItem(null);
    showToast(
      target
        ? `Contrato vinculado a ${target.fullName}.`
        : 'Contrato vinculado.'
    );
  };

  const focusedInstallmentItem =
    whatsAppItem ?? rescheduleItem ?? pendingConfirm?.item ?? null;

  const assistantContextExtras: AssistantContextExtras = useMemo(
    () => ({
      activeTab,
      selectedMonthKey:
        activeTab === 'dashboard' ? dashboardSelectedMonthKey : currentMonthKey,
      sourceMode: config.sourceMode,
      readOnlyMode: config.readOnlyMode,
      activeFilters:
        activeTab === 'clientes'
          ? {
              search: clientsSessionContext.search,
              stage: clientsSessionContext.stage,
              modality: clientsSessionContext.modality,
            }
          : undefined,
      focusedClientName:
        activeTab === 'clientes'
          ? clientsSessionContext.focusedClientName
          : null,
      focusedInstallment: focusedInstallmentItem
        ? {
            clientName: focusedInstallmentItem.clientName,
            installmentNumber: focusedInstallmentItem.installmentNumber,
            totalInstallments: focusedInstallmentItem.totalInstallments,
            amount: focusedInstallmentItem.amount,
            dueDate: dataDeCobranca(focusedInstallmentItem),
            status: focusedInstallmentItem.status,
          }
        : null,
      goalsByMonth,
      defaultGoal: DEFAULT_MONTHLY_GOAL,
      simulatorInputs,
      simulatorOutputs,
      zapSignDocs: zapSignState.docs,
      unmatchedZapSignDocs: zapSignMatchResult.unmatchedDocs,
      unmatchedZapSignItems: zapSignMatchResult.unmatchedAuditItems,
      googleValidatedZapSignItems: zapSignMatchResult.googleValidatedAuditItems,
      proceduralZapSignCount: zapSignMatchResult.proceduralAuditItems.length,
      excludedZapSignCount: zapSignMatchResult.excludedFolderItems.length,
      officialDashboard,
      payments: paymentsLedger,
      healthReport,
      parseIssues,
    }),
    [
      activeTab,
      dashboardSelectedMonthKey,
      currentMonthKey,
      config.sourceMode,
      config.readOnlyMode,
      clientsSessionContext,
      focusedInstallmentItem,
      goalsByMonth,
      simulatorInputs,
      simulatorOutputs,
      zapSignState.docs,
      zapSignMatchResult.unmatchedDocs,
      zapSignMatchResult.unmatchedAuditItems,
      zapSignMatchResult.googleValidatedAuditItems,
      zapSignMatchResult.proceduralAuditItems.length,
      zapSignMatchResult.excludedFolderItems.length,
      officialDashboard,
      paymentsLedger,
      healthReport,
      parseIssues,
    ]
  );

  const handleGoalChange = (monthKey: string, value: number) => {
    const sanitized = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    setGoalsByMonth((prev) => ({ ...prev, [monthKey]: sanitized }));
  };

  const handleApplyDefaultGoalToUpcoming = (goalValue: number) => {
    const sanitized = Number.isFinite(goalValue)
      ? Math.max(0, Math.round(goalValue))
      : DEFAULT_MONTHLY_GOAL;
    const sequence = getMonthSequence(currentMonthKey, 0, 6);
    setGoalsByMonth((prev) => {
      const next = { ...prev };
      for (const item of sequence) {
        next[item.monthKey] = sanitized;
      }
      return next;
    });
    showToast(
      `Meta de ${formatCurrencyBRL(sanitized)} aplicada aos próximos meses.`
    );
  };

  const handleSelectSimulatorPreset = (preset: SimulatorPresetId) => {
    setActivePreset(preset);
    setSimulatorInputs(getPresetSimulatorInputs(preset, baseline));
  };

  const handleUpdateSimulatorInputs = (patch: Partial<SimulatorInputs>) => {
    setActivePreset('custom');
    setSimulatorInputs((prev) => ({ ...prev, ...patch }));
  };

  const handleResetSimulatorBaseline = () => {
    setActivePreset('meta');
    setSimulatorInputs(getPresetSimulatorInputs('meta', baseline));
    showToast('Simulador de volta aos números da planilha.');
  };

  const hasGoogleSync =
    config.sourceMode === 'google_workspace' ||
    config.sourceMode === 'apps_script';

  const semDados = config.sourceMode === 'demo' && !DEMO_LOCAL;

  return (
    <>
        {/* Action Feedback Banner */}
        {actionFeedback && (
          <div
            role="status"
            className="mx-4 mt-4 sm:mx-8 lg:mx-10 rounded-lg border border-gold bg-card px-4 py-2.5 text-xs font-medium text-ink shadow-sm"
          >
            {actionFeedback}
          </div>
        )}

        {/* Atomic Transaction Pending Retry Actions Banner (Sheets SSOT succeeded, Calendar/Drive failed) */}
        {pendingRetryActions.length > 0 && (
          <div
            role="alert"
            data-testid="atomic-retry-actions-banner"
            className="mx-4 mt-3 sm:mx-8 lg:mx-10 rounded-xl border border-gold bg-card px-4 py-3 text-xs text-ink shadow-sm space-y-2.5"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gold-ink" />
                <div>
                  <p className="font-semibold text-ink">
                    Planilha atualizada. {pendingRetryActions.length}{' '}
                    {pendingRetryActions.length === 1
                      ? 'ação falhou'
                      : 'ações falharam'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {pendingRetryActions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void handleRetryAllAtomicActions()}
                    disabled={Boolean(retryingActionId)}
                    data-testid="atomic-retry-all-btn"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-solid px-3 py-1.5 text-[11px] font-medium text-gold-bright hover:bg-solid/90 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reexecutar todas
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPendingRetryActions([])}
                  aria-label="Dispensar avisos de reexecução"
                  className="rounded-md p-1 text-ink/55 hover:bg-sunken hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <ul className="divide-y divide-ink/10 rounded-lg border border-ink/10 bg-sunken/60">
              {pendingRetryActions.map((entry) => {
                const isRunning = retryingActionId === entry.id;
                return (
                  <li
                    key={entry.id}
                    className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded border border-gold/60 bg-card px-1.5 py-0.5 text-[10px] font-semibold text-gold-ink">
                          {entry.action.step === 'calendar'
                            ? 'Agenda'
                            : 'Drive'}
                        </span>
                        <span className="font-medium text-ink">
                          {entry.action.description}
                        </span>
                      </div>
                      {entry.lastError && (
                        <p className="mt-0.5 text-[11px] text-red-800">
                          Última tentativa: {entry.lastError}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleRetryAtomicAction(entry.id)}
                        disabled={Boolean(retryingActionId)}
                        data-testid={`atomic-retry-btn-${entry.id}`}
                        className="inline-flex items-center gap-1 rounded-md bg-solid px-2.5 py-1 text-[11px] font-medium text-gold-bright hover:bg-solid/90 disabled:opacity-50 whitespace-nowrap"
                      >
                        <RotateCcw
                          className={`h-3 w-3 ${isRunning ? 'animate-spin' : ''}`}
                        />
                        {isRunning ? 'Reexecutando...' : 'Reexecutar'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingRetryActions((prev) =>
                            prev.filter((p) => p.id !== entry.id)
                          )
                        }
                        className="rounded-md border border-ink/18 bg-card px-2 py-1 text-[11px] text-ink/70 hover:text-ink"
                      >
                        Dispensar
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pb-28 pt-6 sm:px-6 lg:pt-8">
          {/* Initial Automatic Sync Status / Error Banner */}
          {isAutoSyncing && semDados && activeTab !== 'configuracoes' ? (
            <div
              role="status"
              data-testid="auto-sync-loading-banner"
              className="my-16 flex items-center justify-center gap-3 text-sm text-ink/70"
            >
              <RefreshCw className="h-4 w-4 animate-spin text-gold-ink" />
              Lendo a planilha oficial...
            </div>
          ) : (
            <>
          {isAutoSyncing && config.sourceMode !== 'apps_script' && (
            <div
              role="status"
              data-testid="auto-sync-loading-banner"
              className="mb-6 flex items-center gap-3 rounded-xl border border-gold/60 bg-card px-4 py-3 text-xs text-ink"
            >
              <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-gold-ink" />
              <span>Lendo a planilha oficial...</span>
            </div>
          )}

          {!isAutoSyncing &&
            autoSyncError &&
            config.sourceMode !== 'apps_script' && (
              <div
                role="alert"
                data-testid="auto-sync-error-banner"
                className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-red-700/30 bg-red-50 px-4 py-3 text-xs text-red-950"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                  <div>
                    <p className="font-semibold">
                      A planilha oficial não foi lida.
                    </p>
                    <p className="mt-0.5 text-red-900/85">{autoSyncError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsAutoSyncing(true);
                    void handleSyncAppsScript({ forceRefresh: true }).finally(
                      () => setIsAutoSyncing(false)
                    );
                  }}
                  disabled={isSyncing}
                  data-testid="retry-apps-script-sync-btn"
                  className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-lg bg-solid px-3.5 py-2 text-xs font-medium text-white hover:bg-solid/90 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-gold-bright ${
                      isSyncing ? 'animate-spin' : ''
                    }`}
                  />
                  Tentar de novo
                </button>
              </div>
            )}

          {semDados && !isAutoSyncing && activeTab !== 'configuracoes' && (
            <p className="rounded-xl border border-ink/12 bg-card px-5 py-10 text-center text-sm text-ink/70">
              Sem leitura da planilha, nenhum número é exibido.
            </p>
          )}

          {!semDados && activeTab === 'dashboard' && (
            <DashboardView
              clients={clients}
              todayISO={todayISO}
              officialDashboard={officialDashboard}
              payments={paymentsLedger}
              unmatchedZapSignDocs={zapSignMatchResult.unmatchedDocs}
              unmatchedZapSignItems={zapSignMatchResult.unmatchedAuditItems}
              proceduralZapSignCount={
                zapSignMatchResult.proceduralAuditItems.length
              }
              zapSignSignedCount={zapSignState.docs.length}
              healthReport={healthReport}
              parseIssues={parseIssues}
              isSyncing={isSyncing}
              isRevalidatingSWR={isRevalidatingSWR}
              onRefreshPortfolio={handleRefreshPortfolio}
              onMarkPaid={requestMarkPaid}
              onOpenWhatsApp={setWhatsAppItem}
              onNavigateTab={(tab) => setActiveTab(tab)}
              onSelectedMonthChange={setDashboardSelectedMonthKey}
              onPrefillZapSignItem={setZapSignPrefillItem}
            />
          )}

          {!semDados && activeTab === 'calendario' && (
            <CalendarView
              clients={clients}
              todayISO={todayISO}
              onQuitarParcela={requestMarkPaid}
              onAlterarData={setRescheduleItem}
              onOpenWhatsApp={setWhatsAppItem}
            />
          )}

          {!semDados && activeTab === 'metas' && (
            <ProjectionsView
              currentMonthKey={currentMonthKey}
              baseline={baseline}
              goalsByMonth={goalsByMonth}
              defaultGoal={DEFAULT_MONTHLY_GOAL}
              onGoalChange={handleGoalChange}
              onApplyDefaultGoalToUpcoming={handleApplyDefaultGoalToUpcoming}
              activePreset={activePreset}
              simulatorInputs={simulatorInputs}
              simulatorOutputs={simulatorOutputs}
              chartData={projectionsChartData}
              onSelectPreset={handleSelectSimulatorPreset}
              onUpdateSimulatorInputs={handleUpdateSimulatorInputs}
              onResetSimulatorBaseline={handleResetSimulatorBaseline}
            />
          )}

          {!semDados && activeTab === 'clientes' && (
            <ClientsView
              clients={clients}
              todayISO={todayISO}
              zapSignState={zapSignState}
              matchedZapSignByClientId={zapSignMatchResult.matchedByClientId}
              unmatchedZapSignDocs={zapSignMatchResult.unmatchedDocs}
              unmatchedZapSignItems={zapSignMatchResult.unmatchedAuditItems}
              proceduralZapSignCount={
                zapSignMatchResult.proceduralAuditItems.length
              }
              healthReport={healthReport}
              parseIssues={parseIssues}
              onRefreshZapSign={() => void fetchZapSignSigned(true)}
              onPrefillZapSignItem={setZapSignPrefillItem}
              onQuitarParcela={requestMarkPaid}
              onAlterarData={setRescheduleItem}
              onAnalyzeDocument={handleAnalyzeDocument}
              onSessionContextChange={setClientsSessionContext}
            />
          )}

          {activeTab === 'configuracoes' && (
            <SettingsView
              config={config}
              googleUserEmail={googleUserEmail}
              googleConnected={googleConnected}
              isSyncing={isSyncing}
              syncMessage={syncMessage}
              architectureSnapshot={architectureSnapshot}
              appsScriptSummary={appsScriptSummary}
              agendaLida={healthReport?.calendarAudit?.verificavel}
              runtimeStatus={runtimeStatus}
              isLoadingRuntimeStatus={isLoadingRuntimeStatus}
              onRefreshRuntimeStatus={() => void fetchRuntimeStatus()}
              onGoogleSignIn={handleGoogleSignIn}
              onGoogleSignOut={onSignOut}
              onSyncGoogleWorkspace={handleSyncGoogleWorkspace}
              onSelectSheetTab={handleSelectSheetTab}
              onToggleReadOnlyMode={handleToggleReadOnlyMode}
              onSyncAppsScript={() =>
                handleSyncAppsScript({ forceRefresh: true }).then(() =>
                  fetchRuntimeStatus()
                )
              }
              onResetDemo={DEMO_LOCAL ? handleResetDemo : undefined}
            />
          )}
            </>
          )}
        </main>

      {/* WhatsApp Composer Modal */}
      <WhatsAppModal
        item={whatsAppItem}
        onClose={() => setWhatsAppItem(null)}
      />

      {/* Reschedule Date Modal */}
      <RescheduleModal
        item={rescheduleItem}
        hasGoogleSync={hasGoogleSync}
        readOnlyMode={config.readOnlyMode}
        onConfirm={requestRescheduleConfirm}
        onClose={() => setRescheduleItem(null)}
      />

      {/* Confirmation Dialog for Pay / Reschedule */}
      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        busy={isSavingAction}
        title={
          pendingConfirm?.type === 'pay'
            ? 'Marcar como paga?'
            : 'Mudar a data?'
        }
        description={
          pendingConfirm?.type === 'pay'
            ? hasGoogleSync
              ? config.readOnlyMode
                ? 'Vale só neste painel. A planilha oficial não muda: dê a baixa lá.'
                : 'A baixa também será lançada na planilha oficial.'
              : 'A parcela fica paga na data de hoje.'
            : hasGoogleSync
              ? config.readOnlyMode
                ? 'Vale só neste painel. A planilha oficial não muda.'
                : 'Muda também a planilha oficial e o evento na agenda.'
              : 'A cobrança passa para a nova data.'
        }
        details={
          pendingConfirm
            ? [
                `Cliente: ${pendingConfirm.item.clientName}`,
                `Parcela: ${pendingConfirm.item.installmentNumber}/${pendingConfirm.item.totalInstallments}`,
                `Valor: ${formatCurrencyBRL(getInstallmentDisplayAmount(pendingConfirm.item))}${isPartialInstallment(pendingConfirm.item) ? ` (saldo parcial de ${formatCurrencyBRL(pendingConfirm.item.amount)})` : ''}`,
                pendingConfirm.type === 'pay'
                  ? `Paga em: ${formatDateBR(todayISO)}`
                  : `Nova data: ${formatDateBR(pendingConfirm.newDueDateISO ?? pendingConfirm.item.dueDate)}`,
              ]
            : undefined
        }
        confirmLabel={
          pendingConfirm?.type === 'pay'
            ? 'Marcar como paga'
            : 'Mudar data'
        }
        onConfirm={executeConfirmedAction}
        onCancel={() => setPendingConfirm(null)}
      />

      {/* ZapSign Pre-fill & Linking Modal */}
      <ZapSignRegistrationModal
        item={zapSignPrefillItem}
        existingClients={clients}
        readOnlyMode={config.readOnlyMode && !DEMO_LOCAL}
        onCreateClientFromZapSign={handleCreateClientFromZapSign}
        onLinkToExistingClient={handleLinkZapSignToExistingClient}
        onClose={() => setZapSignPrefillItem(null)}
      />

      {/* Dona — Assistente Operacional e Financeira do Barreto Flow (Gemini) */}
      <AssistantChatWidget
        isOpen={chatOpen}
        onOpenChange={setChatOpen}
        messages={chatMessages}
        onMessagesChange={setChatMessages}
        clients={clients}
        calendarEvents={calendarEvents}
        todayISO={todayISO}
        contextExtras={assistantContextExtras}
        pendingDocumentRequest={pendingDocumentRequest}
        onClearPendingDocumentRequest={() => setPendingDocumentRequest(null)}
      />
    </>
  );
}
