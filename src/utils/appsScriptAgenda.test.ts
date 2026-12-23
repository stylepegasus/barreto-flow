import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const CODIGO = readFileSync(
  new URL('../../docs/apps-script/Code.gs', import.meta.url),
  'utf8'
);
const SEGREDO = 'segredo-ficticio-de-teste';

/** Executa o Code.gs real com serviços do Google simulados. */
function carregar(calendario: unknown, idNoScript: string | null = null) {
  const abertas: string[] = [];
  const partes = (d: Date, timeZone: string) =>
    Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      }).formatToParts(d).map((p) => [p.type, p.value])
    );
  const ctx: Record<string, any> = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) =>
          k === 'APPS_SCRIPT_SHARED_SECRET'
            ? SEGREDO
            : k === 'GOOGLE_CALENDAR_ID'
              ? idNoScript
              : null,
      }),
    },
    CalendarApp: {
      getDefaultCalendar: () => (abertas.push('padrão'), calendario),
      getCalendarById: (id: string) => (abertas.push(id), calendario),
    },
    abertas,
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo' },
    Utilities: {
      formatDate: (d: Date, tz: string, f: string) => {
        const p = partes(d, tz);
        const dia = `${p.year}-${p.month}-${p.day}`;
        return f === 'yyyy-MM-dd' ? dia : `${dia}T${p.hour}:${p.minute}:${p.second}-03:00`;
      },
    },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (texto: string) => ({ setMimeType: () => JSON.parse(texto) }),
    },
  };
  vm.runInNewContext(CODIGO, ctx);
  return ctx;
}

const evento = (over: Record<string, unknown> = {}) => ({
  getId: () => 'ev-1',
  getTitle: () => 'Cobrança Mariana Prado',
  getDescription: () => 'Parcela 1/2',
  isAllDayEvent: () => false,
  getStartTime: () => new Date('2027-01-11T01:00:00Z'),
  getEndTime: () => new Date('2027-01-11T02:00:00Z'),
  getAllDayStartDate: () => new Date('2027-01-10T03:00:00Z'),
  getAllDayEndDate: () => new Date('2027-01-11T03:00:00Z'),
  ...over,
});

const pedir = (ctx: Record<string, any>, extra: Record<string, string> = {}) =>
  JSON.parse(
    JSON.stringify(
      ctx.doGet({ parameter: { secret: SEGREDO, acao: 'lerAgenda', calendarId: 'cobrancas@example.com', ...extra } })
    )
  );

test('Code.gs devolve eventos no fuso de São Paulo e o período lido', () => {
  let pedido: Date[] = [];
  const r = pedir(
    carregar({
      getEvents: (de: Date, ate: Date) => {
        pedido = [de, ate];
        return [evento(), evento({ getId: () => 'ev-2', isAllDayEvent: () => true })];
      },
    }),
    { de: '2026-12-01', ate: '2027-03-01' }
  );
  assert.deepEqual(r.agendaLeitura, { status: 'lida', origem: 'agenda_configurada', de: '2026-12-01', ate: '2027-03-01' });
  assert.equal(new Date(pedido[0]).toISOString(), '2026-12-01T03:00:00.000Z');
  assert.equal(r.eventosAgenda[0].inicio, '2027-01-10T22:00:00-03:00');
  assert.equal(r.eventosAgenda[1].inicio, '2027-01-10');
  assert.equal(r.eventosAgenda[1].diaInteiro, true);
});

test('Code.gs informa falha, leitura parcial e nega pedido sem segredo', () => {
  assert.equal(pedir(carregar(null)).agendaLeitura.status, 'falhou');
  const quebra = () => {
    throw new Error('sem permissão');
  };
  assert.equal(pedir(carregar({ getEvents: quebra })).agendaLeitura.status, 'falhou');
  const parcial = pedir(
    carregar({ getEvents: () => [evento(), evento({ getTitle: quebra })] })
  );
  assert.equal(parcial.agendaLeitura.status, 'parcial');
  assert.equal(parcial.eventosAgenda.length, 1);

  const negado = carregar({ getEvents: () => [evento()] }).doGet({
    parameter: { acao: 'lerAgenda' },
  });
  assert.equal(negado.eventosAgenda, undefined);
  assert.match(negado.error, /não autorizado/);
});

test('Code.gs estende o período até a última parcela em aberto', () => {
  const ctx = carregar(null);
  const dia = (n: number) =>
    new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const p = ctx.calcularPeriodoAgenda_([
    { vencimento: dia(400), faltaReceber: 100 },
    { vencimento: dia(900), faltaReceber: 0 },
  ]);
  assert.ok(p.ate > dia(400) && p.ate < dia(900));
});

test('Code.gs usa a agenda informada; a padrão da conta é só diagnóstico', () => {
  const cal = { getEvents: () => [evento()] };

  const doServidor = carregar(cal, 'do-script@example.com');
  assert.equal(pedir(doServidor).agendaLeitura.status, 'lida');
  assert.deepEqual(doServidor.abertas, ['cobrancas@example.com']);

  const doScript = carregar(cal, 'do-script@example.com');
  assert.equal(pedir(doScript, { calendarId: '' }).agendaLeitura.status, 'lida');
  assert.deepEqual(doScript.abertas, ['do-script@example.com']);

  const padrao = carregar(cal);
  const r = pedir(padrao, { calendarId: '' });
  assert.deepEqual(padrao.abertas, ['padrão']);
  assert.equal(r.agendaLeitura.status, 'nao_confirmada');
  assert.equal(r.agendaLeitura.origem, 'agenda_padrao');
  assert.equal(r.eventosAgenda.length, 1);

  // Agenda informada e inacessível: falha, sem recorrer à padrão.
  const semAcesso = carregar(null);
  assert.equal(pedir(semAcesso).agendaLeitura.status, 'falhou');
  assert.deepEqual(semAcesso.abertas, ['cobrancas@example.com']);
});
