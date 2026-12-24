/** Conferência e abatimento do Bambu. Nomes e valores fictícios. */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgendaLeitura, AppsScriptCalendarEventRow } from '../types/honorarios.ts';
import { mapAppsScriptPayload } from './appsScriptMapper.ts';
import { montarConferencia, type Conferencia } from './conferencia.ts';
import type { ControleBruto } from './controleCobrancas.ts';
import { calculateDashboardKPIs } from './honorariosLogic.ts';

const HOJE = '2026-12-23';
const CAB = ['Cliente', 'Situação', 'Valor', 'Observação'];
const LIDA: AgendaLeitura = { status: 'lida', origem: 'agenda_configurada', de: '2026-10-01', ate: '2027-12-31' };

function ler(
  clientes: Record<string, string[]>,
  abas: ControleBruto['abas'] = {},
  op: { agenda?: AgendaLeitura; eventos?: AppsScriptCalendarEventRow[]; controle?: ControleBruto['leitura'] } = {}
) {
  return mapAppsScriptPayload(
    {
      clientes: Object.keys(clientes).map((nome, i) => ({ id: `C${i + 1}`, nome })),
      parcelas: Object.entries(clientes).flatMap(([nome, ps], i) =>
        ps.map((vencimento, j) => ({
          idParcela: `C${i + 1}-P${j + 1}`,
          idCliente: `C${i + 1}`,
          cliente: nome,
          parcela: `${j + 1}/${ps.length}`,
          vencimento,
          previsto: 200,
          recebido: 0,
          faltaReceber: 200,
        }))
      ),
      eventosAgenda: op.eventos ?? [],
      agendaLeitura: op.agenda ?? LIDA,
      controleCobrancas: { leitura: op.controle ?? { status: 'lida' }, abas },
    },
    HOJE
  );
}
const ev = (id: string, titulo: string, dia: string): AppsScriptCalendarEventRow => ({
  id, titulo, inicio: `${dia}T13:30:00-03:00`, fim: `${dia}T14:30:00-03:00`,
});
const estados = (c: Conferencia) => Object.fromEntries(c.estados.map((e) => [e.id, e.ok]));
const grupo = (c: Conferencia, id: string) => [...c.fazer, ...c.tratado].find((g) => g.id === id);

test('estado: conferido só com leitura inteira; o motivo da falha acompanha', () => {
  const carteira = { 'Helena Quintela': ['2027-01-10'] };
  const ok = montarConferencia(ler(carteira).healthReport, HOJE);
  assert.equal(estados(ok).agenda, true);
  assert.equal(estados(ok).controle, true);
  assert.equal(ok.estados.find((e) => e.id === 'agenda')!.nome, 'Agenda conferida');

  const falhou = montarConferencia(
    ler(carteira, {}, {
      agenda: { status: 'falhou', origem: 'agenda_configurada', motivo: 'Sem acesso (HTTP 404).' },
      controle: { status: 'falhou', motivo: 'Sem acesso (HTTP 403).' },
    }).healthReport,
    HOJE
  );
  assert.equal(estados(falhou).agenda, false);
  assert.match(falhou.estados.find((e) => e.id === 'agenda')!.motivo!, /HTTP 404/);
  assert.match(falhou.estados.find((e) => e.id === 'controle')!.motivo!, /HTTP 403.*Antes de cobrar/);
  // Sem agenda lida, não acusa parcela sem evento.
  assert.equal(grupo(falhou, 'agenda-lancar'), undefined);
});

test('Bambu abate a cobrança sem mexer no total oficial', () => {
  const carteira = {
    'Helena Quintela': ['2026-12-10', '2027-01-10'],
    'Mariana Prado': ['2026-12-10', '2027-01-10'],
    'Olívia Sampaio': ['2026-12-10'],
    'Rita Valença': ['2026-12-10'],
  };
  const abas = {
    'Realinhados e pagos': [
      CAB,
      ['Helena Quintela', 'Pago', '200', 'Pix 14/12/2026'],
      ['Mariana Prado', 'Desistiu', '', 'Fora da cobrança 21/12/2026'],
      ['Olívia Sampaio', 'Realinhada', '200', 'Cobrar só em 05/01/2027'],
    ],
  };
  const antes = calculateDashboardKPIs(ler(carteira).clients, HOJE);
  const r = ler(carteira, abas);
  const depois = calculateDashboardKPIs(r.clients, HOJE);
  assert.equal(depois.totalAReceber, antes.totalAReceber);
  assert.equal(depois.totalAReceber, 1200);
  assert.equal(depois.aguardandoBaixaValor, 200);
  assert.equal(depois.foraDaCobrancaValor, 400);
  assert.equal(depois.totalACobrar, 600);
  assert.equal(antes.totalACobrar, 1200);

  const c = montarConferencia(r.healthReport, HOJE);
  assert.match(grupo(c, 'baixa')!.itens[0].texto, /Helena Quintela/);
  assert.match(grupo(c, 'oficial')!.itens[0].texto, /Mariana Prado/);
  // Realinhada e fora da cobrança já estão tratadas: não entram na conta do que falta.
  assert.ok(c.tratado.some((g) => g.id === 'realinhadas') && c.tratado.some((g) => g.id === 'fora'));
  assert.equal(c.pendencias, c.fazer.reduce((n, g) => n + g.itens.filter((i) => !i.depois).length, 0));
  assert.ok(!c.fazer.some((g) => g.id === 'realinhadas' || g.id === 'fora'));
});

test('agenda: mostra todas as parcelas sem evento por data; só conta até 30 dias', () => {
  const c = montarConferencia(
    ler(
      { 'Helena Quintela': ['2027-01-10', '2027-03-10'], 'Mariana Prado': ['2027-01-10'], 'Olívia Sampaio': ['2027-01-20'] },
      {},
      { eventos: [ev('a', 'Cobrança Olívia Sampaio', '2027-01-20')] }
    ).healthReport,
    HOJE
  );
  const lancar = grupo(c, 'agenda-lancar')!;
  assert.deepEqual(lancar.itens.map((i) => i.texto), ['10/01/2027: 2 parcelas.', '10/03/2027: 1 parcela.']);
  assert.deepEqual(lancar.itens.map((i) => Boolean(i.depois)), [false, true]);
  assert.deepEqual(lancar.itens[0].detalhes, ['Helena Quintela, parcela 1/2', 'Mariana Prado, parcela 1/1']);
  assert.equal(lancar.total, '3 parcelas em 2 datas');
  assert.equal(c.estados.find((e) => e.id === 'agenda')!.achado, '3 parcelas sem evento');
  // As três clientes sem pasta no Drive e a data próxima; a de março não conta.
  assert.equal(c.pendencias, (grupo(c, 'drive')?.itens.length ?? 0) + 1);
});

test('evento da agenda sem dono nunca some', () => {
  const eventos = [ev('x', 'Cobrança Zilda Inexistente', '2027-01-15'), ev('y', 'Cobrança Zilda Inexistente', '2026-11-15')];
  const c = montarConferencia(ler({ 'Helena Quintela': ['2027-01-10'] }, {}, { eventos }).healthReport, HOJE);
  const textos = [...(grupo(c, 'agenda-corrigir')?.itens ?? []), ...(grupo(c, 'agenda-passada')?.itens ?? [])].map((i) => i.texto);
  assert.equal(textos.filter((t) => t.includes('Zilda Inexistente')).length, 2);
  assert.ok(grupo(c, 'agenda-corrigir')!.itens.some((i) => i.texto.includes('Zilda')), 'o que ainda vai acontecer pede ação');
});
