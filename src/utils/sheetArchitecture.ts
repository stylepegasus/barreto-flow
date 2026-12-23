import {
  DRIVE_STAGES,
  type AgendaLeitura,
  type AppsScriptCalendarEventRow,
  type AppsScriptClientRow,
  type AppsScriptContractRow,
  type AppsScriptDashboardSnapshot,
  type AppsScriptDriveEtapaRow,
  type AppsScriptInstallmentRow,
  type AppsScriptPayload,
  type AppsScriptPaymentRow,
  type AppsScriptZapSignRefRow,
  type ClientCase,
  type DriveArchitectureSummary,
  type DriveFolderNode,
  type DriveLeitura,
  type DriveStage,
  type Installment,
  type PaymentModality,
  type SheetTabArchitecture,
  type WorkspaceArchitectureSnapshot,
} from '../types/honorarios.ts';

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveStage(rawStage: string | undefined): DriveStage {
  const norm = normalizeText(rawStage ?? '');
  if (!norm) return DRIVE_STAGES[0];
  if (norm.includes('luis') || norm.startsWith('01')) return '01- Etapa Luis';
  if (norm.includes('carlos') || norm.startsWith('02')) return '02- Etapa Carlos';
  if (norm.includes('gilmar')) return '03- Etapa Gilmar';
  if (norm.includes('paulo')) return '03- Etapa Paulo Filho';
  if (norm.includes('execu')) return '05- Execução';
  if (norm.startsWith('03')) return '03- Etapa Gilmar';
  if (norm.includes('emenda') || norm.startsWith('04')) return '04- Emendas';
  if (
    norm.includes('protocol') ||
    norm.includes('ativo') ||
    norm.startsWith('05')
  ) {
    return 'Protocolados / Processo Ativo';
  }
  return DRIVE_STAGES[0];
}

function matchStageFolder(folderName: string): DriveStage | null {
  const norm = normalizeText(folderName);
  for (const stage of DRIVE_STAGES) {
    if (
      norm.includes(normalizeText(stage)) ||
      (stage.includes('Luis') && norm.includes('luis')) ||
      (stage.includes('Carlos') && norm.includes('carlos')) ||
      (stage.includes('Gilmar') && norm.includes('gilmar')) ||
      (stage.includes('Emendas') && norm.includes('emenda')) ||
      (stage.includes('Protocolados') && norm.includes('protocol'))
    ) {
      return stage;
    }
  }
  return null;
}

export function resolveModality(rawModality: string | undefined): PaymentModality {
  const norm = normalizeText(rawModality ?? '');
  if (norm.includes('vista') || norm.includes('a vista')) return 'À vista';
  if (norm.includes('exito') || norm.includes('30%')) return 'Êxito 30%';
  return 'Parcelado';
}

export interface StrictCurrencyParseResult {
  ok: boolean;
  value: number;
  raw: string;
  isEmpty: boolean;
  error?: string;
}

export interface StrictDateParseResult {
  ok: boolean;
  iso?: string;
  date?: Date;
  raw: string;
  isEmpty: boolean;
  error?: string;
}

export function toCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100);
}

export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

const SHEET_ERROR_TOKENS = new Set([
  '#ref!',
  '#value!',
  '#name?',
  '#div/0!',
  '#n/a',
  '#num!',
  '#error!',
  'nan',
  'infinity',
  '-infinity',
  'invalid date',
]);

const LEGITIMATE_EMPTY_CURRENCY_TOKENS = new Set([
  '-',
  '—',
  '–',
  '--',
  'n/a',
  'na',
  'isento',
  'exito',
  'a definir',
  'definir',
  'sem valor',
  'pendente',
  'nao se aplica',
]);

const LEGITIMATE_EMPTY_DATE_TOKENS = new Set([
  '-',
  '—',
  '–',
  '--',
  'true',
  'false',
  'sim',
  'nao',
  'verdadeiro',
  'falso',
  'sem data',
  'a definir',
  'definir',
  'definir vencimento',
  'sem vencimento',
  'aguardando',
  'aguardando protocolo',
  'aguardando publicacao',
  'aguardando sentenca',
  'aguardando exito',
  'pendente',
  'exito',
  'n/a',
  'na',
  'nao confirmado',
  'nao confirmada',
]);

function isValidCalendarDate(year: number, month: number, day: number): Date | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1900 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt;
}

/**
 * Strict BRL/numeric parser: converts strings like "R$ 1.500,00" into finite numbers
 * without silently leaking NaN/Infinity. Explicitly flags corrupted cells.
 */
export function parseBRLAmountStrict(raw: unknown): StrictCurrencyParseResult {
  if (raw === null || raw === undefined || typeof raw === 'boolean') {
    return {
      ok: true,
      value: 0,
      raw: typeof raw === 'boolean' ? String(raw) : '',
      isEmpty: true,
    };
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return {
        ok: false,
        value: 0,
        raw: String(raw),
        isEmpty: false,
        error: `Valor numérico inválido (${String(raw)})`,
      };
    }
    return {
      ok: true,
      value: fromCents(toCents(raw)),
      raw: String(raw),
      isEmpty: false,
    };
  }

  const rawText = String(raw).trim();
  const normalizedToken = normalizeText(rawText);
  if (!rawText || LEGITIMATE_EMPTY_CURRENCY_TOKENS.has(normalizedToken)) {
    return { ok: true, value: 0, raw: rawText, isEmpty: true };
  }

  const lower = rawText.toLowerCase();
  if (SHEET_ERROR_TOKENS.has(lower)) {
    return {
      ok: false,
      value: 0,
      raw: rawText,
      isEmpty: false,
      error: `Erro de fórmula na célula financeira (${rawText})`,
    };
  }

  let isNegative = false;
  let cleaned = rawText
    .replace(/\u00A0/g, ' ')
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .trim();

  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    isNegative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (cleaned.startsWith('-')) {
    isNegative = true;
    cleaned = cleaned.slice(1).trim();
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1).trim();
  }

  // Strip optional percentage sign for percentage fields (e.g. "30%")
  cleaned = cleaned.replace(/%$/, '');

  if (!cleaned || !/^[\d.,]+$/.test(cleaned)) {
    return {
      ok: false,
      value: 0,
      raw: rawText,
      isEmpty: false,
      error: `Formato monetário corrompido ("${rawText}")`,
    };
  }

  let numericStr = cleaned;
  const commaCount = (cleaned.match(/,/g) ?? []).length;
  const dotCount = (cleaned.match(/\./g) ?? []).length;

  if (commaCount > 1) {
    return {
      ok: false,
      value: 0,
      raw: rawText,
      isEmpty: false,
      error: `Múltiplas vírgulas no valor monetário ("${rawText}")`,
    };
  }

  if (commaCount === 1) {
    // Brazilian format: 1.500,00 or 1500,50
    const parts = cleaned.split(',');
    if (parts[1].includes('.')) {
      return {
        ok: false,
        value: 0,
        raw: rawText,
        isEmpty: false,
        error: `Separador decimal inconsistente ("${rawText}")`,
      };
    }
    numericStr = `${parts[0].replace(/\./g, '')}.${parts[1]}`;
  } else if (dotCount > 0) {
    // Dot without comma: 1500.50 -> decimal; 1.500 or 1.500.000 -> thousands separator
    if (dotCount === 1 && /^\d+\.\d{1,2}$/.test(cleaned)) {
      numericStr = cleaned;
    } else if (/^\d{1,3}(?:\.\d{3})+$/.test(cleaned)) {
      numericStr = cleaned.replace(/\./g, '');
    } else {
      return {
        ok: false,
        value: 0,
        raw: rawText,
        isEmpty: false,
        error: `Separador de milhar/decimal inválido ("${rawText}")`,
      };
    }
  }

  const parsed = Number(numericStr);
  if (!Number.isFinite(parsed)) {
    return {
      ok: false,
      value: 0,
      raw: rawText,
      isEmpty: false,
      error: `Conversão numérica falhou ("${rawText}")`,
    };
  }

  const signed = isNegative ? -parsed : parsed;
  return {
    ok: true,
    value: Math.round(signed * 100) / 100,
    raw: rawText,
    isEmpty: false,
  };
}

export function parseBRLAmount(raw: unknown): number {
  const result = parseBRLAmountStrict(raw);
  return result.ok && Number.isFinite(result.value) ? result.value : 0;
}

/**
 * Strict date parser: converts DD/MM/YYYY, YYYY-MM-DD, Date objects, and Google Sheets
 * serial dates into both ISO string and validated UTC Date without silent rollovers or Invalid Date.
 */
export function parseFlexibleDateStrict(raw: unknown): StrictDateParseResult {
  if (raw === null || raw === undefined || typeof raw === 'boolean') {
    return {
      ok: true,
      raw: typeof raw === 'boolean' ? String(raw) : '',
      isEmpty: true,
    };
  }

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      return {
        ok: false,
        raw: 'Invalid Date',
        isEmpty: false,
        error: 'Objeto Date inválido',
      };
    }
    const iso = raw.toISOString().slice(0, 10);
    const dt = new Date(`${iso}T00:00:00.000Z`);
    return { ok: true, iso, date: dt, raw: iso, isEmpty: false };
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 20000 || raw >= 80000) {
      return {
        ok: false,
        raw: String(raw),
        isEmpty: false,
        error: `Número serial de data fora do intervalo (${String(raw)})`,
      };
    }
    // Google Sheets serial date (days since 1899-12-30)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(raw) * 86400000;
    const dt = new Date(utcMs);
    if (Number.isNaN(dt.getTime())) {
      return {
        ok: false,
        raw: String(raw),
        isEmpty: false,
        error: `Serial de data inválido (${String(raw)})`,
      };
    }
    const iso = dt.toISOString().slice(0, 10);
    return { ok: true, iso, date: dt, raw: String(raw), isEmpty: false };
  }

  const text = String(raw).trim();
  const normalizedToken = normalizeText(text);
  if (!text || LEGITIMATE_EMPTY_DATE_TOKENS.has(normalizedToken)) {
    return { ok: true, raw: text, isEmpty: true };
  }

  const lower = text.toLowerCase();
  if (SHEET_ERROR_TOKENS.has(lower)) {
    return {
      ok: false,
      raw: text,
      isEmpty: false,
      error: `Erro de fórmula na célula de data (${text})`,
    };
  }

  // ISO format: YYYY-MM-DD (optionally followed by T... or time)
  const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const dt = isValidCalendarDate(year, month, day);
    if (!dt) {
      return {
        ok: false,
        raw: text,
        isEmpty: false,
        error: `Data ISO inexistente no calendário ("${text}")`,
      };
    }
    const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { ok: true, iso, date: dt, raw: text, isEmpty: false };
  }

  // Brazilian format: DD/MM/YYYY or D/M/YY (optionally with trailing time)
  const brMatch = text.match(
    /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/
  );
  if (brMatch) {
    const day = Number(brMatch[1]);
    const month = Number(brMatch[2]);
    const year = Number(brMatch[3].length === 2 ? `20${brMatch[3]}` : brMatch[3]);
    const dt = isValidCalendarDate(year, month, day);
    if (!dt) {
      return {
        ok: false,
        raw: text,
        isEmpty: false,
        error: `Data brasileira inexistente no calendário ("${text}")`,
      };
    }
    const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return { ok: true, iso, date: dt, raw: text, isEmpty: false };
  }

  return {
    ok: false,
    raw: text,
    isEmpty: false,
    error: `Formato de data não reconhecido ("${text}")`,
  };
}

export function parseFlexibleDateISO(raw: unknown): string | undefined {
  const result = parseFlexibleDateStrict(raw);
  return result.ok ? result.iso : undefined;
}

/**
 * Checks whether a Drive folder URL points to a specific, valid Google Drive folder
 * (rejecting empty values, malformed URLs, non-HTTPS schemes, and the generic /my-drive fallback).
 */
export function isValidDriveFolderUrl(url?: string): boolean {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname !== 'drive.google.com') return false;
    if (
      parsed.pathname === '/drive/my-drive' ||
      parsed.pathname === '/drive/my-drive/'
    ) {
      return false;
    }
    return (
      /^\/drive(?:\/u\/\d+)?\/folders\/[a-zA-Z0-9_-]{4,}/.test(parsed.pathname) ||
      (parsed.pathname === '/open' && Boolean(parsed.searchParams.get('id')))
    );
  } catch {
    return false;
  }
}

export function analyzeDriveArchitecture(
  folders: DriveFolderNode[],
  preferredNames: string[] = ['Clientes Tráfego Pago', 'Cliente Tráfego Pago']
): DriveArchitectureSummary {
  const normalizedPrefs = preferredNames.map(normalizeText);

  // Prefer exact match, then partial match on Clientes/Cliente Tráfego Pago
  const rootFolder =
    folders.find((f) => normalizedPrefs.includes(normalizeText(f.name))) ??
    folders.find((f) => {
      const n = normalizeText(f.name);
      return (
        n.includes('clientes trafego pago') ||
        n.includes('cliente trafego pago') ||
        (n.includes('trafego pago') && n.includes('cliente'))
      );
    }) ??
    null;

  const folderUrl = (f: DriveFolderNode) =>
    f.webViewLink ?? `https://drive.google.com/drive/folders/${f.id}`;

  const stageFoldersMap = new Map<
    string,
    { stage: DriveStage; folder: DriveFolderNode; clientCount: number }
  >();
  const clientFolderLinks: Record<string, string> = {};
  const clientStageByName: Record<string, DriveStage> = {};
  const sampleClientFolderNames: string[] = [];
  let directClientFoldersCount = 0;
  let totalClientFoldersCount = 0;

  if (rootFolder) {
    const directChildren = folders.filter((f) =>
      f.parents?.includes(rootFolder.id)
    );

    for (const child of directChildren) {
      const matchedStage = matchStageFolder(child.name);
      if (matchedStage) {
        stageFoldersMap.set(child.id, {
          stage: matchedStage,
          folder: child,
          clientCount: 0,
        });
      } else {
        // Direct client folder inside "Clientes Tráfego Pago"
        const key = normalizeText(child.name);
        if (key) {
          clientFolderLinks[key] = folderUrl(child);
          directClientFoldersCount += 1;
          totalClientFoldersCount += 1;
          if (sampleClientFolderNames.length < 15) {
            sampleClientFolderNames.push(child.name);
          }
        }
      }
    }

    // Grandchildren inside stage folders
    for (const folder of folders) {
      const parentStageId = folder.parents?.find((p) => stageFoldersMap.has(p));
      if (!parentStageId) continue;

      const stageEntry = stageFoldersMap.get(parentStageId)!;
      stageEntry.clientCount += 1;
      totalClientFoldersCount += 1;

      const key = normalizeText(folder.name);
      if (key) {
        clientFolderLinks[key] = folderUrl(folder);
        clientStageByName[key] = stageEntry.stage;
        if (sampleClientFolderNames.length < 15) {
          sampleClientFolderNames.push(folder.name);
        }
      }
    }
  } else {
    // Fallback if root wasn't returned (e.g. user shared only stage folders directly)
    for (const folder of folders) {
      const matchedStage = matchStageFolder(folder.name);
      if (matchedStage) {
        stageFoldersMap.set(folder.id, {
          stage: matchedStage,
          folder,
          clientCount: 0,
        });
      }
    }
    for (const folder of folders) {
      const parentStageId = folder.parents?.find((p) => stageFoldersMap.has(p));
      if (!parentStageId) continue;
      const stageEntry = stageFoldersMap.get(parentStageId)!;
      stageEntry.clientCount += 1;
      totalClientFoldersCount += 1;
      const key = normalizeText(folder.name);
      if (key) {
        clientFolderLinks[key] = folderUrl(folder);
        clientStageByName[key] = stageEntry.stage;
        if (sampleClientFolderNames.length < 15) {
          sampleClientFolderNames.push(folder.name);
        }
      }
    }
  }

  const stageFolders = Array.from(stageFoldersMap.values())
    .sort(
      (a, b) =>
        DRIVE_STAGES.indexOf(a.stage) - DRIVE_STAGES.indexOf(b.stage)
    )
    .map((entry) => ({
      stage: entry.stage,
      folderName: entry.folder.name,
      folderUrl: folderUrl(entry.folder),
      clientCount: entry.clientCount,
    }));

  return {
    rootFolderId: rootFolder?.id ?? null,
    rootFolderName: rootFolder?.name ?? null,
    rootFolderUrl: rootFolder ? folderUrl(rootFolder) : null,
    stageFolders,
    directClientFoldersCount,
    totalClientFoldersCount,
    sampleClientFolderNames,
    clientFolderLinks,
    clientStageByName,
  };
}

const HEADER_KEYWORDS = [
  'cliente',
  'nome',
  'telefone',
  'whatsapp',
  'celular',
  'contato',
  'acao',
  'assunto',
  'caso',
  'processo',
  'etapa',
  'pasta',
  'drive',
  'modalidade',
  'forma',
  'pagamento',
  'valor',
  'honorario',
  'parcela',
  'vencimento',
  'data',
  'status',
  'situacao',
  'quitacao',
  'pago',
  'observacao',
  'obs',
];

export function detectHeaderRowIndex(rows: unknown[][]): number {
  if (rows.length === 0) return 0;
  const maxScan = Math.min(rows.length, 25);
  let bestIdx = 0;
  let bestScore = -1;

  for (let r = 0; r < maxScan; r++) {
    const row = rows[r] ?? [];
    const cells = row
      .map((c) => normalizeText(String(c ?? '')))
      .filter(Boolean);
    if (cells.length < 2) continue;

    let keywordHits = 0;
    for (const cell of cells) {
      if (HEADER_KEYWORDS.some((kw) => cell.includes(kw))) {
        keywordHits += 1;
      }
    }

    const score = keywordHits * 10 + cells.length;
    if (keywordHits > 0 && score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }

  return bestIdx;
}

interface ColumnIndices {
  idxName: number;
  idxPhone: number;
  idxCase: number;
  idxStage: number;
  idxModality: number;
  idxAmount: number;
  idxParcelNum: number;
  idxDueDate: number;
  idxPaidDate: number;
  idxDriveUrl: number;
}

function detectColumns(rawHeaders: string[]): ColumnIndices {
  const normHeaders = rawHeaders.map((h) => normalizeText(h));
  const findCol = (candidates: string[], exclude: number[] = []): number =>
    normHeaders.findIndex(
      (h, idx) =>
        !exclude.includes(idx) &&
        h.length > 0 &&
        candidates.some((c) => h.includes(c))
    );

  const idxName = findCol(['cliente', 'nome completo', 'nome']);
  const idxPhone = findCol(['whatsapp', 'telefone', 'celular', 'fone', 'contato']);
  const idxCase = findCol(['acao', 'tipo de acao', 'assunto', 'demanda', 'caso', 'processo']);
  const idxStage = findCol(['etapa', 'fase', 'pasta drive', 'pasta']);
  const idxModality = findCol(['modalidade', 'forma', 'tipo pagamento', 'plano']);
  const idxAmount = findCol(
    ['valor parcela', 'valor da parcela', 'valor', 'honorario', 'total'],
    []
  );
  const idxParcelNum = findCol(['parcela', 'num parcela', 'numero', 'qtd'], [idxAmount]);
  const idxDueDate = findCol(['vencimento', 'data venc', 'data cobranca', 'dia venc', 'data']);
  const idxPaidDate = findCol(
    ['quitacao', 'pago em', 'data pagamento', 'pagamento em', 'status', 'situacao'],
    [idxDueDate, idxModality]
  );
  const idxDriveUrl = findCol(['link drive', 'url drive', 'link pasta', 'drive', 'link']);

  return {
    idxName,
    idxPhone,
    idxCase,
    idxStage,
    idxModality,
    idxAmount,
    idxParcelNum,
    idxDueDate,
    idxPaidDate,
    idxDriveUrl,
  };
}

export function inspectTabArchitecture(
  title: string,
  sheetId: number,
  rows: unknown[][]
): SheetTabArchitecture {
  const headerIdx = detectHeaderRowIndex(rows);
  const rawHeaderRow = (rows[headerIdx] ?? []).map((cell) =>
    String(cell ?? '').trim()
  );
  // Trim trailing empty header cells
  let lastNonEmpty = rawHeaderRow.length - 1;
  while (lastNonEmpty >= 0 && !rawHeaderRow[lastNonEmpty]) {
    lastNonEmpty -= 1;
  }
  const headers = rawHeaderRow.slice(0, lastNonEmpty + 1);
  const cols = detectColumns(headers);

  const dataRows = rows.slice(headerIdx + 1).filter((row) =>
    Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== '')
  );

  const labelAt = (idx: number) =>
    idx >= 0 && headers[idx] ? headers[idx] : undefined;

  return {
    title,
    sheetId,
    headerRowNumber: headerIdx + 1,
    headers,
    totalRows: rows.length,
    dataRowsCount: dataRows.length,
    recognizedColumns: {
      clientName: labelAt(cols.idxName),
      phone: labelAt(cols.idxPhone),
      caseType: labelAt(cols.idxCase),
      driveStage: labelAt(cols.idxStage),
      modality: labelAt(cols.idxModality),
      amount: labelAt(cols.idxAmount),
      installmentNumber: labelAt(cols.idxParcelNum),
      dueDate: labelAt(cols.idxDueDate),
      paidDateOrStatus: labelAt(cols.idxPaidDate),
      driveUrl: labelAt(cols.idxDriveUrl),
    },
  };
}

export function chooseBestClientsTab(tabs: SheetTabArchitecture[]): SheetTabArchitecture | null {
  if (tabs.length === 0) return null;
  let best = tabs[0];
  let bestScore = -1;

  for (const tab of tabs) {
    const rec = tab.recognizedColumns;
    let score = 0;
    if (rec.clientName) score += 30;
    if (rec.amount) score += 20;
    if (rec.dueDate) score += 20;
    if (rec.paidDateOrStatus) score += 10;
    if (rec.installmentNumber) score += 10;
    if (rec.driveStage) score += 5;
    if (tab.dataRowsCount > 0) score += Math.min(tab.dataRowsCount, 25);

    const normTitle = normalizeText(tab.title);
    if (normTitle.includes('honorario') || normTitle.includes('cliente') || normTitle.includes('parcela') || normTitle.includes('cobranca')) {
      score += 10;
    }
    if (
      normTitle.includes('anterior') ||
      normTitle.includes('arquivo') ||
      normTitle.includes('origem') ||
      normTitle.includes('lista')
    ) {
      score -= 40;
    }

    if (score > bestScore) {
      bestScore = score;
      best = tab;
    }
  }

  return best;
}

function findClientInDrive(
  clientName: string,
  driveSummary?: DriveArchitectureSummary
): { folderUrl?: string; stage?: DriveStage } {
  if (!driveSummary) return {};
  const key = normalizeText(clientName);
  if (!key) return {};

  if (driveSummary.clientFolderLinks[key] || driveSummary.clientStageByName[key]) {
    return {
      folderUrl: driveSummary.clientFolderLinks[key],
      stage: driveSummary.clientStageByName[key],
    };
  }

  // Fuzzy match if Drive folder has prefix or suffix (e.g. "01 - Maria Silva - Divórcio")
  const matchingKey = Object.keys(driveSummary.clientFolderLinks).find(
    (folderKey) =>
      folderKey.length >= 4 &&
      (folderKey.includes(key) || key.includes(folderKey))
  );
  if (matchingKey) {
    return {
      folderUrl: driveSummary.clientFolderLinks[matchingKey],
      stage: driveSummary.clientStageByName[matchingKey],
    };
  }

  return {};
}

export function parseSheetTabToClients(
  rows: unknown[][],
  driveSummary?: DriveArchitectureSummary,
  fallbackTodayISO: string = new Date().toISOString().slice(0, 10)
): ClientCase[] {
  if (rows.length < 2) return [];

  const headerIdx = detectHeaderRowIndex(rows);
  const rawHeaders = (rows[headerIdx] ?? []).map((h) => String(h ?? '').trim());
  const cols = detectColumns(rawHeaders);

  const clientMap = new Map<string, ClientCase>();
  const dataRows = rows.slice(headerIdx + 1);

  dataRows.forEach((row, offset) => {
    try {
      if (!Array.isArray(row)) return;
      const sheetRowNumber = headerIdx + 2 + offset;
      const nameCol = cols.idxName >= 0 ? cols.idxName : 0;
      const rawName = String(row[nameCol] ?? '').trim();

      // Skip empty or obvious summary/total lines
      if (!rawName) return;
      const clientKey = normalizeText(rawName);
      if (
        clientKey === 'total' ||
        clientKey === 'totais' ||
        clientKey.startsWith('total ')
      ) {
        return;
      }

      const amountParsed = parseBRLAmountStrict(
        row[cols.idxAmount >= 0 ? cols.idxAmount : 3]
      );
      const amount = amountParsed.ok && amountParsed.value > 0 ? amountParsed.value : 0;
      const dueDateParsed = parseFlexibleDateStrict(
        row[cols.idxDueDate >= 0 ? cols.idxDueDate : 4]
      );
      const dueDate = dueDateParsed.ok ? dueDateParsed.iso : undefined;

      const paidCol = cols.idxPaidDate >= 0 ? cols.idxPaidDate : 5;
      const rawPaidOrStatus = String(row[paidCol] ?? '').trim();
      const normPaidStatus = normalizeText(rawPaidOrStatus);
      const isMarkedPaid =
        normPaidStatus.includes('pag') ||
        normPaidStatus.includes('quit') ||
        normPaidStatus === 'sim' ||
        normPaidStatus === 'ok' ||
        normPaidStatus.includes('recebid');
      const paidDateParsed = parseFlexibleDateStrict(rawPaidOrStatus);
      const parsedPaidDate =
        (paidDateParsed.ok ? paidDateParsed.iso : undefined) ??
        (isMarkedPaid ? dueDate ?? fallbackTodayISO : undefined);

      const parcelText = String(
        cols.idxParcelNum >= 0 ? row[cols.idxParcelNum] ?? '' : ''
      ).trim();
      const parcelMatch = parcelText.match(/(\d+)\s*\/\s*(\d+)/);

      const driveMatch = findClientInDrive(rawName, driveSummary);

      let existing = clientMap.get(clientKey);
      if (!existing) {
        const explicitStage =
          cols.idxStage >= 0 ? String(row[cols.idxStage] ?? '').trim() : '';
        const stage = explicitStage
          ? resolveStage(explicitStage)
          : driveMatch.stage ?? DRIVE_STAGES[0];
        const modality = resolveModality(
          cols.idxModality >= 0 ? String(row[cols.idxModality] ?? '') : ''
        );
        const explicitDriveUrl =
          cols.idxDriveUrl >= 0 ? String(row[cols.idxDriveUrl] ?? '').trim() : '';
        const driveUrl =
          explicitDriveUrl ||
          driveMatch.folderUrl ||
          driveSummary?.rootFolderUrl ||
          'https://drive.google.com/drive/my-drive';

        const rawPhone =
          cols.idxPhone >= 0 ? String(row[cols.idxPhone] ?? '').trim() : '';
        const rawCase =
          cols.idxCase >= 0 ? String(row[cols.idxCase] ?? '').trim() : '';

        existing = {
          id: `gs-${sheetRowNumber}`,
          fullName: rawName,
          phone: rawPhone,
          caseType: rawCase || 'Direito de Família',
          driveStage: stage,
          driveFolderUrl: driveUrl,
          modality,
          contractedTotal: amount,
          installments: [],
        };
        clientMap.set(clientKey, existing);
      } else if (amount > 0) {
        existing.contractedTotal =
          Math.round((existing.contractedTotal + amount) * 100) / 100;
      }

      if (dueDate && amount > 0) {
        const inst: Installment = {
          id: `gs-row-${sheetRowNumber}`,
          clientId: existing.id,
          clientName: existing.fullName,
          installmentNumber: parcelMatch
            ? Number(parcelMatch[1])
            : existing.installments.length + 1,
          totalInstallments: parcelMatch
            ? Number(parcelMatch[2])
            : existing.installments.length + 1,
          amount,
          dueDate,
          paidDate: parsedPaidDate,
          sheetRowNumber,
        };
        existing.installments.push(inst);
      }
    } catch {
      // Fault isolation: never allow a corrupted row to break the remaining portfolio
    }
  });

  return Array.from(clientMap.values()).map((client) => {
    const count = client.installments.length;
    return {
      ...client,
      installments: client.installments.map((inst, i) => ({
        ...inst,
        installmentNumber: inst.installmentNumber || i + 1,
        totalInstallments: Math.max(inst.totalInstallments, count),
      })),
    };
  });
}

export function formatArchitectureReport(
  snapshot: WorkspaceArchitectureSnapshot
): string {
  const lines: string[] = [
    `RELATÓRIO DE ARQUITETURA (SOMENTE LEITURA)`,
    `Planilha: ${snapshot.spreadsheetTitle}`,
    `Aba carregada no painel: ${snapshot.activeTabTitle}`,
    `Clientes lidos: ${snapshot.parsedClientsCount} | Parcelas lidas: ${snapshot.parsedInstallmentsCount}`,
    ``,
    `ABAS DA PLANILHA (${snapshot.tabs.length}):`,
  ];

  for (const tab of snapshot.tabs) {
    lines.push(
      `- Aba "${tab.title}": cabeçalho na linha ${tab.headerRowNumber}, ${tab.dataRowsCount} linhas preenchidas`
    );
    lines.push(
      `  Colunas: ${tab.headers.length > 0 ? tab.headers.join(' | ') : '(nenhuma coluna identificada)'}`
    );
  }

  lines.push(``);
  lines.push(
    `GOOGLE DRIVE (${snapshot.drive.rootFolderName ?? 'Pasta não localizada'}):`
  );
  lines.push(
    `- Pastas de clientes encontradas: ${snapshot.drive.totalClientFoldersCount}`
  );
  if (snapshot.drive.stageFolders.length > 0) {
    for (const sf of snapshot.drive.stageFolders) {
      lines.push(`  • ${sf.folderName} -> ${sf.stage} (${sf.clientCount} pastas)`);
    }
  }
  if (snapshot.drive.directClientFoldersCount > 0) {
    lines.push(
      `  • Pastas de clientes diretamente na raiz: ${snapshot.drive.directClientFoldersCount}`
    );
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Official Multi-Tab Relational Reader ("Barreto — Honorários (Ads Família)")
// Shared between Direct Google Sheets API (browser) and Native GCP Cloud Run
// ---------------------------------------------------------------------------

const PT_MONTH_LOOKUP: Record<string, string> = {
  jan: '01',
  janeiro: '01',
  fev: '02',
  fevereiro: '02',
  mar: '03',
  marco: '03',
  abr: '04',
  abril: '04',
  mai: '05',
  maio: '05',
  jun: '06',
  junho: '06',
  jul: '07',
  julho: '07',
  ago: '08',
  agosto: '08',
  set: '09',
  setembro: '09',
  out: '10',
  outubro: '10',
  nov: '11',
  novembro: '11',
  dez: '12',
  dezembro: '12',
};

export function parsePortugueseMonthKey(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const strictDate = parseFlexibleDateStrict(raw);
  if (strictDate.ok && strictDate.iso) {
    return strictDate.iso.slice(0, 7);
  }
  const text = normalizeText(String(raw));
  if (!text) return '';
  const ym = text.match(/^(\d{4})[-/](\d{2})$/);
  if (ym) return `${ym[1]}-${ym[2]}`;

  const ptMatch = text.match(/^([a-z]+)\.?\s*[/\- ]\s*(\d{2,4})$/);
  if (ptMatch) {
    const mm = PT_MONTH_LOOKUP[ptMatch[1]];
    if (mm) {
      const year = ptMatch[2].length === 2 ? `20${ptMatch[2]}` : ptMatch[2];
      return `${year}-${mm}`;
    }
  }
  return '';
}

function findTabRowsByName(
  tabRowsByTitle: Record<string, unknown[][]>,
  exactCandidates: string[]
): unknown[][] | null {
  const normTargets = exactCandidates.map(normalizeText);
  for (const [title, rows] of Object.entries(tabRowsByTitle)) {
    if (normTargets.includes(normalizeText(title))) {
      return rows;
    }
  }
  return null;
}

function isRelationalSummaryLabel(val: unknown): boolean {
  const norm = normalizeText(String(val ?? ''));
  return (
    !norm ||
    norm === 'total' ||
    norm === 'totais' ||
    norm === 'subtotal' ||
    norm === 'cliente' ||
    norm.startsWith('total ') ||
    norm.startsWith('saldo total')
  );
}

function parseSheetBooleanCell(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  const norm = normalizeText(String(raw ?? ''));
  if (!norm) return undefined;
  if (norm === 'true' || norm === 'sim' || norm === 'verdadeiro') return true;
  if (norm === 'false' || norm === 'nao' || norm === 'falso') return false;
  return undefined;
}

function findHeaderColumn(
  normHeaders: string[],
  candidates: string[],
  fallbackIdx: number
): number {
  const exactIdx = normHeaders.findIndex((h) => candidates.includes(h));
  if (exactIdx >= 0) return exactIdx;
  const partialIdx = normHeaders.findIndex(
    (h) => h.length > 0 && candidates.some((c) => h.includes(c))
  );
  return partialIdx >= 0 ? partialIdx : fallbackIdx;
}

export function hasOfficialBarretoRelationalTabs(
  tabRowsByTitle: Record<string, unknown[][]>
): boolean {
  const hasClientes = Boolean(findTabRowsByName(tabRowsByTitle, ['Clientes']));
  const hasCobrancas = Boolean(
    findTabRowsByName(tabRowsByTitle, ['Cobranças', 'Cobrancas'])
  );
  return hasClientes && hasCobrancas;
}

/**
 * Converts raw Google Sheets API v4 tab arrays from "Barreto — Honorários (Ads Família)"
 * into the canonical `AppsScriptPayload` consumed by `mapAppsScriptPayload`, guaranteeing
 * 100% mathematical parity across Native GCP APIs, Browser Workspace OAuth, and Apps Script v2.1.
 */
export function buildAppsScriptPayloadFromSheetTabs(
  tabRowsByTitle: Record<string, unknown[][]>,
  options?: {
    driveEtapas?: AppsScriptDriveEtapaRow[];
    calendarEvents?: AppsScriptCalendarEventRow[];
    agendaLeitura?: AgendaLeitura;
    driveLeitura?: DriveLeitura;
    todayISO?: string;
  }
): AppsScriptPayload {
  const todayISO = options?.todayISO ?? new Date().toISOString().slice(0, 10);

  // 1. Aba "Clientes" (cabeçalho linha 14, dados a partir da linha 15)
  const clientes: AppsScriptClientRow[] = [];
  const clientesRows = findTabRowsByName(tabRowsByTitle, ['Clientes']);
  if (clientesRows && clientesRows.length >= 2) {
    const hIdx = detectHeaderRowIndex(clientesRows);
    const normH = (clientesRows[hIdx] ?? []).map((c) => normalizeText(String(c ?? '')));
    const colNome = findHeaderColumn(normH, ['cliente', 'nome'], 0);
    const colCpf = findHeaderColumn(normH, ['cpf'], 1);
    const colTotal = findHeaderColumn(normH, ['honorario total', 'valor total'], 2);
    const colPago = findHeaderColumn(normH, ['recebido', 'total pago'], 3);
    const colFalta = findHeaderColumn(normH, ['falta receber', 'saldo restante'], 4);
    const colPrimVenc = findHeaderColumn(normH, ['1º vencimento', '1o vencimento', 'primeiro vencimento'], 5);
    const colSituacao = findHeaderColumn(normH, ['situacao', 'status'], 6);
    const colId = findHeaderColumn(normH, ['id cliente'], 7);
    const colTipo = findHeaderColumn(normH, ['tipo', 'modalidade'], 8);
    const colParcReg = findHeaderColumn(normH, ['parcelas regulares'], 9);
    const colEntrada = findHeaderColumn(normH, ['entrada'], 10);
    const colExito = findHeaderColumn(normH, ['exito %', 'exito'], 13);

    for (let i = hIdx + 1; i < clientesRows.length; i++) {
      const row = clientesRows[i] ?? [];
      const nome = String(row[colNome] ?? '').trim();
      const id = String(row[colId] ?? '').trim();
      if (isRelationalSummaryLabel(nome) && !id) continue;
      if (!nome) continue;

      const rawExito = parseBRLAmount(row[colExito]);
      const exitoPct = rawExito > 0 && rawExito <= 1 ? Math.round(rawExito * 1000) / 10 : rawExito;

      clientes.push({
        id: id || `CLI-${i + 1}`,
        nome,
        cpf: String(row[colCpf] ?? '').trim(),
        totalContratado: parseBRLAmount(row[colTotal]),
        totalPago: parseBRLAmount(row[colPago]),
        saldoRestante: parseBRLAmount(row[colFalta]),
        primeiroVencimento: parseFlexibleDateISO(row[colPrimVenc]) ?? '',
        situacao: String(row[colSituacao] ?? '').trim(),
        modalidade: String(row[colTipo] ?? '').trim(),
        parcelasRegulares: parseBRLAmount(row[colParcReg]),
        entrada: parseBRLAmount(row[colEntrada]),
        exitoPercentual: exitoPct,
      });
    }
  }

  // 2. Aba "Cobranças" (cabeçalho linha 9, dados a partir da linha 10)
  const parcelas: AppsScriptInstallmentRow[] = [];
  const cobrancasRows = findTabRowsByName(tabRowsByTitle, ['Cobranças', 'Cobrancas']);
  if (cobrancasRows && cobrancasRows.length >= 2) {
    const hIdx = detectHeaderRowIndex(cobrancasRows);
    const normH = (cobrancasRows[hIdx] ?? []).map((c) => normalizeText(String(c ?? '')));
    const colCliente = findHeaderColumn(normH, ['cliente'], 0);
    const colParcela = findHeaderColumn(normH, ['parcela'], 1);
    const colVenc = findHeaderColumn(normH, ['vencimento'], 2);
    const colPrev = findHeaderColumn(normH, ['previsto'], 3);
    const colRec = findHeaderColumn(normH, ['recebido'], 4);
    const colFalta = findHeaderColumn(normH, ['falta receber'], 5);
    const colSit = findHeaderColumn(normH, ['situacao'], 6);
    const colUltPag = findHeaderColumn(normH, ['ultimo pagamento'], 7);
    const colAlerta = findHeaderColumn(normH, ['alerta'], 8);
    const colIdParc = findHeaderColumn(normH, ['id parcela'], 10);
    const colIdCli = findHeaderColumn(normH, ['id cliente'], 11);
    const colDataConf = findHeaderColumn(normH, ['data confirmada'], 14);
    const colCliAtivo = findHeaderColumn(normH, ['cliente ativo'], 19);
    const colPrevAtivo = findHeaderColumn(normH, ['previsto ativo'], 20);
    const colRecAtivo = findHeaderColumn(normH, ['recebido ativo'], 21);
    const colSaldoAtivo = findHeaderColumn(normH, ['saldo ativo'], 22);

    for (let i = hIdx + 1; i < cobrancasRows.length; i++) {
      const row = cobrancasRows[i] ?? [];
      const cliente = String(row[colCliente] ?? '').trim();
      const idParcela = String(row[colIdParc] ?? '').trim();
      if (isRelationalSummaryLabel(cliente) && !idParcela) continue;
      if (!cliente && !idParcela) continue;

      if (parseSheetBooleanCell(row[colCliAtivo]) === false) continue;

      const rawPrev =
        row[colPrevAtivo] !== undefined && String(row[colPrevAtivo]).trim() !== ''
          ? row[colPrevAtivo]
          : row[colPrev];
      const rawRec =
        row[colRecAtivo] !== undefined && String(row[colRecAtivo]).trim() !== ''
          ? row[colRecAtivo]
          : row[colRec];
      const rawFalta =
        row[colSaldoAtivo] !== undefined && String(row[colSaldoAtivo]).trim() !== ''
          ? row[colSaldoAtivo]
          : row[colFalta];

      parcelas.push({
        idParcela: idParcela || `PARC-${i + 1}`,
        idCliente: String(row[colIdCli] ?? '').trim(),
        cliente,
        parcela: String(row[colParcela] ?? '').trim(),
        vencimento: parseFlexibleDateISO(row[colVenc]) ?? '',
        previsto: parseBRLAmount(rawPrev),
        recebido: parseBRLAmount(rawRec),
        faltaReceber: parseBRLAmount(rawFalta),
        situacao: String(row[colSit] ?? '').trim(),
        ultimoPagamento: parseFlexibleDateISO(row[colUltPag]) ?? '',
        alerta: String(row[colAlerta] ?? '').trim(),
        dataConfirmada: parseSheetBooleanCell(row[colDataConf]) === true,
      });
    }
  }

  // 3. Aba "Pagamentos" (cabeçalho linha 15, dados a partir da linha 16)
  const pagamentos: AppsScriptPaymentRow[] = [];
  const pagRows = findTabRowsByName(tabRowsByTitle, ['Pagamentos']);
  if (pagRows && pagRows.length >= 2) {
    const hIdx = detectHeaderRowIndex(pagRows);
    const normH = (pagRows[hIdx] ?? []).map((c) => normalizeText(String(c ?? '')));
    const colCliente = findHeaderColumn(normH, ['cliente'], 0);
    const colTipo = findHeaderColumn(normH, ['parcela', 'tipo'], 1);
    const colValor = findHeaderColumn(normH, ['valor recebido', 'valor'], 2);
    const colDataPag = findHeaderColumn(normH, ['data pagamento'], 3);
    const colReg = findHeaderColumn(normH, ['registro'], 4);
    const colObs = findHeaderColumn(normH, ['observacao'], 5);
    const colIdPag = findHeaderColumn(normH, ['id pagamento'], 6);
    const colIdParc = findHeaderColumn(normH, ['id parcela'], 7);
    const colIdCli = findHeaderColumn(normH, ['id cliente'], 8);
    const colMesRec = findHeaderColumn(normH, ['mes recebido'], 9);
    const colValAtivo = findHeaderColumn(normH, ['valor ativo'], 10);

    for (let i = hIdx + 1; i < pagRows.length; i++) {
      const row = pagRows[i] ?? [];
      const cliente = String(row[colCliente] ?? '').trim();
      const idPagamento = String(row[colIdPag] ?? '').trim();
      const statusRegistro = String(row[colReg] ?? '').trim();
      const valorAtivo = parseBRLAmount(row[colValAtivo]);
      if (!cliente && !idPagamento) continue;
      if (isRelationalSummaryLabel(cliente) && !idPagamento) continue;
      if (normalizeText(statusRegistro) === 'pendente' || valorAtivo <= 0) continue;

      const dataPagamento = parseFlexibleDateISO(row[colDataPag]) ?? '';
      const mesRecebido =
        parsePortugueseMonthKey(row[colMesRec]) ||
        (dataPagamento ? dataPagamento.slice(0, 7) : '');

      pagamentos.push({
        idPagamento: idPagamento || `PAG-${i + 1}`,
        dataPagamento,
        idCliente: String(row[colIdCli] ?? '').trim(),
        cliente,
        tipo: String(row[colTipo] ?? '').trim(),
        valor: parseBRLAmount(row[colValor]),
        valorAtivo,
        statusRegistro: statusRegistro || 'PAGO',
        observacao: String(row[colObs] ?? '').trim(),
        idParcela: String(row[colIdParc] ?? '').trim(),
        mesRecebido,
      });
    }
  }

  // 4. Aba "Contratos" (cabeçalho linha 6)
  const contratos: AppsScriptContractRow[] = [];
  const contratosRows = findTabRowsByName(tabRowsByTitle, ['Contratos']);
  if (contratosRows && contratosRows.length >= 2) {
    const hIdx = detectHeaderRowIndex(contratosRows);
    const normH = (contratosRows[hIdx] ?? []).map((c) => normalizeText(String(c ?? '')));
    const colId = findHeaderColumn(normH, ['id contrato', 'id cliente'], 0);
    const colCliente = findHeaderColumn(normH, ['cliente'], 1);
    const colStatus = findHeaderColumn(normH, ['situacao', 'status'], 2);
    const colMod = findHeaderColumn(normH, ['modalidade'], 3);
    const colValor = findHeaderColumn(normH, ['valor fixo total', 'valor total'], 4);

    for (let i = hIdx + 1; i < contratosRows.length; i++) {
      const row = contratosRows[i] ?? [];
      const idCliente = String(row[colId] ?? '').trim();
      const cliente = String(row[colCliente] ?? '').trim();
      if (!cliente && !idCliente) continue;
      if (isRelationalSummaryLabel(cliente) && !idCliente) continue;
      contratos.push({
        idCliente,
        cliente,
        status: String(row[colStatus] ?? '').trim(),
        modalidade: String(row[colMod] ?? '').trim(),
        valorTotal: parseBRLAmount(row[colValor]),
      });
    }
  }

  // 5. Aba "ZapSign" (cabeçalho linha 6)
  const zapsignConferencia: AppsScriptZapSignRefRow[] = [];
  const zapRows = findTabRowsByName(tabRowsByTitle, ['ZapSign']);
  if (zapRows && zapRows.length >= 2) {
    const hIdx = detectHeaderRowIndex(zapRows);
    const normH = (zapRows[hIdx] ?? []).map((c) => normalizeText(String(c ?? '')));
    const colIdCli = findHeaderColumn(normH, ['id contrato', 'id cliente'], 1);
    const colDoc = findHeaderColumn(normH, ['documento na exportacao', 'documento'], 2);
    const colStatus = findHeaderColumn(normH, ['status da exportacao', 'status'], 3);
    const colData = findHeaderColumn(normH, ['criado em', 'data'], 4);

    for (let i = hIdx + 1; i < zapRows.length; i++) {
      const row = zapRows[i] ?? [];
      const idCliente = String(row[colIdCli] ?? '').trim();
      const documento = String(row[colDoc] ?? '').trim();
      if (!documento && !idCliente) continue;
      zapsignConferencia.push({
        idCliente,
        documento,
        status: String(row[colStatus] ?? '').trim(),
        dataAssinatura: parseFlexibleDateISO(row[colData]) ?? '',
      });
    }
  }

  // 6. Aba "Dashboard" (C4 mês ref, B7/F7/J7 e B10/F10/J10)
  let dashboard: AppsScriptDashboardSnapshot | undefined;
  const dashRows = findTabRowsByName(tabRowsByTitle, ['Dashboard']);
  if (dashRows && dashRows.length >= 10) {
    const mesReferencia =
      parsePortugueseMonthKey(dashRows[3]?.[2]) || todayISO.slice(0, 7);
    const saldoTotalAReceber = parseBRLAmount(dashRows[6]?.[1]);
    const totalJaRecebido = parseBRLAmount(dashRows[6]?.[5]);
    const parcelasAtrasadasValor = parseBRLAmount(dashRows[6]?.[9]);
    const previstoNoMes = parseBRLAmount(dashRows[9]?.[1]);
    const recebidoNoMes = parseBRLAmount(dashRows[9]?.[5]);
    const faltaParcelasMes = parseBRLAmount(dashRows[9]?.[9]);

    let datadasCents = 0;
    let semDataBrutoCents = 0;
    let atrasadasCount = 0;
    for (const p of parcelas) {
      const faltaCents = toCents(Number(p.faltaReceber ?? 0));
      if (faltaCents <= 0) continue;
      if (p.dataConfirmada === true) {
        datadasCents += faltaCents;
        if (p.vencimento && p.vencimento < todayISO) {
          atrasadasCount += 1;
        }
      } else {
        semDataBrutoCents += faltaCents;
      }
    }

    let creditoCents = 0;
    for (const pay of pagamentos) {
      if (!String(pay.idParcela ?? '').trim()) {
        creditoCents += toCents(Number(pay.valorAtivo ?? pay.valor ?? 0));
      }
    }

    dashboard = {
      mesReferencia,
      saldoTotalAReceber,
      saldoParcelasDatadas: fromCents(datadasCents),
      saldoSemData: fromCents(Math.max(0, semDataBrutoCents - creditoCents)),
      creditoAVincular: fromCents(creditoCents),
      totalJaRecebido,
      recebidoNoMes,
      previstoNoMes,
      parcelasAtrasadasValor,
      parcelasAtrasadasCount: atrasadasCount,
      faltaParcelasMes,
      fromOfficialSheetTab: true,
    };
  }

  return {
    dashboard: dashboard as AppsScriptPayload['dashboard'],
    clientes,
    parcelas,
    pagamentos,
    contratos,
    zapsignConferencia,
    driveEtapas: options?.driveEtapas ?? [],
    eventosAgenda: options?.calendarEvents ?? [],
    agendaLeitura: options?.agendaLeitura,
    driveLeitura: options?.driveLeitura,
  };
}
