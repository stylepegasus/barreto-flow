/**
 * Native Google Cloud Workspace Reader for Cloud Run (zero external SDK dependencies).
 *
 * Uses the Google Cloud Metadata Server (service account identity on Cloud Run) to call
 * Google Sheets API v4, Google Drive API v3, and Google Calendar API v3 directly,
 * reducing SSOT sync latency from ~32s (Apps Script) to ~1-2s once the official
 * spreadsheet/folder is shared (read-only) with the Cloud Run service account.
 *
 * When running locally or before sharing is granted, callers cleanly fall back to
 * the hardened Google Apps Script v2.1 endpoint without interrupting the office panel.
 */

import { lerPlanilhaDeControle, type ControleBruto } from './controleCobrancas.ts';
import type {
  AgendaLeitura,
  AppsScriptCalendarEventRow,
  AppsScriptDriveEtapaRow,
  AppsScriptPayload,
  DriveFileContentResponse,
  DriveLeitura,
} from '../types/honorarios.ts';
import { lerAgendaGoogle } from './agendaCalendarApi.ts';
import { calcularPeriodoAgenda, hojeEmSaoPaulo } from './agendaCobrancas.ts';
import {
  ALLOWED_ASSISTANT_DOCUMENT_MIMES,
  MAX_DOCUMENT_BASE64_CHARS,
  MAX_DOCUMENT_TEXT_CHARS,
} from './assistantContext.ts';
import {
  buildAppsScriptPayloadFromSheetTabs,
  hasOfficialBarretoRelationalTabs,
} from './sheetArchitecture.ts';

const METADATA_BASE =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default';
const WORKSPACE_READONLY_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/calendar.readonly',
].join(',');

const METADATA_TIMEOUT_MS = 2_500;
const GOOGLE_API_TIMEOUT_MS = 20_000;
const MAX_DRIVE_FILE_BYTES = 12 * 1024 * 1024;
const MAX_FOLDER_TRAVERSAL_DEPTH = 12;
const DRIVE_FILES_CONCURRENCY = 4;
/** Pastas de cliente por consulta. Uma consulta por pasta estourava o tempo. */
const DRIVE_PASTAS_POR_LOTE = 20;
const DRIVE_TENTATIVAS = 3;
const DRIVE_ESPERA_MS = 300;
/** Depois disto, o que falta vira falha informada, em vez de segurar a tela. */
const DRIVE_LIMITE_MS = 60_000;

const OFFICIAL_TABS_TO_FETCH = [
  { name: 'Dashboard', range: "'Dashboard'!A1:L35" },
  { name: 'Clientes', range: "'Clientes'!A1:T600" },
  { name: 'Cobranças', range: "'Cobranças'!A1:W5000" },
  { name: 'Pagamentos', range: "'Pagamentos'!A1:N3000" },
  { name: 'Contratos', range: "'Contratos'!A1:J600" },
  { name: 'ZapSign', range: "'ZapSign'!A1:H600" },
] as const;

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

let cachedMetadataToken: CachedToken | null = null;
let cachedServiceAccountEmail: string | null | undefined = undefined;

export interface GoogleCloudNativeConfig {
  spreadsheetId: string;
  driveRootFolderId: string;
  calendarId: string;
  /** Planilha "Honorários - Controle Paulo e Bambu". Só no servidor. */
  controleSheetId: string;
  enabled: boolean;
}

export function resolveGoogleCloudNativeConfig(
  env: Record<string, string | undefined> = process.env
): GoogleCloudNativeConfig {
  const spreadsheetId = String(env.GOOGLE_SPREADSHEET_ID ?? '').trim();
  const driveRootFolderId = String(env.GOOGLE_DRIVE_ROOT_FOLDER_ID ?? '').trim();
  // "primary" seria a agenda (vazia) da própria conta de serviço: não vale.
  const calendarIdBruto = String(env.GOOGLE_CALENDAR_ID ?? '').trim();
  const controleSheetId = String(env.CONTROLE_PAULO_BAMBU_SHEET_ID ?? '').trim();
  const calendarId =
    calendarIdBruto.toLowerCase() === 'primary' ? '' : calendarIdBruto;
  const disabledFlag =
    String(env.GOOGLE_CLOUD_DIRECT_SYNC ?? 'true')
      .trim()
      .toLowerCase() === 'false';

  return {
    spreadsheetId,
    driveRootFolderId,
    calendarId,
    controleSheetId,
    enabled: !disabledFlag && Boolean(spreadsheetId),
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 2º Controle Paulo e Bambu. Nunca lança: a falha vai na própria leitura. */
export async function lerControleNoServidor(
  spreadsheetId: string,
  accessTokenOverride?: string
): Promise<ControleBruto> {
  return lerPlanilhaDeControle({
    spreadsheetId,
    accessToken: spreadsheetId
      ? await getGoogleCloudWorkspaceAccessToken(accessTokenOverride).catch(() => null)
      : null,
    buscar: (url, init) => fetchWithTimeout(url, init, GOOGLE_API_TIMEOUT_MS),
  });
}

export async function getCloudRunServiceAccountEmail(): Promise<string | null> {
  if (cachedServiceAccountEmail !== undefined) {
    return cachedServiceAccountEmail;
  }
  const envEmail = String(process.env.GCP_SERVICE_ACCOUNT_EMAIL ?? '').trim();
  if (envEmail) {
    cachedServiceAccountEmail = envEmail;
    return envEmail;
  }
  if (!process.env.K_SERVICE) {
    cachedServiceAccountEmail = null;
    return null;
  }
  try {
    const res = await fetchWithTimeout(
      `${METADATA_BASE}/email`,
      { headers: { 'Metadata-Flavor': 'Google' } },
      METADATA_TIMEOUT_MS
    );
    if (!res.ok) {
      cachedServiceAccountEmail = null;
      return null;
    }
    const email = (await res.text()).trim();
    cachedServiceAccountEmail = email || null;
    return cachedServiceAccountEmail;
  } catch {
    cachedServiceAccountEmail = null;
    return null;
  }
}

export async function getGoogleCloudWorkspaceAccessToken(
  overrideToken?: string
): Promise<string | null> {
  const direct = String(
    overrideToken ?? process.env.GOOGLE_CLOUD_ACCESS_TOKEN ?? ''
  ).trim();
  if (direct) return direct;

  const now = Date.now();
  if (cachedMetadataToken && cachedMetadataToken.expiresAtMs > now) {
    return cachedMetadataToken.accessToken;
  }

  // Only hit GCP Metadata Server when running on Cloud Run / GCE
  if (!process.env.K_SERVICE && !process.env.GOOGLE_CLOUD_PROJECT) {
    return null;
  }

  try {
    const url = `${METADATA_BASE}/token?scopes=${encodeURIComponent(WORKSPACE_READONLY_SCOPES)}`;
    const res = await fetchWithTimeout(
      url,
      { headers: { 'Metadata-Flavor': 'Google' } },
      METADATA_TIMEOUT_MS
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    const token = String(json.access_token ?? '').trim();
    if (!token) return null;
    const ttlSec = Math.max(60, Number(json.expires_in ?? 300) - 60);
    cachedMetadataToken = {
      accessToken: token,
      expiresAtMs: now + ttlSec * 1000,
    };
    return token;
  } catch {
    return null;
  }
}

async function fetchSheetsRelationalTabs(
  accessToken: string,
  spreadsheetId: string
): Promise<Record<string, unknown[][]>> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  };

  // Discover exact existing sheet titles first so optional missing tabs never fail batchGet
  const metaRes = await fetchWithTimeout(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
    { headers },
    GOOGLE_API_TIMEOUT_MS
  );
  if (!metaRes.ok) {
    throw new Error(`SHEETS_API_HTTP_${metaRes.status}`);
  }
  const metaJson = (await metaRes.json()) as {
    sheets?: Array<{ properties?: { title?: string } }>;
  };
  const availableTitles = new Set(
    (metaJson.sheets ?? [])
      .map((s) => String(s.properties?.title ?? '').trim())
      .filter(Boolean)
  );

  const selectedTabs = OFFICIAL_TABS_TO_FETCH.filter((t) =>
    availableTitles.has(t.name)
  );
  if (selectedTabs.length === 0) {
    throw new Error('SHEETS_NO_OFFICIAL_TABS');
  }

  const rangesQs = selectedTabs
    .map((t) => `ranges=${encodeURIComponent(t.range)}`)
    .join('&');
  const batchRes = await fetchWithTimeout(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesQs}&valueRenderOption=FORMATTED_VALUE`,
    { headers },
    GOOGLE_API_TIMEOUT_MS
  );
  if (!batchRes.ok) {
    throw new Error(`SHEETS_BATCH_HTTP_${batchRes.status}`);
  }
  const batchJson = (await batchRes.json()) as {
    valueRanges?: Array<{ values?: unknown[][] }>;
  };
  const valueRanges = batchJson.valueRanges ?? [];
  const tabRowsByTitle: Record<string, unknown[][]> = {};
  selectedTabs.forEach((t, idx) => {
    tabRowsByTitle[t.name] = valueRanges[idx]?.values ?? [];
  });

  if (!hasOfficialBarretoRelationalTabs(tabRowsByTitle)) {
    throw new Error('SHEETS_MISSING_RELATIONAL_TABS');
  }
  return tabRowsByTitle;
}

interface DriveApiFileEntry {
  id?: string;
  name?: string;
  mimeType?: string;
  webViewLink?: string;
  modifiedTime?: string;
  parents?: string[];
  size?: string;
  trashed?: boolean;
}

/** Repete só o que costuma passar sozinho: limite de uso, erro do Google e demora. */
async function pedirAoDrive(url: string, headers: Record<string, string>): Promise<Response> {
  for (let vez = 1; ; vez += 1) {
    let res: Response | null = null;
    let erro: unknown = new Error('DRIVE_API_SEM_RESPOSTA');
    try {
      res = await fetchWithTimeout(url, { headers }, GOOGLE_API_TIMEOUT_MS);
      // O Drive também responde 403 quando o limite de uso estoura.
      const limiteDeUso = res.status === 403 && /rateLimit/i.test(await res.clone().text());
      if (res.status !== 429 && res.status < 500 && !limiteDeUso) return res;
    } catch (e: unknown) {
      erro = e;
    }
    if (vez === DRIVE_TENTATIVAS) {
      if (res) return res;
      throw erro;
    }
    await new Promise((r) => setTimeout(r, DRIVE_ESPERA_MS * 2 ** (vez - 1)));
  }
}

async function listDriveChildren(
  accessToken: string,
  query: string,
  fields: string
): Promise<DriveApiFileEntry[]> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  };
  const collected: DriveApiFileEntry[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const qs = new URLSearchParams({
      q: query,
      fields: `nextPageToken,files(${fields})`,
      pageSize: '1000',
      includeItemsFromAllDrives: 'true',
      supportsAllDrives: 'true',
    });
    if (pageToken) qs.set('pageToken', pageToken);

    const res = await pedirAoDrive(
      `https://www.googleapis.com/drive/v3/files?${qs.toString()}`,
      headers
    );
    if (!res.ok) {
      throw new Error(`DRIVE_API_HTTP_${res.status}`);
    }
    const json = (await res.json()) as {
      files?: DriveApiFileEntry[];
      nextPageToken?: string;
    };
    if (Array.isArray(json.files)) {
      collected.push(...json.files);
    }
    pageToken = json.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 15);

  return collected;
}

async function fetchDriveEtapasNative(
  accessToken: string,
  rootFolderId: string
): Promise<{ etapas: AppsScriptDriveEtapaRow[]; naoLidas: number }> {
  if (!rootFolderId) return { etapas: [], naoLidas: 0 };
  const safeRoot = rootFolderId.replace(/'/g, "\\'");

  // 1. Stage folders directly under "Clientes Tráfego Pago"
  const stageFolders = await listDriveChildren(
    accessToken,
    `'${safeRoot}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    'id,name,webViewLink'
  );
  if (stageFolders.length === 0) return { etapas: [], naoLidas: 0 };

  // 2. Client folders inside each stage folder (parallel bounded)
  const clientFoldersWithStage: Array<{
    etapa: string;
    folder: DriveApiFileEntry;
  }> = [];

  await Promise.all(
    stageFolders.map(async (sf) => {
      if (!sf.id) return;
      const safeStageId = sf.id.replace(/'/g, "\\'");
      const children = await listDriveChildren(
        accessToken,
        `'${safeStageId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,
        'id,name,webViewLink'
      );
      for (const cf of children) {
        if (cf.id && cf.name) {
          clientFoldersWithStage.push({
            etapa: String(sf.name ?? '').trim(),
            folder: cf,
          });
        }
      }
    })
  );

  // As etapas chegam em ordem variável. A lista sai sempre igual.
  const ordem = (c: (typeof clientFoldersWithStage)[number]) => `${c.etapa}\n${c.folder.name}\n${c.folder.id}`;
  clientFoldersWithStage.sort((a, b) => (ordem(a) < ordem(b) ? -1 : 1));

  // 3. Arquivos das pastas de cliente, em lotes. O lote que falha é dividido até
  // isolar a pasta com problema, e ela conta como não lida: nunca como vazia.
  const arquivosPorPasta = new Map<string, DriveApiFileEntry[]>();
  const limite = Date.now() + DRIVE_LIMITE_MS;
  const lerLote = async (ids: string[]): Promise<void> => {
    if (Date.now() > limite) return;
    try {
      const pastas = ids.map((id) => `'${id.replace(/'/g, "\\'")}' in parents`).join(' or ');
      const files = await listDriveChildren(
        accessToken,
        `(${pastas}) and mimeType!='application/vnd.google-apps.folder' and trashed=false`,
        'id,name,mimeType,webViewLink,modifiedTime,parents'
      );
      const lidos = new Map<string, DriveApiFileEntry[]>(ids.map((id) => [id, []]));
      for (const f of files) {
        const donas = ids.length === 1 ? ids : ids.filter((id) => f.parents?.includes(id));
        if (donas.length === 0) throw new Error('DRIVE_ARQUIVO_SEM_PASTA');
        for (const id of donas) lidos.get(id)!.push(f);
      }
      for (const [id, lista] of lidos) arquivosPorPasta.set(id, lista);
    } catch {
      if (ids.length === 1) return;
      const meio = Math.ceil(ids.length / 2);
      await lerLote(ids.slice(0, meio));
      await lerLote(ids.slice(meio));
    }
  };

  const ids = [...new Set(clientFoldersWithStage.map((c) => String(c.folder.id)))];
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += DRIVE_PASTAS_POR_LOTE) lotes.push(ids.slice(i, i + DRIVE_PASTAS_POR_LOTE));
  await Promise.all(
    Array.from({ length: DRIVE_FILES_CONCURRENCY }, async () => {
      for (let lote = lotes.shift(); lote; lote = lotes.shift()) await lerLote(lote);
    })
  );

  const etapas = clientFoldersWithStage.map(({ etapa, folder }) => ({
    etapa,
    nomePasta: String(folder.name ?? '').trim(),
    urlPasta:
      String(folder.webViewLink ?? '').trim() ||
      `https://drive.google.com/drive/folders/${folder.id}`,
    arquivos: (arquivosPorPasta.get(String(folder.id)) ?? [])
      .filter((f) => Boolean(f.id && f.name))
      .map((f) => ({
        id: String(f.id),
        nome: String(f.name),
        mimeType: String(f.mimeType ?? 'application/octet-stream'),
        url:
          String(f.webViewLink ?? '').trim() ||
          `https://drive.google.com/file/d/${f.id}/view`,
        atualizadoEm: f.modifiedTime ? String(f.modifiedTime) : undefined,
      })),
  }));
  return { etapas, naoLidas: ids.length - arquivosPorPasta.size };
}

export async function fetchWorkspaceFromGoogleCloudAPIs(options: {
  spreadsheetId: string;
  driveRootFolderId?: string;
  calendarId?: string;
  controleSheetId?: string;
  todayISO?: string;
  accessTokenOverride?: string;
}): Promise<{
  payload: AppsScriptPayload;
  calendarIncluded: boolean;
  /** Período que a agenda precisa cobrir, derivado das parcelas em aberto. */
  periodoAgenda: { de: string; ate: string };
  /** Milissegundos de cada fonte, para o registro do servidor. */
  tempos: { planilha: number; drive: number; agenda: number };
}> {
  const inicio = Date.now();
  const token = await getGoogleCloudWorkspaceAccessToken(
    options.accessTokenOverride
  );
  if (!token) {
    throw new Error('GCP_ADC_TOKEN_UNAVAILABLE');
  }

  // 1º Planilha: sem ela não há carteira, então o erro sobe.
  const tabRowsByTitle = await fetchSheetsRelationalTabs(
    token,
    options.spreadsheetId
  );
  const planilha = buildAppsScriptPayloadFromSheetTabs(tabRowsByTitle, {
    todayISO: options.todayISO,
  });

  // 2º Controle: exceções da cobrança. A falha é informada e não para a leitura.
  const controleCobrancas = await lerControleNoServidor(
    options.controleSheetId ?? '',
    token
  );

  const fimPlanilha = Date.now();

  // 3º Drive: a falha é informada, não vira "pasta inexistente".
  let driveEtapas: AppsScriptDriveEtapaRow[] = [];
  let driveLeitura: DriveLeitura = {
    status: 'nao_configurado',
    motivo: 'A pasta raiz do Google Drive não está configurada no servidor.',
  };
  if (options.driveRootFolderId) {
    try {
      const drive = await fetchDriveEtapasNative(
        token,
        options.driveRootFolderId
      );
      driveEtapas = drive.etapas;
      driveLeitura =
        drive.naoLidas > 0
          ? {
              status: 'falhou',
              motivo: `${drive.naoLidas} de ${driveEtapas.length} pastas de clientes não responderam no Google Drive. A lista de arquivos está incompleta.`,
            }
          : driveEtapas.length > 0
          ? { status: 'lido' }
          : {
              status: 'falhou',
              motivo:
                'O Google Drive não devolveu nenhuma pasta de cliente. Confira a pasta raiz e o compartilhamento.',
            };
    } catch (err: unknown) {
      const codigo =
        err instanceof Error ? err.message.match(/HTTP_(\d{3})/)?.[1] : undefined;
      driveLeitura = {
        status: 'falhou',
        motivo: `A leitura do Google Drive falhou${codigo ? ` (HTTP ${codigo})` : ''}.`,
      };
    }
  }

  const fimDrive = Date.now();

  // 4º Calendar: período definido pelos vencimentos em aberto da planilha.
  const periodoAgenda = calcularPeriodoAgenda(
    (planilha.parcelas ?? [])
      .filter((p) => Number(p.faltaReceber ?? 0) > 0)
      .map((p) => p.vencimento),
    options.todayISO ?? hojeEmSaoPaulo()
  );
  const agenda: {
    eventos: AppsScriptCalendarEventRow[];
    leitura: AgendaLeitura;
  } = options.calendarId
    ? await lerAgendaGoogle({
        buscar: (url, init) =>
          fetchWithTimeout(url, init, GOOGLE_API_TIMEOUT_MS),
        accessToken: token,
        calendarId: options.calendarId,
        origem: 'agenda_configurada',
        periodo: periodoAgenda,
      })
    : {
        eventos: [],
        leitura: {
          status: 'nao_configurada',
          motivo:
            'GOOGLE_CALENDAR_ID não está definido no servidor com o ID da agenda de cobranças.',
        },
      };

  return {
    payload: {
      ...planilha,
      controleCobrancas,
      driveEtapas,
      driveLeitura,
      eventosAgenda: agenda.eventos,
      agendaLeitura: agenda.leitura,
    },
    calendarIncluded: agenda.leitura.status === 'lida',
    periodoAgenda,
    tempos: {
      planilha: fimPlanilha - inicio,
      drive: fimDrive - fimPlanilha,
      agenda: Date.now() - fimDrive,
    },
  };
}

async function isDriveFileInsideRootNative(
  accessToken: string,
  initialParents: string[],
  rootFolderId: string
): Promise<boolean> {
  const visited = new Set<string>();
  const queue: Array<{ id: string; depth: number }> = initialParents.map((id) => ({
    id,
    depth: 1,
  }));

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (!current.id || current.depth > MAX_FOLDER_TRAVERSAL_DEPTH) continue;
    if (current.id === rootFolderId) return true;
    if (visited.has(current.id)) continue;
    visited.add(current.id);

    const res = await fetchWithTimeout(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(current.id)}?fields=id,parents&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      GOOGLE_API_TIMEOUT_MS
    );
    if (!res.ok) continue;
    const meta = (await res.json()) as { parents?: string[] };
    for (const parentId of meta.parents ?? []) {
      queue.push({ id: parentId, depth: current.depth + 1 });
    }
  }
  return false;
}

export async function fetchDriveFileFromGoogleCloudAPI(options: {
  fileId: string;
  rootFolderId: string;
  accessTokenOverride?: string;
}): Promise<DriveFileContentResponse> {
  const token = await getGoogleCloudWorkspaceAccessToken(
    options.accessTokenOverride
  );
  if (!token) {
    throw new Error('GCP_ADC_TOKEN_UNAVAILABLE');
  }
  const headers = { Authorization: `Bearer ${token}` };

  const metaRes = await fetchWithTimeout(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(options.fileId)}?fields=id,name,mimeType,size,trashed,parents&supportsAllDrives=true`,
    { headers },
    GOOGLE_API_TIMEOUT_MS
  );
  if (!metaRes.ok) {
    throw new Error(`DRIVE_FILE_META_HTTP_${metaRes.status}`);
  }
  const meta = (await metaRes.json()) as DriveApiFileEntry;
  if (meta.trashed) {
    throw new Error('DRIVE_FILE_TRASHED');
  }

  const insideRoot = await isDriveFileInsideRootNative(
    token,
    meta.parents ?? [],
    options.rootFolderId
  );
  if (!insideRoot) {
    throw new Error('DRIVE_FILE_OUTSIDE_ROOT');
  }

  const mimeType = String(meta.mimeType ?? '').split(';')[0].trim().toLowerCase();
  const nome = String(meta.name ?? 'Documento').slice(0, 180);

  if (mimeType === 'application/vnd.google-apps.document') {
    const exportRes = await fetchWithTimeout(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(options.fileId)}/export?mimeType=text/plain`,
      { headers },
      GOOGLE_API_TIMEOUT_MS
    );
    if (!exportRes.ok) {
      throw new Error(`DRIVE_EXPORT_HTTP_${exportRes.status}`);
    }
    const text = (await exportRes.text()).slice(0, MAX_DOCUMENT_TEXT_CHARS);
    return { nome, mimeType: 'text/plain', formato: 'texto', conteudo: text };
  }

  if (!ALLOWED_ASSISTANT_DOCUMENT_MIMES.has(mimeType)) {
    throw new Error('DRIVE_UNSUPPORTED_MIME');
  }

  const sizeNum = Number(meta.size ?? 0);
  if (Number.isFinite(sizeNum) && sizeNum > MAX_DRIVE_FILE_BYTES) {
    throw new Error('DRIVE_FILE_TOO_LARGE');
  }

  const mediaRes = await fetchWithTimeout(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(options.fileId)}?alt=media&supportsAllDrives=true`,
    { headers },
    GOOGLE_API_TIMEOUT_MS
  );
  if (!mediaRes.ok) {
    throw new Error(`DRIVE_DOWNLOAD_HTTP_${mediaRes.status}`);
  }
  const buf = Buffer.from(await mediaRes.arrayBuffer());
  if (buf.length > MAX_DRIVE_FILE_BYTES) {
    throw new Error('DRIVE_FILE_TOO_LARGE');
  }
  const b64 = buf.toString('base64');
  if (b64.length > MAX_DOCUMENT_BASE64_CHARS) {
    throw new Error('DRIVE_FILE_TOO_LARGE');
  }

  return {
    nome,
    mimeType,
    formato: 'base64',
    conteudo: b64,
  };
}
