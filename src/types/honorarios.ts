import type { ControleBruto } from '../utils/controleCobrancas.ts';

export type DriveStage =
  | '01- Etapa Luis'
  | '02- Etapa Carlos'
  | '03- Etapa Gilmar'
  | '03- Etapa Paulo Filho'
  | '04- Emendas'
  | '05- Execução'
  | 'Protocolados / Processo Ativo';

export const DRIVE_STAGES: DriveStage[] = [
  '01- Etapa Luis',
  '02- Etapa Carlos',
  '03- Etapa Gilmar',
  '03- Etapa Paulo Filho',
  '04- Emendas',
  '05- Execução',
  'Protocolados / Processo Ativo',
];

export type PaymentModality = 'Parcelado' | 'À vista' | 'Êxito 30%';

export const PAYMENT_MODALITIES: PaymentModality[] = [
  'Parcelado',
  'À vista',
  'Êxito 30%',
];

export type InstallmentStatus =
  | 'Em dia'
  | 'Atrasada'
  | 'Paga'
  | 'Aguardando baixa'
  | 'Fora da cobrança';

/**
 * Exceção da planilha de controle. Muda só a cobrança: valor, vencimento e
 * baixa da planilha oficial ficam intactos.
 */
export type ExcecaoCobranca =
  | { tipo: 'realinhada'; dataAcordada: string; aproximada?: boolean }
  | { tipo: 'aguardando_baixa'; pagaEm: string }
  | { tipo: 'fora_da_cobranca'; motivo: string };

export interface Installment {
  id: string;
  clientId: string;
  clientName: string;
  installmentNumber: number;
  totalInstallments: number;
  amount: number;
  receivedAmount?: number;
  remainingAmount?: number;
  /** Vencimento da planilha oficial. Para cobrar, use dataDeCobranca(). */
  dueDate: string; // YYYY-MM-DD
  excecao?: ExcecaoCobranca;
  paidDate?: string; // YYYY-MM-DD
  lastPaymentDate?: string; // YYYY-MM-DD (also tracks partial payments)
  isDateConfirmed?: boolean;
  rawStatus?: string;
  calendarEventId?: string;
  sheetRowNumber?: number;
}

export interface DriveFileItem {
  id: string;
  nome: string;
  mimeType: string;
  url: string;
  atualizadoEm?: string;
}

export interface ClientCase {
  id: string;
  fullName: string;
  cpf?: string;
  phone: string;
  caseType: string;
  processNumber?: string;
  driveStage: DriveStage;
  rawDriveStage?: string;
  driveFolderUrl: string;
  driveFiles?: DriveFileItem[];
  modality: PaymentModality;
  contractedTotal: number;
  sheetTotalPaid?: number;
  sheetRemainingBalance?: number;
  undatedBalance?: number;
  unlinkedCredit?: number;
  sheetStatus?: string;
  isCanceled?: boolean;
  /** Protesto, arquivada ou desistência, conforme a planilha de controle. */
  foraDaCobranca?: string;
  /** Contrato ou ação a conferir pela equipe. Não suspende a cobrança. */
  emConferencia?: boolean;
  notes?: string;
  installments: Installment[];
}

export interface InstallmentWithStatus extends Installment {
  status: InstallmentStatus;
  clientPhone: string;
  caseType: string;
  driveStage: DriveStage;
  modality: PaymentModality;
}

export interface DashboardKPIs {
  totalAReceber: number;
  saldoParcelasDatadas?: number;
  saldoSemData?: number;
  creditoAVincular?: number;
  /** Paga no Bambu, sem baixa na oficial. Continua no total oficial. */
  aguardandoBaixaValor: number;
  /** Protesto, arquivada ou desistência. Continua no total oficial. */
  foraDaCobrancaValor: number;
  /** Total oficial menos o que o Bambu tirou da cobrança. */
  totalACobrar: number;
  totalJaRecebido?: number;
  faltaNoMes?: number;
  isOfficialDashboardSource?: boolean;
  recebidoNoMes: number;
  previstoNoMes: number;
  parcelasEmAtrasoCount: number;
  parcelasEmAtrasoValor: number;
  vencimentosSemanaCount: number;
  vencimentosSemanaValor: number;
  ticketMedioCarteira: number;
  taxaAdimplencia: number;
  selectedMonthKey: string;
}

export interface MonthlyChartPoint {
  monthKey: string; // YYYY-MM
  label: string; // e.g., "Nov/26"
  previsto: number;
  recebido: number;
}

export interface BillingDaySummary {
  dateISO: string; // YYYY-MM-DD
  dayOfMonth: number;
  clientCount: number;
  totalAmount: number;
  overdueCount: number;
  paidCount: number;
  pendingCount: number;
  items: InstallmentWithStatus[];
}

export interface ClientTotals {
  totalContratado: number;
  totalPago: number;
  saldoRestante: number;
  situacao: 'Em dia' | 'Com atraso' | 'Quitado' | 'Aguardando êxito' | 'Cancelado' | 'Fora da cobrança';
  paidCount: number;
  totalInstallmentsCount: number;
}

export type ActiveTab =
  | 'dashboard'
  | 'calendario'
  | 'clientes'
  | 'metas'
  | 'configuracoes';

export type DataSourceMode = 'demo' | 'google_workspace' | 'apps_script';

export interface SyncConfig {
  appsScriptUrl: string;
  spreadsheetId: string;
  spreadsheetName: string;
  driveRootFolderName: string;
  lastSyncedAt: string | null;
  sourceMode: DataSourceMode;
  readOnlyMode: boolean;
}

export interface SheetTabArchitecture {
  title: string;
  sheetId: number;
  headerRowNumber: number; // 1-indexed
  headers: string[];
  totalRows: number;
  dataRowsCount: number;
  recognizedColumns: {
    clientName?: string;
    phone?: string;
    caseType?: string;
    driveStage?: string;
    modality?: string;
    amount?: string;
    installmentNumber?: string;
    dueDate?: string;
    paidDateOrStatus?: string;
    driveUrl?: string;
  };
}

export interface DriveFolderNode {
  id: string;
  name: string;
  webViewLink?: string;
  parents?: string[];
}

export interface DriveArchitectureSummary {
  rootFolderId: string | null;
  rootFolderName: string | null;
  rootFolderUrl: string | null;
  stageFolders: Array<{
    stage: DriveStage;
    folderName: string;
    folderUrl: string;
    clientCount: number;
  }>;
  directClientFoldersCount: number;
  totalClientFoldersCount: number;
  sampleClientFolderNames: string[];
  clientFolderLinks: Record<string, string>;
  clientStageByName: Record<string, DriveStage>;
}

export interface WorkspaceArchitectureSnapshot {
  inspectedAt: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  activeTabTitle: string;
  tabs: SheetTabArchitecture[];
  drive: DriveArchitectureSummary;
  parsedClientsCount: number;
  parsedInstallmentsCount: number;
}

export interface AppsScriptClientRow {
  id?: string | number;
  nome?: string;
  cpf?: string;
  telefone?: string;
  whatsapp?: string;
  acao?: string;
  totalContratado?: number | string;
  totalPago?: number | string;
  saldoRestante?: number | string;
  primeiroVencimento?: string;
  situacao?: string;
  modalidade?: string;
  parcelasRegulares?: number | string;
  entrada?: number | string;
  exitoPercentual?: number | string;
}

export interface AppsScriptInstallmentRow {
  idParcela?: string | number;
  idCliente?: string | number;
  cliente?: string;
  parcela?: string | number;
  vencimento?: string;
  previsto?: number | string;
  recebido?: number | string;
  faltaReceber?: number | string;
  situacao?: string;
  ultimoPagamento?: string;
  alerta?: string;
  dataConfirmada?: boolean | string;
  mesVencimento?: string;
  diaVencimento?: number | string;
}

export interface AppsScriptPaymentRow {
  idPagamento?: string;
  dataPagamento?: string;
  idCliente?: string;
  cliente?: string;
  valor?: number | string;
  meio?: string;
  tipo?: string;
  idParcela?: string;
  observacao?: string;
  mesRecebido?: string;
  valorAtivo?: number | string;
  statusRegistro?: string;
}

export interface AppsScriptContractRow {
  idCliente?: string;
  cliente?: string;
  cpf?: string;
  status?: string;
  acao?: string;
  modalidade?: string;
  valorTotal?: number | string;
}

export interface AppsScriptZapSignRefRow {
  documento?: string;
  cliente?: string;
  cpf?: string;
  status?: string;
  idCliente?: string;
  dataAssinatura?: string;
}

export interface AppsScriptDashboardSnapshot {
  mesReferencia?: string; // YYYY-MM
  saldoTotalAReceber: number;
  saldoParcelasDatadas: number;
  saldoSemData: number;
  creditoAVincular: number;
  totalJaRecebido: number;
  recebidoNoMes: number;
  previstoNoMes: number;
  parcelasAtrasadasValor: number;
  parcelasAtrasadasCount?: number;
  faltaParcelasMes: number;
  fromOfficialSheetTab?: boolean;
}

export interface AppsScriptDriveEtapaRow {
  etapa?: string;
  nomePasta?: string;
  urlPasta?: string;
  arquivos?: Array<{
    id?: string;
    nome?: string;
    mimeType?: string;
    url?: string;
    atualizadoEm?: string;
  }>;
}

export interface AppsScriptCalendarEventRow {
  id?: string;
  titulo?: string;
  inicio?: string;
  fim?: string;
  descricao?: string;
  diaInteiro?: boolean;
}

/** Como terminou a leitura da agenda. Agenda não lida não é agenda vazia. */
export interface AgendaLeitura {
  status: 'lida' | 'parcial' | 'falhou' | 'nao_configurada' | 'nao_confirmada';
  /**
   * `agenda_padrao` é a agenda principal da conta, lida sem GOOGLE_CALENDAR_ID.
   * Serve só para diagnóstico e nunca acompanha o status `lida`.
   */
  origem?: 'agenda_configurada' | 'agenda_padrao';
  /** Período lido (AAAA-MM-DD, São Paulo). */
  de?: string;
  ate?: string;
  motivo?: string;
}

export interface DriveLeitura {
  status: 'lido' | 'falhou' | 'nao_configurado';
  motivo?: string;
}

export interface AppsScriptPayload {
  dashboard?: Partial<AppsScriptDashboardSnapshot> & Record<string, unknown>;
  clientes?: AppsScriptClientRow[];
  parcelas?: AppsScriptInstallmentRow[];
  pagamentos?: AppsScriptPaymentRow[];
  contratos?: AppsScriptContractRow[];
  zapsignConferencia?: AppsScriptZapSignRefRow[];
  driveEtapas?: AppsScriptDriveEtapaRow[];
  eventosAgenda?: AppsScriptCalendarEventRow[];
  agendaLeitura?: AgendaLeitura;
  driveLeitura?: DriveLeitura;
  versaoContrato?: string;
  geradoEm?: string;
  /** Preenchido só pelo servidor. */
  controleCobrancas?: ControleBruto;
}

export interface AppsScriptSyncResult {
  clients: ClientCase[];
  calendarEvents: AppsScriptCalendarEventRow[];
  driveEtapas: AppsScriptDriveEtapaRow[];
  officialDashboard?: AppsScriptDashboardSnapshot;
  payments?: AppsScriptPaymentRow[];
  contracts?: AppsScriptContractRow[];
  zapSignRefs?: AppsScriptZapSignRefRow[];
  summary: {
    syncedAt: string;
    clientesCount: number;
    parcelasCount: number;
    pagamentosCount?: number;
    driveEtapasCount: number;
    matchedDriveCount: number;
    driveFilesCount: number;
    eventosAgendaCount: number;
  };
}

export interface DriveFileContentResponse {
  nome: string;
  mimeType: string;
  formato: 'base64' | 'texto';
  conteudo: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  createdAt: string;
  attachedDocument?: {
    fileId: string;
    fileName: string;
    clientName?: string;
    mimeType: string;
  };
}

export type SimulatorPresetId = 'conservador' | 'meta' | 'expansao';

export interface SimulatorInputs {
  monthlyAdsSpend: number;
  costPerLead: number;
  conversionRatePct: number;
  averageTicket: number;
  averageInstallments: number;
  estimatedDefaultPct: number;
}

export interface SimulatorOutputs {
  estimatedLeads: number;
  closedContractsPerMonth: number;
  grossContractedRevenue: number;
  addedMonthlyRecurringRevenue: number;
  netCashAfterDefault: number;
  projectedRoiPct: number;
  roiMultiple: number;
}

export interface PortfolioBaseline {
  averageTicket: number;
  averageInstallments: number;
  observedDefaultPct: number;
  fixedContractsCount: number;
}

export interface ProjectionChartPoint {
  monthKey: string;
  label: string;
  meta: number;
  previsto: number;
  recebido: number;
  projecao: number;
}

export interface ZapSignSigner {
  name: string;
  email?: string;
  phone?: string;
  cpf?: string;
  signedAt?: string;
}

export interface ZapSignSignedDoc {
  token: string;
  name: string;
  status: 'signed';
  createdAt: string;
  signedAt: string;
  signedFileUrl?: string;
  folderPath?: string;
  folderName?: string;
  signers: ZapSignSigner[];
}

export interface ZapSignState {
  configured: boolean;
  loading: boolean;
  error: string | null;
  lastFetchedAt: string | null;
  docs: ZapSignSignedDoc[];
}

export interface ZapSignDriveFolderInfo {
  etapa: string;
  nomePasta: string;
  urlPasta: string;
  isClosed: boolean;
  isExcludedFolder?: boolean;
}

export interface ZapSignCalendarMatchInfo {
  eventCount: number;
  latestEventTitle: string;
  latestEventDate?: string;
  eventIds: string[];
}

export type ZapSignSourceName = 'Sheets' | 'Drive' | 'Calendar';

export type ZapSignLinkageStatus =
  | 'vinculado_planilha'
  | 'vinculado_drive_ou_agenda_sem_planilha'
  | 'pendente_cadastro';

export type ZapSignAuditStatus =
  | 'matched_spreadsheet'
  | 'matched_google_ecosystem'
  | 'closed_archive'
  | 'excluded_folder'
  | 'procedural_non_contract'
  | 'missing_in_spreadsheet';

export interface ZapSignExtractedProfile {
  cleanName: string;
  candidateNames: string[];
  cpf?: string;
  phone?: string;
  email?: string;
  signedAt: string;
}

export interface ZapSignNormalizedTitle {
  rawTitle: string;
  normalizedTitle: string;
  extractedNames: string[];
  isProcedural: boolean;
}

export interface ZapSignFolderExclusionDiagnostic {
  excluded: boolean;
  source: 'zapsign' | 'drive' | 'client' | null;
  matchedRule?: string;
  folderLabel?: string;
  isClosedArchive: boolean;
}

export interface ZapSignDocumentDiagnostic {
  token: string;
  rawTitle: string;
  normalizedTitle: string;
  extractedNames: string[];
  primarySignerName: string;
  isProceduralTitle: boolean;
  folderExclusion: ZapSignFolderExclusionDiagnostic;
  sources: {
    zapsign: {
      signedAt: string;
      folderPath?: string;
      folderName?: string;
      clientSignersCount: number;
      ignoredFirmSignersCount: number;
      cpf?: string;
      phone?: string;
      email?: string;
    };
    sheets: {
      matched: boolean;
      clientId?: string;
      clientName?: string;
      score: number;
      matchCriteria?: 'cpf' | 'phone' | 'name' | 'co_holder' | null;
      reason?: string;
    };
    drive: {
      matched: boolean;
      etapa?: string;
      folderName?: string;
      folderUrl?: string;
      score: number;
      isExcludedFolder: boolean;
      reason?: string;
    };
    calendar: {
      matched: boolean;
      eventCount: number;
      latestEventTitle?: string;
      latestEventDate?: string;
      eventIds: string[];
      reason?: string;
    };
  };
  matchedSources: ZapSignSourceName[];
  auditStatus: ZapSignAuditStatus;
  linkageStatus: ZapSignLinkageStatus;
  matchScore: number;
  matchReason: string;
}

export interface ZapSignCrossReferenceItem {
  doc: ZapSignSignedDoc;
  primarySignerName: string;
  auditStatus: ZapSignAuditStatus;
  linkageStatus?: ZapSignLinkageStatus;
  matchedSources?: ZapSignSourceName[];
  matchedClientId?: string;
  matchedClientName?: string;
  matchScore?: number;
  matchReason?: string;
  inSpreadsheet: boolean;
  matchedClient?: ClientCase;
  driveFolder?: ZapSignDriveFolderInfo;
  calendarMatch?: ZapSignCalendarMatchInfo;
  extractedProfile?: ZapSignExtractedProfile;
  diagnostic?: ZapSignDocumentDiagnostic;
  groupedDocsCount?: number;
  groupedDocTokens?: string[];
}



