import test from 'node:test';
import assert from 'node:assert/strict';
import { complementarAgendaPeloAppsScript } from './agendaAppsScript.ts';
import { agruparAuditoriaAgenda } from './agendaCobrancas.ts';
import { mapAppsScriptPayload } from './appsScriptMapper.ts';
import type { AppsScriptPayload } from '../types/honorarios.ts';

// Nomes, valores e números fictícios.
const HOJE = '2026-12-23';
const PERIODO = { de: '2026-10-24', ate: '2027-06-21' };
const ID = 'cobrancas@example.com';

const parcela = (id: string, vencimento: string, paga = false) => ({
  idParcela: id,
  idCliente: 'C1',
  cliente: 'Mariana Prado',
  parcela: `${id.slice(1)}/3`,
  vencimento,
  previsto: 500,
  recebido: paga ? 500 : 0,
  faltaReceber: paga ? 0 : 500,
  situacao: paga ? 'PAGA' : 'EM DIA',
});

/** Planilha e Drive lidos pela conta de serviço; agenda sem compartilhamento. */
const nativo = (): AppsScriptPayload => ({
  clientes: [{ id: 'C1', nome: 'Mariana Prado' }],
  parcelas: [
    parcela('P1', '2026-12-10', true),
    parcela('P2', '2027-01-10'),
    parcela('P3', '2027-02-10'),
  ],
  driveEtapas: [
    { etapa: '01- Etapa Luis', nomePasta: 'Mariana Prado', urlPasta: 'https://drive.google.com/drive/folders/mariana-1' },
    { etapa: '01- Etapa Luis', nomePasta: 'Beatriz Nogueira', urlPasta: 'https://drive.google.com/drive/folders/beatriz-1' },
    { etapa: '05- Execução', nomePasta: 'Olga Teixeira', urlPasta: 'https://drive.google.com/drive/folders/olga-1' },
  ],
  driveLeitura: { status: 'lido' },
  eventosAgenda: [],
  agendaLeitura: {
    status: 'falhou',
    origem: 'agenda_configurada',
    ...PERIODO,
    motivo: 'Esta conta não alcançou a agenda de cobranças (HTTP 404).',
  },
});

const ev = (id: string, titulo: string, inicio: string) => ({ id, titulo, inicio, fim: inicio, descricao: '' });
const EVENTOS = [
  ev('e2', 'Cobrança Mariana Prado', '2027-01-10'),
  ev('eb', 'Cobrança Beatriz Nogueira', '2027-01-14'),
  ev('eo', 'Cobrança Olga Teixeira', '2027-01-15'),
];
const V23 = {
  versaoContrato: '2.3-agenda-configurada',
  eventosAgenda: EVENTOS,
  agendaLeitura: { status: 'lida', origem: 'agenda_configurada', ...PERIODO },
};
const V22 = {
  versaoContrato: '2.2-agenda-auditada',
  eventosAgenda: EVENTOS,
  agendaLeitura: { status: 'lida', ...PERIODO },
};

async function rodar(resposta: () => Response | Promise<Response>) {
  const pedidos: Array<Record<string, string>> = [];
  const antes = nativo();
  const r = await complementarAgendaPeloAppsScript({
    payload: antes,
    periodo: PERIODO,
    calendarId: ID,
    buscar: async (p) => (pedidos.push(p), resposta()),
  });
  // Planilha e Drive nativos nunca mudam por causa da agenda.
  for (const k of ['clientes', 'parcelas', 'driveEtapas', 'driveLeitura'] as const) {
    assert.equal(r.payload[k], antes[k], k);
  }
  const mapa = mapAppsScriptPayload(r.payload, HOJE);
  assert.equal(mapa.clients.length, 1);
  assert.equal(mapa.clients[0].fullName, 'Mariana Prado');
  return { ...r, pedidos, mapa, auditoria: mapa.healthReport.calendarAudit! };
}

test('conta de serviço sem acesso: Code.gs 2.3 confere a agenda; paga não é cobrada', async () => {
  const r = await rodar(() => Response.json(V23));
  assert.deepEqual(r.pedidos, [{ acao: 'lerAgenda', ...PERIODO, calendarId: ID }]);
  assert.equal(r.falhaDeComunicacao, undefined);
  assert.equal(r.auditoria.leitura.status, 'lida');
  assert.match(r.auditoria.leitura.motivo ?? '', /^Lida pelo Apps Script\. .*HTTP 404/);
  assert.deepEqual(
    r.auditoria.parcelasPendentes.map((p) => [p.parcelaId, p.situacao]),
    [['P2', 'com_evento'], ['P3', 'sem_evento']]
  );
});

test('Code.gs 2.2: mostra os eventos, mas não confere parcela', async () => {
  const r = await rodar(() => Response.json(V22));
  assert.equal(r.auditoria.leitura.status, 'nao_confirmada');
  assert.equal(r.auditoria.eventos.length, 3);
  assert.equal(r.auditoria.totais.parcelasNaoVerificadas, 2);
  assert.match(r.auditoria.leitura.motivo ?? '', /HTTP 404.*Apps Script 2\.2 não informa qual agenda leu/);

  // "parcial" sem origem também não vale como conferência.
  const parcial = await rodar(() =>
    Response.json({ ...V22, agendaLeitura: { status: 'parcial', ...PERIODO } })
  );
  assert.equal(parcial.auditoria.diagnostico, true);
  assert.equal(parcial.auditoria.totais.parcelasComEvento, 0);

  const vazia = await rodar(() => Response.json({ ...V22, eventosAgenda: [] }));
  assert.equal(vazia.auditoria.leitura.status, 'nao_confirmada');
  assert.equal(vazia.falhaDeComunicacao, undefined);
});

test('as duas leituras falham: sincroniza, informa os motivos e não inventa evento', async () => {
  const casos: Array<[() => Response | Promise<Response>, boolean]> = [
    [() => new Response('', { status: 500 }), true],
    [() => new Response('<html>login</html>'), true],
    [() => Response.json(null), true],
    [() => Response.json({ error: 'não autorizado' }), true],
    [() => Promise.reject(new Error('tempo esgotado')), true],
    [() => Response.json({ eventosAgenda: [], agendaLeitura: { status: 'falhou', motivo: 'Sem acesso.' } }), false],
  ];
  for (const [resposta, comunicacao] of casos) {
    const r = await rodar(resposta);
    assert.equal(r.falhaDeComunicacao !== undefined, comunicacao);
    assert.equal(r.auditoria.leitura.status, 'falhou');
    assert.match(r.auditoria.leitura.motivo ?? '', /HTTP 404.*Apps Script também não/);
    assert.equal(r.auditoria.eventos.length, 0);
    assert.equal(r.auditoria.totais.parcelasSemEvento, 0);
    assert.equal(r.auditoria.totais.parcelasNaoVerificadas, 2);
    assert.equal(r.mapa.clients[0].syncWarnings?.length, 0);
  }
});

test('item ilegível não derruba nem some: a leitura vira parcial', async () => {
  const r = await rodar(() => Response.json({ ...V23, eventosAgenda: [null, ...EVENTOS] }));
  assert.equal(r.auditoria.leitura.status, 'parcial');
  assert.match(r.auditoria.leitura.motivo ?? '', /1 evento\(s\) vieram ilegíveis/);
  assert.equal(r.auditoria.eventos.length, 3);
});

test('01- Etapa Luis fora da planilha é informativo; nas demais etapas é alerta', async () => {
  const r = await rodar(() => Response.json(V23));
  const g = agruparAuditoriaAgenda(r.auditoria, HOJE);
  assert.deepEqual(
    g.eventosSemCasamento.map((a) => [a.evento.id, a.codigo, a.severidade]),
    [['eo', 'SO_NO_DRIVE', 'warning'], ['eb', 'SO_NO_DRIVE', 'info']]
  );
  // Só pelo Drive ou pela agenda ninguém vira cliente: a planilha manda.
  assert.equal(r.mapa.clients.length, 1);
  // Cliente da planilha em 01- Etapa Luis não recebe alerta pela etapa.
  assert.ok(r.mapa.clients[0].syncWarnings?.every((w) => w.code === 'MISSING_CALENDAR_EVENT'));
});
