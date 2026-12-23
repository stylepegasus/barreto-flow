/** Leitura (somente GET) do Google Calendar v3, comum ao servidor e ao navegador. */
import type {
  AgendaLeitura,
  AppsScriptCalendarEventRow,
} from '../types/honorarios.ts';

const MAX_PAGINAS = 20;

export const MOTIVO_AGENDA_PADRAO =
  'GOOGLE_CALENDAR_ID não está definido: os eventos são da agenda principal da conta e servem só para diagnóstico.';

interface EventoCalendarApi {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

/**
 * Lê todas as páginas do período. Nunca lança: a falha volta em `leitura`, para
 * que "não consegui ler" jamais se confunda com "agenda vazia".
 */
export async function lerAgendaGoogle(opcoes: {
  buscar: (url: string, init: RequestInit) => Promise<Response>;
  accessToken: string;
  calendarId: string;
  origem: NonNullable<AgendaLeitura['origem']>;
  periodo: { de: string; ate: string };
}): Promise<{ eventos: AppsScriptCalendarEventRow[]; leitura: AgendaLeitura }> {
  const { de, ate } = opcoes.periodo;
  const { origem } = opcoes;
  const eventos: AppsScriptCalendarEventRow[] = [];
  let pageToken: string | undefined;
  let paginas = 0;

  try {
    do {
      const qs = new URLSearchParams({
        timeMin: `${de}T00:00:00-03:00`,
        timeMax: `${ate}T23:59:59-03:00`,
        timeZone: 'America/Sao_Paulo',
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '2500',
      });
      if (pageToken) qs.set('pageToken', pageToken);
      const res = await opcoes.buscar(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(opcoes.calendarId)}/events?${qs.toString()}`,
        {
          headers: {
            Authorization: `Bearer ${opcoes.accessToken}`,
            Accept: 'application/json',
          },
        }
      );
      if (!res.ok) throw new Error(`CALENDAR_API_HTTP_${res.status}`);
      const json = (await res.json()) as {
        items?: EventoCalendarApi[];
        nextPageToken?: string;
        accessRole?: string;
      };
      if (json.accessRole === 'freeBusyReader') {
        return {
          eventos: [],
          leitura: {
            status: 'falhou',
            origem,
            de,
            ate,
            motivo:
              'A agenda foi compartilhada só como livre/ocupado, sem os títulos. Compartilhe com "Ver todos os detalhes do evento".',
          },
        };
      }
      for (const ev of json.items ?? []) {
        // Evento excluído na agenda não é compromisso.
        if (ev.status === 'cancelled') continue;
        eventos.push({
          id: String(ev.id ?? ''),
          titulo: String(ev.summary ?? ''),
          inicio: String(ev.start?.dateTime ?? ev.start?.date ?? ''),
          fim: String(ev.end?.dateTime ?? ev.end?.date ?? ''),
          descricao: String(ev.description ?? ''),
          diaInteiro: Boolean(ev.start?.date && !ev.start.dateTime),
        });
      }
      pageToken = json.nextPageToken;
      paginas += 1;
    } while (pageToken && paginas < MAX_PAGINAS);
  } catch (err: unknown) {
    const codigo =
      err instanceof Error && /^CALENDAR_API_HTTP_\d+$/.test(err.message)
        ? err.message.slice(-3)
        : undefined;
    return {
      eventos,
      leitura: {
        status: eventos.length > 0 ? 'parcial' : 'falhou',
        origem,
        de,
        ate,
        motivo:
          codigo === '403' || codigo === '404'
            ? `Esta conta não alcançou a agenda de cobranças (HTTP ${codigo}). Confira o compartilhamento da agenda.`
            : `Motivo: ${codigo ? `HTTP ${codigo}` : 'sem resposta do Google'}.`,
      },
    };
  }

  if (pageToken) {
    return {
      eventos,
      leitura: {
        status: 'parcial',
        origem,
        de,
        ate,
        motivo: 'Há mais eventos que o limite de leitura.',
      },
    };
  }
  return {
    eventos,
    leitura:
      origem === 'agenda_padrao'
        ? { status: 'nao_confirmada', origem, de, ate, motivo: MOTIVO_AGENDA_PADRAO }
        : { status: 'lida', origem, de, ate },
  };
}
