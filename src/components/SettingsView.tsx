import React, { useState } from 'react';
import { Titulo } from './flow/ui';
import { Dica } from './Dica';
import {
  CheckCircle2,
  Cloud,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Copy,
  Check,
  ExternalLink,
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

/** Uma linha por conexão: "Conferida" só quando a leitura terminou inteira. */
function situacaoDasConexoes(s: WorkspaceRuntimeStatus) {
  const g = s.integrations.googleCloudNative;
  const leitura = (
    status: string | undefined,
    ligada: boolean | undefined,
    lida: string,
    variavel: string
  ) => ({
    ok: status === 'lida',
    estado:
      status === 'lida'
        ? lida
        : status === 'parcial'
          ? 'Lida em parte'
          : status
            ? 'Não conferida'
            : ligada
              ? 'Aguardando leitura'
              : `Falta ${variavel}`,
  });
  const ligada = (ok: boolean, sim: string, nao: string) => ({ ok, estado: ok ? sim : nao });
  return [
    { nome: 'Processos', ...ligada(Boolean(s.integrations.processos?.configured), 'Ligada', 'Falta PROCESSOS_SHEET_ID') },
    { nome: 'Planilha oficial', ...ligada(s.integrations.appsScript.configured || g.configured, 'Conectada', 'Pendente') },
    { nome: 'Bambu', ...leitura(s.controleRead?.status, g.controleConfigured, 'Conferida', 'CONTROLE_PAULO_BAMBU_SHEET_ID') },
    { nome: 'Agenda', ...leitura(s.calendarRead?.status, g.calendarConfigured, 'Conferida', 'GOOGLE_CALENDAR_ID') },
    { nome: 'ZapSign', ...ligada(s.integrations.zapSign.configured, 'Conectado', 'Não configurado') },
    { nome: 'Dona', ...ligada(s.integrations.geminiDona.configured, 'Ativa', 'Não configurada') },
  ];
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
      <Titulo sub="O que o app conseguiu ler agora, fonte por fonte.">Conexões</Titulo>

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
              <h2 className="flex items-center gap-2 self-center font-serif text-base font-bold text-ink">
                Situação das conexões
                <Dica
                  texto={`Serviço ${runtimeStatus.service}, revisão ${runtimeStatus.revision}. Leitura por ${
                    runtimeStatus.syncEngine === 'google_cloud_native'
                      ? 'APIs do Google Cloud'
                      : runtimeStatus.syncEngine === 'apps_script_v2'
                        ? 'Apps Script'
                        : 'definir na primeira sincronização'
                  }.`}
                />
              </h2>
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
                Atualizar
              </button>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 text-xs">
            {situacaoDasConexoes(runtimeStatus).map((c) => (
              <div key={c.nome} className="rounded-lg bg-sunken px-3 py-2">
                <dt className="text-ink/60">{c.nome}</dt>
                <dd className={`mt-0.5 font-semibold ${c.ok ? 'text-emerald-800' : 'text-amber-800'}`}>{c.estado}</dd>
              </div>
            ))}
          </dl>

          {[runtimeStatus.controleRead, runtimeStatus.calendarRead].map(
            (leitura, i) =>
              leitura &&
              leitura.status !== 'lida' &&
              leitura.motivo && (
                <p key={i} role="alert" className="text-xs leading-relaxed text-amber-900">
                  {i === 0 ? 'Bambu' : 'Agenda'}: {leitura.motivo}
                </p>
              )
          )}

          {runtimeStatus.integrations.googleCloudNative.configured &&
            !runtimeStatus.integrations.googleCloudNative.active &&
            runtimeStatus.integrations.googleCloudNative.serviceAccountEmail && (
              <p className="rounded-lg border border-gold/45 bg-sunken/70 px-3.5 py-2.5 text-[11px] leading-relaxed text-ink/80">
                Leitura pelo Apps Script. Para ler direto do Google Cloud, compartilhe a planilha como Leitor com{' '}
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
              Somente leitura
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-ink/70">
              {config.readOnlyMode
                ? 'A planilha oficial não é alterada.'
                : 'Baixas e datas mudam a planilha oficial e a agenda.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={config.readOnlyMode}
          aria-label="Somente leitura"
          onClick={() => onToggleReadOnlyMode(!config.readOnlyMode)}
          className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 self-start sm:self-auto transition-colors ${
            config.readOnlyMode
              ? 'border-ink bg-solid text-white hover:bg-solid/90'
              : 'border-ink/20 bg-sunken text-ink hover:bg-ink/10'
          }`}
        >
          {config.readOnlyMode ? 'Ligado' : 'Desligado'}
        </button>
      </section>

      {/* Leitura com a conta da pessoa */}
      <section className="rounded-xl border border-ink/12 bg-card p-6 space-y-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="font-serif text-lg font-bold text-ink">Ler com a minha conta Google</h2>
            <p className="mt-0.5 text-sm text-ink/65">Só se a leitura do servidor falhar. Não altera nada.</p>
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
                  ID da planilha (opcional)
                </label>
                <input
                  id="google-spreadsheet-id"
                  type="text"
                  value={spreadsheetIdInput}
                  onChange={(e) => setSpreadsheetIdInput(e.target.value)}
                  placeholder="Em branco, o sistema localiza"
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
                  {isSyncing ? 'Lendo...' : 'Ler agora'}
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
              <h2 className="font-serif text-lg font-bold text-ink">{architectureSnapshot.spreadsheetTitle}</h2>
              <p className="mt-1 text-xs text-ink/70 tabular-nums">
                Aba {architectureSnapshot.activeTabTitle}: {architectureSnapshot.parsedClientsCount} clientes e{' '}
                {architectureSnapshot.parsedInstallmentsCount} parcelas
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
                  Copiada
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-gold-ink" />
                  Copiar estrutura
                </>
              )}
            </button>
          </div>

          {/* Tabs discovered */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-ink/75">Abas</h3>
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
                              em uso
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-ink/65 tabular-nums">
                          {tab.dataRowsCount} linhas, cabeçalho na linha {tab.headerRowNumber}
                        </p>
                      </div>
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => onSelectSheetTab(tab.title)}
                          className="rounded-lg border border-ink/20 bg-card px-3 py-1.5 text-xs font-medium text-ink hover:bg-solid hover:text-white whitespace-nowrap"
                        >
                          Usar esta aba
                        </button>
                      )}
                    </div>

                    <details className="mt-2 text-xs text-ink/75">
                      <summary className="cursor-pointer">{tab.headers.length} colunas</summary>
                      <p className="mt-1.5">{tab.headers.join(', ')}</p>
                    </details>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Drive architecture discovered */}
          <div className="border-t border-ink/12 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink/75">Drive</h3>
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
                  <strong className="text-ink">
                    {architectureSnapshot.drive.rootFolderName}
                  </strong>
                  :{' '}
                  <span className="tabular-nums">
                    {architectureSnapshot.drive.totalClientFoldersCount} pastas de clientes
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

              </div>
            ) : (
              <p className="text-xs text-ink/70">
                A pasta &ldquo;Clientes Tráfego Pago&rdquo; não está compartilhada com esta conta.
              </p>
            )}
          </div>
        </section>
      )}

      {/* Planilha oficial, lida no servidor */}
      <section className="rounded-xl border border-ink/12 bg-card p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <h2 className="font-serif text-lg font-bold text-ink sm:self-center">Planilha oficial</h2>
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
            {isSyncing ? 'Lendo...' : 'Sincronizar'}
          </button>
        </div>

        {appsScriptSummary && (
          <div
            className="rounded-lg border border-gold/45 bg-sunken/70 p-4 space-y-2"
            data-testid="apps-script-sync-summary"
          >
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
                <p className="text-ink/60">Pastas no Drive</p>
                <p className="mt-0.5 text-sm font-bold text-ink tabular-nums">
                  {appsScriptSummary.matchedDriveCount}/
                  {appsScriptSummary.driveEtapasCount}
                </p>
              </div>
              <div className="rounded-md bg-card px-3 py-2 border border-ink/10">
                <p className="text-ink/60">Eventos na agenda</p>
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

      {/* Dados de teste (só na demonstração local) */}
      {onResetDemo && (
      <section className="rounded-xl border border-ink/12 bg-card p-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-serif text-base font-bold text-ink">
            Dados de teste
          </h2>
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
          Restaurar
        </button>
      </section>
      )}
    </div>
  );
};
