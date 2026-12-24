import React, { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Sheet,
  CalendarDays,
  ShieldCheck,
  Copy,
  Check,
  ExternalLink,
  Layers,
  Lock,
} from 'lucide-react';
import {
  AppsScriptSyncResult,
  SyncConfig,
  WorkspaceArchitectureSnapshot,
} from '../types/honorarios';
import type { WorkspaceRuntimeStatus } from '../services/googleWorkspace';
import { formatArchitectureReport } from '../utils/sheetArchitecture';
import { safeExternalHttpsUrl } from '../utils/honorariosLogic';

interface SettingsViewProps {
  config: SyncConfig;
  googleUserEmail: string | null;
  googleConnected: boolean;
  isSyncing: boolean;
  syncMessage: { type: 'success' | 'error'; text: string } | null;
  architectureSnapshot: WorkspaceArchitectureSnapshot | null;
  appsScriptSummary: AppsScriptSyncResult['summary'] | null;
  /** false quando a última leitura não conseguiu conferir a agenda. */
  agendaLida?: boolean;
  runtimeStatus?: WorkspaceRuntimeStatus | null;
  isLoadingRuntimeStatus?: boolean;
  onRefreshRuntimeStatus?: () => void;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onSyncGoogleWorkspace: (
    customSpreadsheetId?: string,
    overrideToken?: string,
    preferredTabTitle?: string
  ) => Promise<void>;
  onSelectSheetTab: (tabTitle: string) => void;
  onToggleReadOnlyMode: (readOnly: boolean) => void;
  onSyncAppsScript: () => Promise<void>;
  onResetDemo?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  config,
  googleUserEmail,
  googleConnected,
  isSyncing,
  syncMessage,
  architectureSnapshot,
  appsScriptSummary,
  agendaLida,
  runtimeStatus,
  isLoadingRuntimeStatus = false,
  onRefreshRuntimeStatus,
  onGoogleSignIn,
  onGoogleSignOut,
  onSyncGoogleWorkspace,
  onSelectSheetTab,
  onToggleReadOnlyMode,
  onSyncAppsScript,
  onResetDemo,
}) => {
  const [spreadsheetIdInput, setSpreadsheetIdInput] = useState(
    config.spreadsheetId
  );
  const [copiedReport, setCopiedReport] = useState(false);

  const handleCopyArchitecture = async () => {
    if (!architectureSnapshot) return;
    try {
      await navigator.clipboard.writeText(
        formatArchitectureReport(architectureSnapshot)
      );
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-8 max-w-4xl">
      {/* Header */}
      <div className="border-b border-ink/12 pb-5">
        <h1 className="font-serif text-2xl sm:text-3xl font-bold tracking-tight text-ink">
          Configurações & Conexão Google
        </h1>
        <p className="mt-1.5 text-sm text-ink/70">
          Conecte sua conta Google para ler a estrutura da planilha e das pastas
          no Drive em modo Somente Leitura e carregar os dados no painel.
        </p>
      </div>

      {syncMessage && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm ${
            syncMessage.type === 'success'
              ? 'border-emerald-700/25 bg-emerald-50 text-emerald-900'
              : 'border-red-700/25 bg-red-50 text-red-900'
          }`}
        >
          {syncMessage.text}
        </div>
      )}

      {/* Status da Infraestrutura Google Cloud */}
      {runtimeStatus && (
        <section
          data-testid="gcp-runtime-status-card"
          className="rounded-xl border border-ink/12 bg-card p-5 space-y-4"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-sunken p-2.5 text-gold-ink shrink-0">
                <Cloud className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-serif text-base font-bold text-ink">
                  Infraestrutura Google Cloud &amp; Motor de Leitura
                </h2>
                <p className="mt-0.5 text-xs text-ink/70">
                  Serviço <code className="font-semibold">{runtimeStatus.service}</code> · Revisão{' '}
                  <code>{runtimeStatus.revision}</code> · Motor ativo:{' '}
                  <strong className="text-ink">
                    {runtimeStatus.syncEngine === 'google_cloud_native'
                      ? 'Google Cloud APIs Nativas (Sheets v4 + Drive v3)'
                      : runtimeStatus.syncEngine === 'apps_script_v2'
                        ? 'Apps Script v2.1 Blindado (Server-to-Server)'
                        : 'Aguardando primeira sincronização'}
                  </strong>
                </p>
              </div>
            </div>
            {onRefreshRuntimeStatus && (
              <button
                type="button"
                onClick={onRefreshRuntimeStatus}
                disabled={isLoadingRuntimeStatus}
                className="inline-flex items-center gap-1.5 rounded-lg border border-ink/20 bg-sunken px-3 py-1.5 text-xs font-medium text-ink hover:border-gold hover:bg-card disabled:opacity-50 whitespace-nowrap shrink-0 self-start sm:self-center"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-gold-ink ${
                    isLoadingRuntimeStatus ? 'animate-spin' : ''
                  }`}
                />
                Atualizar status
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 text-xs">
            <div className="rounded-lg bg-sunken px-3 py-2">
              <p className="text-ink/60">Cache Servidor</p>
              <p className="mt-0.5 font-semibold text-ink tabular-nums">
                {runtimeStatus.cacheStatus === 'WARM'
                  ? 'Aquecido'
                  : runtimeStatus.cacheStatus === 'STALE'
                    ? 'Em revalidação'
                    : 'Frio'}
                {runtimeStatus.cacheAgeSeconds !== null
                  ? ` (${runtimeStatus.cacheAgeSeconds}s)`
                  : ''}
              </p>
            </div>
            <div className="rounded-lg bg-sunken px-3 py-2">
              <p className="text-ink/60">Planilha SSOT</p>
              <p className="mt-0.5 font-semibold text-emerald-800">
                {runtimeStatus.integrations.appsScript.configured ||
                runtimeStatus.integrations.googleCloudNative.configured
                  ? 'Conectada'
                  : 'Pendente'}
              </p>
            </div>
            <div className="rounded-lg bg-sunken px-3 py-2">
              <p className="text-ink/60">Controle Paulo e Bambu</p>
              <p className="mt-0.5 font-semibold text-ink">
                {runtimeStatus.controleRead?.status === 'lida'
                  ? 'Lido'
                  : runtimeStatus.controleRead?.status === 'parcial'
                    ? 'Lido em parte'
                    : runtimeStatus.controleRead?.status === 'falhou'
                      ? 'Falhou'
                      : runtimeStatus.integrations.googleCloudNative.controleConfigured
                        ? 'Definido, sem leitura'
                        : 'CONTROLE_PAULO_BAMBU_SHEET_ID ausente'}
              </p>
            </div>
            <div className="rounded-lg bg-sunken px-3 py-2">
              <p className="text-ink/60">Agenda de cobranças</p>
              <p className="mt-0.5 font-semibold text-ink">
                {runtimeStatus.calendarRead?.status === 'lida'
                  ? 'Conferida'
                  : runtimeStatus.calendarRead
                    ? 'Não conferida'
                    : runtimeStatus.integrations.googleCloudNative
                          .calendarConfigured
                      ? 'Definida, sem leitura'
                      : 'GOOGLE_CALENDAR_ID ausente'}
              </p>
            </div>
            <div className="rounded-lg bg-sunken px-3 py-2">
              <p className="text-ink/60">ZapSign</p>
              <p
                className={`mt-0.5 font-semibold ${
                  runtimeStatus.integrations.zapSign.configured
                    ? 'text-emerald-800'
                    : 'text-amber-800'
                }`}
              >
                {runtimeStatus.integrations.zapSign.configured
                  ? 'Ativo'
                  : 'Não configurado'}
              </p>
            </div>
            <div className="rounded-lg bg-sunken px-3 py-2">
              <p className="text-ink/60">Assistente Dona</p>
              <p
                className={`mt-0.5 font-semibold ${
                  runtimeStatus.integrations.geminiDona.configured
                    ? 'text-emerald-800'
                    : 'text-amber-800'
                }`}
              >
                {runtimeStatus.integrations.geminiDona.configured
                  ? 'Gemini Ativo'
                  : 'Pendente'}
              </p>
            </div>
            <div className="rounded-lg bg-sunken px-3 py-2">
              <p className="text-ink/60">Firebase Auth</p>
              <p className="mt-0.5 font-semibold text-emerald-800 truncate">
                Ativo
              </p>
            </div>
          </div>

          {runtimeStatus.integrations.googleCloudNative.configured &&
            !runtimeStatus.integrations.googleCloudNative.active &&
            runtimeStatus.integrations.googleCloudNative.serviceAccountEmail && (
              <p className="rounded-lg border border-gold/45 bg-sunken/70 px-3.5 py-2.5 text-[11px] leading-relaxed text-ink/80">
                <strong className="text-ink">
                  Dica de performance Google Cloud (~1s por leitura):
                </strong>{' '}
                o painel está operando normalmente via Apps Script v2.1 com cache pré-aquecido. Para ativar leitura direta pelas APIs nativas do Google Cloud (Sheets v4 + Drive v3), compartilhe a planilha como <strong>Leitor</strong> com{' '}
                <code className="font-semibold text-ink">
                  {runtimeStatus.integrations.googleCloudNative.serviceAccountEmail}
                </code>
                .
              </p>
            )}
        </section>
      )}

      {/* Proteção Somente Leitura */}
      <section className="rounded-xl border border-gold-ink/30 bg-card p-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-sunken p-2.5 text-gold-ink shrink-0">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-serif text-base font-bold text-ink">
              Proteção Somente Leitura{' '}
              <span className="ml-1.5 text-xs font-sans font-semibold text-emerald-800">
                {config.readOnlyMode ? '· Ativa' : '· Desativada (Gravação liberada)'}
              </span>
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-ink/70">
              {config.readOnlyMode
                ? 'A planilha oficial "Barreto — Honorários (Ads Família)" nunca é alterada. Quitações e alterações de data ficam apenas na visualização do sistema.'
                : 'Atenção: quitações e alterações de data também serão enviadas para a planilha e Google Calendar.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={config.readOnlyMode}
          onClick={() => onToggleReadOnlyMode(!config.readOnlyMode)}
          className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
            config.readOnlyMode
              ? 'border-ink bg-solid text-white hover:bg-solid/90'
              : 'border-ink/20 bg-sunken text-ink hover:bg-ink/10'
          }`}
        >
          {config.readOnlyMode ? 'Somente Leitura: Ligado' : 'Somente Leitura: Desligado'}
        </button>
      </section>

      {/* 1. Conexão Google Workspace */}
      <section className="rounded-xl border border-ink/12 bg-card p-6 space-y-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="font-serif text-lg font-bold text-ink">
              1. Leitura Direta do Google Sheets & Drive
            </h2>
            <p className="mt-1 text-sm text-ink/70">
              Localiza automaticamente a planilha{' '}
              <strong className="font-medium text-ink">
                Barreto — Honorários (Ads Família)
              </strong>{' '}
              e a pasta{' '}
              <strong className="font-medium text-ink">
                Clientes Tráfego Pago
              </strong>{' '}
              no seu Google Drive, lendo abas, colunas e pastas de clientes sem
              modificar nenhum arquivo.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs text-ink/75">
          <div className="flex items-center gap-2 rounded-lg bg-sunken px-3.5 py-2.5">
            <Sheet className="h-4 w-4 text-gold-ink shrink-0" />
            <span>Google Sheets · Todas as abas</span>
          </div>
          <div className="flex items-center gap-2 rounded-lg bg-sunken px-3.5 py-2.5">
            <FolderOpen className="h-4 w-4 text-gold-ink shrink-0" />
            <span>Drive · Clientes Tráfego Pago</span>
          </div>
          <div className="flex items-center gap-2 rounded-lg bg-sunken px-3.5 py-2.5">
            <CalendarDays className="h-4 w-4 text-gold-ink shrink-0" />
            <span>Agenda · Referência 13h30–14h30</span>
          </div>
        </div>

        {!googleConnected ? (
          <div className="pt-1 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onGoogleSignIn}
              disabled={isSyncing}
              className="gsi-material-button"
              aria-label="Entrar com Google para ler Sheets e Drive"
            >
              <div className="gsi-material-button-state" />
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  Entrar com o Google
                </span>
                <span style={{ display: 'none' }}>Entrar com o Google</span>
              </div>
            </button>
            <span className="text-xs text-ink/65 leading-relaxed max-w-md">
              A leitura acontece diretamente no seu navegador após o login. Com
              o modo Somente Leitura ativo, nenhuma célula da sua planilha será
              modificada.
            </span>
          </div>
        ) : (
          <div className="space-y-4 rounded-lg border border-ink/12 bg-sunken p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                <span>
                  Conectado como{' '}
                  <strong className="font-semibold text-ink">
                    {googleUserEmail}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={onGoogleSignOut}
                className="text-xs font-medium text-ink/70 underline underline-offset-4 hover:text-ink"
              >
                Desconectar conta
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
              <div className="sm:col-span-8">
                <label
                  htmlFor="google-spreadsheet-id"
                  className="block text-xs font-medium text-ink/80"
                >
                  ID da planilha (opcional — busca automática por &ldquo;Barreto&rdquo;)
                </label>
                <input
                  id="google-spreadsheet-id"
                  type="text"
                  value={spreadsheetIdInput}
                  onChange={(e) => setSpreadsheetIdInput(e.target.value)}
                  placeholder="Deixe em branco para localizar automaticamente"
                  className="mt-1.5 w-full rounded-lg border border-ink/20 bg-card px-3 py-2 text-sm text-ink focus:border-gold focus:outline-none"
                />
              </div>
              <div className="sm:col-span-4">
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() =>
                    onSyncGoogleWorkspace(spreadsheetIdInput.trim() || undefined)
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-solid px-4 py-2 text-sm font-medium text-white hover:bg-solid/90 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`h-4 w-4 text-gold-bright ${
                      isSyncing ? 'animate-spin' : ''
                    }`}
                  />
                  {isSyncing ? 'Lendo...' : 'Ler Planilha & Drive'}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Arquitetura Lida (Planilha & Google Drive) */}
      {architectureSnapshot && (
        <section className="rounded-xl border border-ink/15 bg-card p-6 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gold-ink">
                <Layers className="h-3.5 w-3.5" />
                <span>Leitura Somente Consulta</span>
              </div>
              <h2 className="mt-1 font-serif text-lg font-bold text-ink">
                Arquitetura Lida: {architectureSnapshot.spreadsheetTitle}
              </h2>
              <p className="mt-1 text-xs text-ink/70 tabular-nums">
                {architectureSnapshot.tabs.length} aba(s) analisada(s) · Aba
                ativa no painel:{' '}
                <strong className="text-ink">
                  {architectureSnapshot.activeTabTitle}
                </strong>{' '}
                · {architectureSnapshot.parsedClientsCount} clientes e{' '}
                {architectureSnapshot.parsedInstallmentsCount} parcelas
                carregadas
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyArchitecture}
              className="inline-flex items-center gap-2 rounded-lg border border-ink/20 bg-sunken px-3.5 py-2 text-xs font-medium text-ink hover:bg-ink/10 whitespace-nowrap shrink-0 self-start"
            >
              {copiedReport ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-700" />
                  Estrutura Copiada
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-gold-ink" />
                  Copiar Estrutura
                </>
              )}
            </button>
          </div>

          {/* Tabs discovered */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink/65">
              Abas encontradas na planilha
            </h3>
            <div className="space-y-2.5">
              {architectureSnapshot.tabs.map((tab) => {
                const isActive =
                  tab.title === architectureSnapshot.activeTabTitle;
                return (
                  <div
                    key={tab.sheetId}
                    className={`rounded-lg border p-4 transition-colors ${
                      isActive
                        ? 'border-gold bg-sunken/70'
                        : 'border-ink/12 bg-card'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-ink">
                          {tab.title}
                          {isActive && (
                            <span className="ml-2 text-xs font-medium text-gold-ink">
                              (Aba em uso no Dashboard)
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-ink/65 tabular-nums">
                          Cabeçalho detectado na linha {tab.headerRowNumber} ·{' '}
                          {tab.dataRowsCount} linha(s) com dados
                        </p>
                      </div>
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => onSelectSheetTab(tab.title)}
                          className="rounded-lg border border-ink/20 bg-card px-3 py-1.5 text-xs font-medium text-ink hover:bg-solid hover:text-white whitespace-nowrap"
                        >
                          Usar esta aba no painel
                        </button>
                      )}
                    </div>

                    <div className="mt-3 text-xs text-ink/75">
                      <span className="font-medium text-ink">
                        Colunas ({tab.headers.length}):{' '}
                      </span>
                      {tab.headers.length > 0
                        ? tab.headers.join(' · ')
                        : 'Nenhuma coluna identificada nesta aba'}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Drive architecture discovered */}
          <div className="border-t border-ink/12 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink/65">
                Estrutura lida no Google Drive
              </h3>
              {safeExternalHttpsUrl(architectureSnapshot.drive.rootFolderUrl) && (
                <a
                  href={safeExternalHttpsUrl(architectureSnapshot.drive.rootFolderUrl)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-gold-ink hover:underline"
                >
                  Abrir {architectureSnapshot.drive.rootFolderName}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>

            {architectureSnapshot.drive.rootFolderId ? (
              <div className="rounded-lg bg-sunken p-4 space-y-2.5 text-xs text-ink/80">
                <p>
                  Pasta localizada:{' '}
                  <strong className="text-ink">
                    {architectureSnapshot.drive.rootFolderName}
                  </strong>{' '}
                  ·{' '}
                  <span className="tabular-nums">
                    {architectureSnapshot.drive.totalClientFoldersCount} pasta(s)
                    de clientes mapeada(s)
                  </span>
                </p>

                {architectureSnapshot.drive.stageFolders.length > 0 && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
                    {architectureSnapshot.drive.stageFolders.map((sf) => {
                      const safeStageUrl = safeExternalHttpsUrl(sf.folderUrl);
                      if (!safeStageUrl) return null;
                      return (
                        <a
                          key={sf.folderName}
                          href={safeStageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between rounded-md border border-ink/12 bg-card px-3 py-2 hover:border-gold"
                        >
                          <span className="font-medium text-ink truncate">
                            {sf.folderName}
                          </span>
                          <span className="text-ink/65 tabular-nums shrink-0 ml-2">
                            {sf.clientCount} clientes
                          </span>
                        </a>
                      );
                    })}
                  </div>
                )}

                {architectureSnapshot.drive.sampleClientFolderNames.length >
                  0 && (
                  <p className="pt-1 text-ink/70">
                    <strong className="text-ink">
                      Exemplos de pastas encontradas:
                    </strong>{' '}
                    {architectureSnapshot.drive.sampleClientFolderNames
                      .slice(0, 8)
                      .join(', ')}
                    {architectureSnapshot.drive.totalClientFoldersCount > 8
                      ? '…'
                      : ''}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-ink/70">
                A pasta &ldquo;Clientes Tráfego Pago&rdquo; não foi encontrada
                automaticamente nesta conta Google. Verifique se ela está
                compartilhada com o e-mail conectado.
              </p>
            )}
          </div>
        </section>
      )}

      {/* 2. Sincronização Oficial (Servidor Autenticado · Planilha SSOT) */}
      <section className="rounded-xl border border-ink/12 bg-card p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-serif text-lg font-bold text-ink">
                2. Sincronização Oficial (Servidor Barreto Flow)
              </h2>
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-700/25 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                <Lock className="h-3 w-3" />
                Protegido no Servidor
              </span>
            </div>
            <p className="mt-1 text-sm text-ink/70">
              A integração com a planilha oficial{' '}
              <strong className="font-medium text-ink">
                Barreto — Honorários (Ads Família)
              </strong>
              , Google Drive e Agenda é gerenciada exclusivamente no backend do
              servidor com autenticação Firebase e segredo dedicado (sem URLs
              expostas no navegador).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onSyncAppsScript()}
            disabled={isSyncing}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-solid px-5 py-2.5 text-sm font-medium text-white hover:bg-solid/90 disabled:opacity-50 whitespace-nowrap shrink-0 self-start"
          >
            <RefreshCw
              className={`h-4 w-4 text-gold-bright ${
                isSyncing ? 'animate-spin' : ''
              }`}
            />
            {isSyncing ? 'Sincronizando Drive e Planilha...' : 'Sincronizar Agora'}
          </button>
        </div>

        <div className="rounded-lg bg-sunken p-4 text-xs leading-relaxed text-ink/75 space-y-1">
          <p className="font-semibold text-ink">
            Leitura Autenticada em Modo Somente Leitura (SWR 15s):
          </p>
          <p>
            Ao clicar em <strong>Sincronizar Agora</strong>, o painel consulta a
            rota protegida <code>/api/workspace/sync</code> com seu token de
            sessão Firebase, atualizando <code>clientes</code>,{' '}
            <code>parcelas</code>, <code>driveEtapas</code> e{' '}
            <code>eventosAgenda</code> sem enviar modificações para a planilha
            ou agenda.
          </p>
        </div>

        {appsScriptSummary && (
          <div
            className="rounded-lg border border-gold/45 bg-sunken/70 p-4 space-y-2"
            data-testid="apps-script-sync-summary"
          >
            <p className="text-xs font-semibold text-ink">
              Última leitura da Planilha Real (Somente Leitura)
            </p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
              <div className="rounded-md bg-card px-3 py-2 border border-ink/10">
                <p className="text-ink/60">Clientes</p>
                <p className="mt-0.5 text-sm font-bold text-ink tabular-nums">
                  {appsScriptSummary.clientesCount}
                </p>
              </div>
              <div className="rounded-md bg-card px-3 py-2 border border-ink/10">
                <p className="text-ink/60">Parcelas</p>
                <p className="mt-0.5 text-sm font-bold text-ink tabular-nums">
                  {appsScriptSummary.parcelasCount}
                </p>
              </div>
              <div className="rounded-md bg-card px-3 py-2 border border-ink/10">
                <p className="text-ink/60">Drive cruzado</p>
                <p className="mt-0.5 text-sm font-bold text-ink tabular-nums">
                  {appsScriptSummary.matchedDriveCount}/
                  {appsScriptSummary.driveEtapasCount}
                </p>
                <p className="text-[11px] text-ink/60 tabular-nums">
                  {appsScriptSummary.driveFilesCount} arquivo(s)
                </p>
              </div>
              <div className="rounded-md bg-card px-3 py-2 border border-ink/10">
                <p className="text-ink/60">Eventos Agenda</p>
                <p className="mt-0.5 text-sm font-bold text-ink tabular-nums">
                  {agendaLida === false
                    ? 'Não conferida'
                    : appsScriptSummary.eventosAgendaCount}
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 3. Modo de Demonstração */}
      {onResetDemo && (
      <section className="rounded-xl border border-ink/12 bg-card p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-serif text-base font-bold text-ink">
            Base de Demonstração (Direito de Família)
          </h2>
          <p className="mt-1 text-xs text-ink/65">
            Restaura os dados de teste com vencimentos agrupados nos dias 10,
            15, 17, 18, 20, 23, 27 e 30.
          </p>
          {config.lastSyncedAt && (
            <p className="mt-1 text-xs text-ink/55 tabular-nums">
              Última sincronização:{' '}
              {new Date(config.lastSyncedAt).toLocaleString('pt-BR')}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onResetDemo}
          className="inline-flex items-center gap-2 rounded-lg border border-ink/20 bg-card px-4 py-2 text-xs font-medium text-ink hover:bg-sunken whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RotateCcw className="h-3.5 w-3.5 text-gold-ink" />
          Restaurar Dados de Teste
        </button>
      </section>
      )}
    </div>
  );
};
