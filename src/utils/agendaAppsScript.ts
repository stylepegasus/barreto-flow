/**
 * Reserva da agenda: quando a leitura nativa não alcança o Google Calendar, pede
 * só os eventos ao Apps Script (`acao=lerAgenda`, somente leitura). Planilha e
 * Drive já lidos nunca são tocados e nenhuma falha daqui sobe para a
 * sincronização: ela volta em `agendaLeitura`, com o motivo.
 */
import type {
  AgendaLeitura,
  AppsScriptCalendarEventRow,
  AppsScriptPayload,
} from '../types/honorarios.ts';
import { resolverLeituraAgenda } from './agendaCobrancas.ts';

export interface ComplementoAgenda {
  payload: AppsScriptPayload;
  /** Só para falha de comunicação: justifica esperar antes de tentar de novo. */
  falhaDeComunicacao?: string;
}

const juntar = (...partes: Array<string | undefined>) =>
  partes.filter(Boolean).join(' ') || undefined;

export async function complementarAgendaPeloAppsScript(opcoes: {
  payload: AppsScriptPayload;
  periodo: { de: string; ate: string };
  calendarId: string;
  /** Faz o GET com os parâmetros dados; endereço e segredo ficam no servidor. */
  buscar: (params: Record<string, string>) => Promise<Response>;
}): Promise<ComplementoAgenda> {
  const { payload, periodo, calendarId } = opcoes;
  const nativa = payload.agendaLeitura;
  // Sem ID no servidor, a falta da leitura nativa não é falha a relatar.
  const motivoNativo =
    nativa?.status === 'falhou' ? nativa.motivo : undefined;
  const semAgenda = (motivo: string): AppsScriptPayload => ({
    ...payload,
    agendaLeitura: {
      ...nativa,
      status: nativa?.status ?? 'falhou',
      motivo: juntar(nativa?.motivo, motivo),
    },
  });

  let json: AppsScriptPayload & { error?: unknown; erro?: unknown };
  try {
    const res = await opcoes.buscar({
      acao: 'lerAgenda',
      ...periodo,
      ...(calendarId ? { calendarId } : {}),
    });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    json = (await res.json()) as typeof json;
    if (!json || json.error || json.erro || !Array.isArray(json.eventosAgenda)) {
      throw new Error('AGENDA_REJEITADA');
    }
  } catch (err: unknown) {
    return {
      payload: semAgenda('O Apps Script também não respondeu com a agenda.'),
      falhaDeComunicacao: err instanceof Error ? err.message : String(err ?? ''),
    };
  }

  const recebidos = json.eventosAgenda as unknown[];
  const eventos = recebidos.filter(
    (e): e is AppsScriptCalendarEventRow =>
      Boolean(e) && typeof e === 'object' && !Array.isArray(e)
  );
  const ilegiveis = recebidos.length - eventos.length;

  let leitura: AgendaLeitura = resolverLeituraAgenda({
    ...json,
    eventosAgenda: eventos,
  });
  if (ilegiveis > 0) {
    leitura = {
      ...leitura,
      status: leitura.status === 'lida' ? 'parcial' : leitura.status,
      motivo: juntar(
        leitura.motivo,
        `${ilegiveis} evento(s) vieram ilegíveis do Apps Script.`
      ),
    };
  }

  if (leitura.status === 'falhou' && eventos.length === 0) {
    return {
      payload: semAgenda(
        juntar('O Apps Script também não leu a agenda.', leitura.motivo)!
      ),
    };
  }
  return {
    payload: {
      ...payload,
      eventosAgenda: eventos,
      agendaLeitura: {
        ...leitura,
        motivo: juntar(
          leitura.status === 'lida' ? 'Lida pelo Apps Script.' : undefined,
          motivoNativo,
          leitura.motivo
        ),
      },
    },
  };
}
