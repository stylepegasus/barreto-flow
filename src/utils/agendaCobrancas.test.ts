import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agruparAuditoriaAgenda,
  avisoLeituraAgenda,
  calcularPeriodoAgenda,
  classificarDivergenciaNome,
  conciliarAgenda,
  listarAlertasAgenda,
  normalizarEventoAgenda,
  resolverLeituraAgenda,
  separarCobrancasDoEvento,
  type AuditoriaAgenda,
} from './agendaCobrancas.ts';
import { mapAppsScriptPayload } from './appsScriptMapper.ts';
import { buildPortfolioContextSummary } from './assistantContext.ts';
import type {
  AgendaLeitura,
  AppsScriptCalendarEventRow,
  ClientCase,
  Installment,
} from '../types/honorarios.ts';

const HOJE = '2026-12-23';
const LIDA: AgendaLeitura = { status: 'lida', origem: 'agenda_configurada', de: '2026-10-01', ate: '2027-06-30' };

// Todos os nomes, valores e números abaixo são fictícios.
function cliente(
  id: string,
  nome: string,
  parcelas: Array<Partial<Installment> & { dueDate: string }>,
  extra: Partial<ClientCase> = {}
): ClientCase {
  return {
    id,
    fullName: nome,
    phone: '',
    caseType: 'Direito de Família',
    driveStage: '01- Etapa Luis',
    driveFolderUrl: `https://drive.google.com/drive/folders/${id}`,
    modality: 'Parcelado',
    contractedTotal: 0,
    installments: parcelas.map((p, i) => ({
      id: `${id}-${i + 1}`,
      clientId: id,
      clientName: nome,
      installmentNumber: i + 1,
      totalInstallments: parcelas.length,
      amount: 500,
      ...p,
    })),
    ...extra,
  } as ClientCase;
}

function ev(
  id: string,
  titulo: string,
  dia: string,
  descricao = ''
): AppsScriptCalendarEventRow {
  return {
    id,
    titulo,
    inicio: `${dia}T13:30:00-03:00`,
    fim: `${dia}T14:30:00-03:00`,
    descricao,
  };
}

function auditar(
  clientes: ClientCase[],
  eventos: AppsScriptCalendarEventRow[],
  extra: Partial<Parameters<typeof conciliarAgenda>[0]> = {}
): AuditoriaAgenda {
  const a = conciliarAgenda({
    clientes,
    eventos,
    leitura: LIDA,
    hojeISO: HOJE,
    ...extra,
  });
  // Invariantes: nenhum evento some e nenhuma parcela fica sem situação.
  const t = a.totais;
  assert.equal(t.eventosLidos, eventos.length);
  assert.equal(
    a.eventos.length,
    eventos.length - t.eventosAgrupados + t.cobrancasAgrupadas
  );
  assert.equal(
    t.conciliados +
      t.conciliadosComDivergencia +
      t.semCorrespondencia +
      t.indefinidos +
      t.outrosCompromissos,
    a.eventos.length
  );
  assert.equal(
    t.parcelasComEvento +
      t.parcelasSemEvento +
      t.parcelasForaDoPeriodo +
      t.parcelasNaoVerificadas,
    t.parcelasPendentes
  );
  return a;
}

const codigos = (a: AuditoriaAgenda, id: string) =>
  a.eventos.find((e) => e.id === id)!.alertas.map((x) => x.codigo);
const situacao = (a: AuditoriaAgenda, id: string) =>
  a.eventos.find((e) => e.id === id)!.situacao;

test('normaliza título, data local, hora, valor e parcela do evento', () => {
  const e = normalizarEventoAgenda(
    ev(
      'e1',
      'Cobrança Honorários — Mariana da Silva Prado',
      '2027-01-10',
      'Parcela 2/3 · R$ 1.250,50 · Divórcio'
    )
  );
  assert.equal(e.nomeNoEvento, 'Mariana da Silva Prado');
  assert.equal(e.dataISO, '2027-01-10');
  assert.equal(e.hora, '13:30');
  assert.equal(e.valor, 1250.5);
  assert.equal(e.parcelaNumero, 2);
  assert.equal(e.parcelaTotal, 3);
  assert.equal(e.classe, 'cobranca');
  assert.equal(e.diaInteiro, false);
});

test('converte UTC para São Paulo e reconhece dia inteiro nas duas formas', () => {
  const noite = normalizarEventoAgenda({
    titulo: 'Cobrança Ana Prado',
    inicio: '2027-01-11T01:00:00.000Z',
    fim: '2027-01-11T02:00:00.000Z',
  });
  assert.equal(noite.dataISO, '2027-01-10');
  assert.equal(noite.hora, '22:00');

  const antigo = normalizarEventoAgenda({
    titulo: 'Cobrança Ana Prado',
    inicio: '2027-01-10T03:00:00.000Z',
    fim: '2027-01-11T03:00:00.000Z',
  });
  assert.equal(antigo.dataISO, '2027-01-10');
  assert.equal(antigo.diaInteiro, true);
  assert.equal(antigo.hora, undefined);

  const api = normalizarEventoAgenda({
    titulo: 'Cobrança Ana Prado',
    inicio: '2027-01-10',
    fim: '2027-01-11',
  });
  assert.equal(api.dataISO, '2027-01-10');
  assert.equal(api.diaInteiro, true);
});

test('extrai o nome nos formatos usados na agenda', () => {
  const nome = (titulo: string) => normalizarEventoAgenda({ titulo }).nomeNoEvento;
  assert.equal(nome('Cobrança Mariana Prado'), 'Mariana Prado');
  assert.equal(nome('[PAGO] Cobrança Honorários — Mariana Prado'), 'Mariana Prado');
  assert.equal(nome('Mariana Prado - 2ª parcela - R$ 500,00'), 'Mariana Prado');
  assert.equal(nome('Parcela 2/3 | Mariana Prado (Divórcio)'), 'Mariana Prado');
  assert.equal(nome('Honorários de Mariana Prado 10/01'), 'Mariana Prado');
  assert.equal(nome('Cobrança de honorários'), undefined);
});

test('data no título não é confundida com número de parcela', () => {
  const e = normalizarEventoAgenda(ev('x', 'Cobrança Ana Prado 10/12', '2026-12-10'));
  assert.equal(e.parcelaNumero, undefined);
  const p = normalizarEventoAgenda(ev('x', 'Cobrança Ana Prado 10/12', '2026-11-05'));
  assert.equal(p.parcelaNumero, 10);
});

test('casamento exato concilia, ignora acento e conectivo, e dá vínculo seguro', () => {
  const a = auditar(
    [cliente('C1', 'Mariana da Silva Prado', [{ dueDate: '2027-01-10' }])],
    [ev('e1', 'COBRANCA HONORARIOS - MARIANA SILVA PRADO', '2027-01-10', 'Parcela 1/1 R$ 500,00')]
  );
  assert.equal(situacao(a, 'e1'), 'conciliado');
  assert.equal(a.totais.parcelasSemEvento, 0);
  assert.deepEqual(a.vinculosSeguros, { 'C1|C1-1': 'e1' });
});

test('parcela pendente sem evento é apontada; um evento não cobre duas parcelas', () => {
  const a = auditar(
    [
      cliente('C1', 'Mariana Prado', [
        { dueDate: '2027-01-10' },
        { dueDate: '2027-01-10' },
        { dueDate: '2027-02-10' },
      ]),
    ],
    [ev('e1', 'Cobrança Mariana Prado', '2027-01-10')]
  );
  assert.equal(a.totais.parcelasComEvento, 1);
  assert.equal(a.totais.parcelasSemEvento, 2);
});

test('nome divergente é ligado, alertado e não gera vínculo de gravação', () => {
  const a = auditar(
    [cliente('C1', 'Mariana Souza Prado', [{ dueDate: '2027-01-10' }])],
    [ev('e1', 'Cobrança Mariana Prado', '2027-01-10')]
  );
  assert.equal(situacao(a, 'e1'), 'conciliado_com_divergencia');
  assert.deepEqual(codigos(a, 'e1'), ['NOME_DIVERGENTE']);
  assert.deepEqual(a.vinculosSeguros, {});

  const letra = auditar(
    [cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }])],
    [ev('e1', 'Cobrança Marianna Prado', '2027-01-10')]
  );
  assert.deepEqual(codigos(letra, 'e1'), ['NOME_DIVERGENTE']);

  // Sobrenome a mais no evento pode ser outra pessoa: nunca é "exato".
  const amais = auditar(
    [cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }])],
    [ev('e1', 'Cobrança Mariana Prado Teixeira', '2027-01-10')]
  );
  assert.deepEqual(codigos(amais, 'e1'), ['NOME_DIVERGENTE']);
});

test('evento fora da planilha: só no Drive ou em lugar nenhum', () => {
  const clientes = [cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }])];
  const eventos = [
    ev('drive', 'Cobrança Beatriz Nogueira', '2027-01-10'),
    ev('nada', 'Cobrança Helena Quintela', '2027-01-10'),
    ev('semnome', 'Cobrança de honorários', '2027-01-10'),
  ];
  const a = auditar(clientes, eventos, {
    driveEtapas: [
      { etapa: '02- Etapa Carlos', nomePasta: 'BA-048 - Beatriz Nogueira - Divórcio' },
    ],
  });
  assert.equal(situacao(a, 'drive'), 'so_no_drive');
  assert.equal(situacao(a, 'nada'), 'nao_consta');
  assert.equal(situacao(a, 'semnome'), 'sem_nome');
  assert.match(a.eventos.find((e) => e.id === 'nada')!.alertas[0].mensagem, /nem no Drive/);
  assert.equal(a.totais.semCorrespondencia, 3);

  const semDrive = auditar(clientes, eventos, { driveLido: false });
  assert.match(
    semDrive.eventos.find((e) => e.id === 'nada')!.alertas[0].mensagem,
    /o Drive não foi lido/
  );
});

test('data, valor e número de parcela divergentes viram alerta próprio', () => {
  const a = auditar(
    [
      cliente('C1', 'Mariana Prado', [
        { dueDate: '2027-01-10' },
        { dueDate: '2027-02-10' },
        { dueDate: '2027-03-10' },
      ]),
    ],
    [
      ev('data', 'Cobrança Mariana Prado', '2027-01-15', 'Parcela 1/3'),
      ev('valor', 'Cobrança Mariana Prado', '2027-02-10', 'Parcela 2/3 · R$ 900,00'),
      ev('num', 'Cobrança Mariana Prado', '2027-03-10', 'Parcela 9/9'),
    ]
  );
  assert.deepEqual(codigos(a, 'data'), ['DATA_DIVERGENTE']);
  assert.deepEqual(codigos(a, 'valor'), ['VALOR_DIVERGENTE']);
  assert.deepEqual(codigos(a, 'num'), ['PARCELA_DIVERGENTE']);
  assert.equal(a.totais.parcelasSemEvento, 0);
  assert.equal(a.vinculosSeguros['C1|C1-1'], undefined);
});

test('pagamento divergente entre agenda e planilha é alertado nos dois sentidos', () => {
  const a = auditar(
    [
      cliente('C1', 'Mariana Prado', [
        { dueDate: '2027-01-10' },
        { dueDate: '2027-02-10', paidDate: '2026-12-01' },
        { dueDate: '2026-11-10', paidDate: '2026-11-10' },
      ]),
    ],
    [
      ev('pago', '[PAGO] Cobrança Mariana Prado', '2027-01-10'),
      ev('aberto', 'Cobrança Mariana Prado', '2027-02-10'),
      ev('antigo', 'Cobrança Mariana Prado', '2026-11-10'),
    ]
  );
  assert.deepEqual(codigos(a, 'pago'), ['PAGO_SO_NA_AGENDA']);
  assert.deepEqual(codigos(a, 'aberto'), ['PARCELA_JA_PAGA']);
  assert.equal(situacao(a, 'antigo'), 'conciliado');
});

test('homônimas e nome incompleto: desempata pela data ou declara ambíguo', () => {
  const clientes = [
    cliente('C1', 'Ana Paula Prado', [{ dueDate: '2027-01-10' }]),
    cliente('C2', 'Ana Lima Prado', [{ dueDate: '2027-01-10' }]),
    cliente('C3', 'Ana Rosa Prado', [{ dueDate: '2027-02-20' }]),
  ];
  const a = auditar(clientes, [
    ev('duas', 'Cobrança Ana Prado', '2027-01-10'),
    ev('uma', 'Cobrança Ana Prado', '2027-02-20'),
  ]);
  assert.equal(situacao(a, 'duas'), 'ambiguo');
  assert.equal(a.eventos.find((e) => e.id === 'uma')!.clienteId, 'C3');
  assert.equal(a.totais.parcelasSemEvento, 2);

  const contido = auditar(
    [
      cliente('C1', 'Ana Prado', [{ dueDate: '2027-01-10' }]),
      cliente('C2', 'Ana Prado Lima', [{ dueDate: '2027-01-10' }]),
    ],
    [ev('e', 'Cobrança Ana Prado Lima', '2027-01-10')]
  );
  assert.equal(contido.eventos[0].clienteId, 'C2');
  assert.equal(situacao(contido, 'e'), 'conciliado');
});

test('duplicado, cliente cancelada e data ilegível continuam visíveis', () => {
  const a = auditar(
    [
      cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }]),
      cliente('C2', 'Helena Quintela', [{ dueDate: '2027-01-10' }], { isCanceled: true }),
    ],
    [
      ev('a', 'Cobrança Mariana Prado', '2027-01-10'),
      ev('b', 'Cobrança Mariana Prado', '2027-01-10'),
      ev('c', 'Cobrança Helena Quintela', '2027-01-10'),
      { id: 'd', titulo: 'Cobrança Mariana Prado', inicio: 'sem data' },
    ]
  );
  assert.equal(situacao(a, 'b'), 'sem_parcela');
  assert.match(a.eventos.find((e) => e.id === 'b')!.alertas[0].mensagem, /duplicado/);
  assert.deepEqual(codigos(a, 'c'), ['CLIENTE_CANCELADA']);
  assert.equal(situacao(a, 'd'), 'sem_data');
});

test('audiência não cobre parcela; compromissos alheios são contados, não descartados', () => {
  const a = auditar(
    [cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }])],
    [
      ev('aud', 'Audiência - Mariana Prado', '2027-01-10'),
      ev('den', 'Dentista', '2027-01-10'),
      ev('pix', 'PIX fornecedor', '2027-01-10'),
    ]
  );
  assert.equal(a.totais.parcelasSemEvento, 1);
  assert.equal(situacao(a, 'aud'), 'outro_compromisso');
  assert.equal(situacao(a, 'den'), 'outro_compromisso');
  assert.equal(situacao(a, 'pix'), 'indefinido');
});

test('evento só com o nome da cliente, no vencimento, vale como cobrança', () => {
  const a = auditar(
    [cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }])],
    [ev('n', 'Mariana Prado', '2027-01-10')]
  );
  assert.equal(situacao(a, 'n'), 'conciliado');
  assert.equal(a.totais.parcelasSemEvento, 0);
});

test('CPF no evento identifica a cliente mesmo com outro nome, e alerta', () => {
  const a = auditar(
    [cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }], { cpf: '000.000.001-91' })],
    [ev('e', 'Cobrança Helena Quintela', '2027-01-10', 'CPF 00000000191')]
  );
  assert.equal(a.eventos[0].clienteId, 'C1');
  assert.deepEqual(codigos(a, 'e'), ['NOME_DIVERGENTE']);
  assert.ok(!a.eventos[0].alertas[0].mensagem.includes('00000000191'));
});

test('agenda não lida nunca vira "sem evento"; fora do período é separado', () => {
  const clientes = [
    cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }, { dueDate: '2028-01-10' }]),
  ];
  const falhou = auditar(clientes, [], {
    leitura: { status: 'falhou', motivo: 'Motivo: HTTP 403.' },
  });
  assert.equal(falhou.totais.parcelasSemEvento, 0);
  assert.equal(falhou.totais.parcelasNaoVerificadas, 2);
  assert.match(avisoLeituraAgenda(falhou)!, /falhou.*HTTP 403.*2 parcela/);

  const vazia = auditar(clientes, []);
  assert.equal(vazia.totais.parcelasSemEvento, 1);
  assert.equal(vazia.totais.parcelasForaDoPeriodo, 1);
  assert.equal(avisoLeituraAgenda(vazia), undefined);
});

test('versão antiga do Apps Script: vazio não confirma leitura; período inferido', () => {
  assert.equal(resolverLeituraAgenda({ eventosAgenda: [] }).status, 'nao_confirmada');
  assert.deepEqual(
    resolverLeituraAgenda({
      eventosAgenda: [ev('e', 'x', '2027-01-10')],
      versaoContrato: '2.1-ssot-hardened',
      geradoEm: '2026-12-23T15:00:00.000Z',
    }),
    {
      status: 'nao_confirmada',
      motivo:
        'Os eventos vieram de uma versão do Apps Script que não informa qual agenda leu.',
      de: '2026-10-24',
      ate: '2027-06-21',
    }
  );
  assert.equal(
    resolverLeituraAgenda({
      agendaLeitura: { status: 'lida', origem: 'agenda_padrao' },
    }).status,
    'nao_confirmada'
  );
  // Code.gs 2.2: dizia "lida" sem informar qual agenda leu.
  assert.equal(
    resolverLeituraAgenda({ agendaLeitura: { status: 'lida' } }).status,
    'nao_confirmada'
  );
});

test('período de leitura cobre as parcelas em aberto, com limite', () => {
  assert.deepEqual(calcularPeriodoAgenda([], HOJE), { de: '2026-10-24', ate: '2027-06-21' });
  assert.deepEqual(
    calcularPeriodoAgenda(['2026-03-20', '2028-01-10', '', undefined], HOJE),
    { de: '2026-03-10', ate: '2028-01-20' }
  );
  assert.equal(calcularPeriodoAgenda(['2090-01-01'], HOJE).ate, '2029-12-22');
});

test('resultado não depende da ordem de entrada dos eventos', () => {
  const clientes = [
    cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }, { dueDate: '2027-02-10' }]),
  ];
  const eventos = [
    ev('a', 'Cobrança Mariana Prado', '2027-01-10'),
    ev('b', 'Cobrança Mariana Prado', '2027-01-10', 'Parcela 1/2'),
    ev('c', 'Cobrança Mariana Prado', '2027-02-12', 'Parcela 2/2'),
  ];
  assert.deepEqual(auditar(clientes, eventos), auditar(clientes, [...eventos].reverse()));
});

test('mapeador e Dona recebem a conciliação, sem CPF e com aviso de agenda não lida', () => {
  const base = {
    clientes: [{ id: 'C1', nome: 'Mariana Prado', cpf: '000.000.001-91', totalContratado: 1000 }],
    parcelas: [
      { idParcela: 'P1', idCliente: 'C1', cliente: 'Mariana Prado', parcela: '1/2', vencimento: '2027-01-10', previsto: 500, faltaReceber: 500 },
      { idParcela: 'P2', idCliente: 'C1', cliente: 'Mariana Prado', parcela: '2/2', vencimento: '2027-02-10', previsto: 500, faltaReceber: 500 },
    ],
    driveEtapas: [
      { etapa: '01- Etapa Luis', nomePasta: 'Mariana Prado', urlPasta: 'https://drive.google.com/drive/folders/mariana-1' },
    ],
  };
  const lido = mapAppsScriptPayload(
    {
      ...base,
      eventosAgenda: [
        ev('ok', 'Cobrança Mariana Prado', '2027-01-10', 'CPF 000.000.001-91'),
        ev('orfao', 'Cobrança Helena Quintela', '2027-01-12'),
      ],
      agendaLeitura: LIDA,
    },
    HOJE
  );
  assert.equal(lido.clients[0].installments[0].calendarEventId, 'ok');
  assert.equal(lido.clients[0].installments[1].calendarEventId, undefined);
  assert.equal(lido.healthReport.missingCalendarEventsCount, 1);

  const contexto = buildPortfolioContextSummary(lido.clients, lido.calendarEvents, HOJE, {
    healthReport: lido.healthReport,
  });
  assert.match(contexto, /1º PLANILHA → 2º CONTROLE → 3º DRIVE → 4º CALENDAR/);
  assert.match(contexto, /EVENTOS SEM CASAMENTO \(1\):\n- \[NAO_CONSTA\].*Helena Quintela/);
  assert.match(contexto, /PARCELAS PENDENTES SEM EVENTO \(1\):\n- Mariana Prado \| Parcela 2\/2 \| Venc: 10\/02\/2027/);
  assert.match(contexto, /Início: 10\/01\/2027 13:30/);
  assert.ok(!contexto.includes('000.000.001-91'));

  const falhou = mapAppsScriptPayload(
    {
      ...base,
      driveEtapas: [],
      driveLeitura: { status: 'falhou', motivo: 'A leitura do Google Drive falhou.' },
      eventosAgenda: [],
      agendaLeitura: { status: 'falhou', motivo: 'Motivo: HTTP 403.' },
    },
    HOJE
  );
  assert.equal(falhou.healthReport.missingCalendarEventsCount, 0);
  assert.equal(falhou.healthReport.missingDriveCount, 0);
  assert.equal(falhou.clients[0].healthCheck?.calendarOk, false);
  const semAgenda = buildPortfolioContextSummary(falhou.clients, [], HOJE, {
    healthReport: falhou.healthReport,
  });
  assert.match(semAgenda, /AGENDA NÃO CONFERIDA/);
  assert.match(semAgenda, /DRIVE NÃO LIDO/);
});

test('alertas graves e futuros vêm antes dos passados e informativos', () => {
  const a = auditar(
    [cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }])],
    [
      ev('passado', 'Cobrança Helena Quintela', '2026-11-01'),
      ev('info', 'PIX fornecedor', '2027-01-02'),
      ev('futuro', 'Cobrança Helena Quintela', '2027-01-05'),
    ]
  );
  assert.deepEqual(
    listarAlertasAgenda(a, HOJE).map((x) => x.evento.id),
    ['futuro', 'passado', 'info']
  );
});

test('classifica a divergência de nome: acento, sufixo, grafia, incompleto, diferente', () => {
  const c = classificarDivergenciaNome;
  assert.equal(c('João da Silva', 'JOÃO DA SILVA'), undefined);
  assert.equal(c('João da Silva', 'Joao da Silva'), 'acento');
  assert.equal(c('João da Silva', 'João Silva'), 'acento');
  assert.equal(c('João Silva Júnior', 'João Silva Jr.'), 'acento');
  assert.equal(c('João Silva', 'João Silva Filho'), 'sufixo');
  assert.equal(c('João Silva Filho', 'João Silva Neto'), 'sufixo');
  assert.equal(c('Mariana Prado', 'Mariana Prado Teixeira'), 'sufixo');
  assert.equal(c('Mariana Prado', 'Marianna Prado'), 'grafia');
  assert.equal(c('Mariana Souza Prado', 'Mariana Prado'), 'incompleto');
  assert.equal(c('Mariana Prado', 'Helena Quintela'), 'diferente');
});

test('nomes divergentes entre Planilha, Drive e Calendar saem num grupo próprio', () => {
  const pasta = (id: string, nomePasta: string) => ({
    etapa: '01- Etapa Luis',
    nomePasta,
    urlPasta: `https://drive.google.com/drive/folders/${id}`,
  });
  const a = auditar(
    [
      cliente('C1', 'Inês Prado', [{ dueDate: '2027-01-10' }, { dueDate: '2027-02-10' }]),
      cliente('C2', 'João Quintela', [{ dueDate: '2027-01-11' }]),
      cliente('C3', 'Olga Teixeira', [{ dueDate: '2027-01-12' }]),
    ],
    [
      ev('a1', 'Cobrança Ines Prado', '2027-01-10'),
      ev('a2', 'Cobrança Ines Prado', '2027-02-10'),
      ev('b', 'Cobrança João Quintela Filho', '2027-01-11'),
      ev('c', 'Cobrança Olga Teixeira', '2027-01-12'),
      ev('d', 'Cobrança Beatriz Nogueira', '2027-01-13'),
    ],
    {
      driveEtapas: [
        pasta('C1', 'BA-001 - Ines Prado - Divórcio'),
        pasta('C2', 'João Quintela Neto'),
        pasta('C3', 'Olga Teixeira (Guarda)'),
        pasta('X', 'Beatriz Nogueira Lima'),
      ],
    }
  );
  assert.deepEqual(
    a.nomesDivergentes
      .map((n) => `${n.fonteBase}:${n.nomeBase}|${n.fonte}:${n.nome}|${n.tipo}|${n.severidade}|${n.eventos}`)
      .sort(),
    [
      'drive:Beatriz Nogueira Lima|calendar:Beatriz Nogueira|sufixo|warning|1',
      'planilha:Inês Prado|calendar:Ines Prado|acento|info|2',
      'planilha:Inês Prado|drive:Ines Prado|acento|info|0',
      'planilha:João Quintela|calendar:João Quintela Filho|sufixo|warning|1',
      'planilha:João Quintela|drive:João Quintela Neto|sufixo|warning|0',
    ]
  );
  // Só acento: mesma pessoa. Sufixo: pode ser outra, sem vínculo de gravação.
  assert.equal(situacao(a, 'a1'), 'conciliado');
  assert.equal(a.vinculosSeguros['C1|C1-1'], 'a1');
  assert.equal(situacao(a, 'b'), 'conciliado_com_divergencia');
  assert.equal(a.vinculosSeguros['C2|C2-1'], undefined);
});

test('a auditoria não mistura os grupos', () => {
  const a = auditar(
    [
      cliente('C1', 'Mariana Souza Prado', [{ dueDate: '2027-01-10' }]),
      cliente('C2', 'Olga Teixeira', [{ dueDate: '2027-01-12' }]),
      cliente('C3', 'Rita Nogueira', [{ dueDate: '2027-01-15' }]),
    ],
    [
      ev('nome', 'Cobrança Mariana Prado', '2027-01-10'),
      ev('valor', 'Cobrança Olga Teixeira', '2027-01-12', 'R$ 900,00'),
      ev('solto', 'Cobrança Helena Quintela', '2027-01-13'),
    ]
  );
  const g = agruparAuditoriaAgenda(a, HOJE);
  assert.equal(g.naoConferida, undefined);
  assert.deepEqual(g.parcelasSemEvento.map((p) => p.clienteNome), ['Rita Nogueira']);
  assert.deepEqual(g.eventosSemCasamento.map((x) => x.evento.id), ['solto']);
  assert.deepEqual(g.nomesDivergentes.map((n) => n.nome), ['Mariana Prado']);
  assert.deepEqual(g.dadosDivergentes.map((x) => x.evento.id), ['valor']);
});

test('agenda padrão é diagnóstico: mostra eventos, não confere parcela nem marca cliente', () => {
  const r = mapAppsScriptPayload(
    {
      clientes: [{ id: 'C1', nome: 'Mariana Souza Prado' }],
      parcelas: [
        { idParcela: 'P1', idCliente: 'C1', cliente: 'Mariana Souza Prado', parcela: '1/1', vencimento: '2027-01-10', previsto: 500, faltaReceber: 500 },
      ],
      driveEtapas: [
        { etapa: '01- Etapa Luis', nomePasta: 'Mariana Souza Prado', urlPasta: 'https://drive.google.com/drive/folders/mariana-1' },
      ],
      eventosAgenda: [ev('e', 'Cobrança Mariana Prado', '2027-01-10')],
      agendaLeitura: { ...LIDA, status: 'nao_confirmada', origem: 'agenda_padrao', motivo: 'Só diagnóstico.' },
    },
    HOJE
  );
  const a = r.healthReport.calendarAudit!;
  assert.equal(a.diagnostico, true);
  assert.equal(a.eventos.length, 1);
  assert.equal(a.totais.parcelasComEvento, 0);
  assert.equal(a.totais.parcelasNaoVerificadas, 1);
  assert.deepEqual(a.vinculosSeguros, {});
  assert.equal(r.clients[0].syncWarnings?.length, 0);
  assert.equal(r.clients[0].healthCheck?.calendarOk, false);
  assert.match(
    buildPortfolioContextSummary(r.clients, r.calendarEvents, HOJE, { healthReport: r.healthReport }),
    /AGENDA NÃO CONFERIDA[\s\S]*SOMENTE DIAGNÓSTICO/
  );
});

/** Mesmo formato usado na agenda do escritório, com dados fictícios. */
const grupo = (id: string, dia: string, vencimento: string, linhas: string[]) =>
  ev(
    id,
    'Cobrança | Clientes | Honorários',
    dia,
    [
      `Cobrança de honorários — Vencimento ${vencimento}`,
      `Total previsto no dia: R$ 9.999,00 (${linhas.length} clientes)`,
      '',
      ...linhas,
      '',
      'Planilha: https://docs.google.com/spreadsheets/d/ficticio/edit',
    ].join('\n')
  );

test('evento com a lista do dia: cada linha vira uma cobrança', () => {
  const ler = (e: AppsScriptCalendarEventRow) =>
    separarCobrancasDoEvento(normalizarEventoAgenda(e));
  const itens = ler(
    grupo('g', '2027-01-11', '10/01/2027', [
      '• MARIANA DA GUARDA PRADO (Paternidade) — R$ 200,00 (Parcela 1/10 | Boleto/PIX)',
      '• Olga Teixeira — R$ 1.150,50 (Parcela 2/10 — PAGA)',
      '• Rita Nogueira — R$ 150,00 (Parcela 3/10) — PAGA',
      '  ↳ Atualização (09/01/2027): Pago R$ 77,00 via PIX (ID E12345678901).',
      '• Inês Quintela — R$ 90,00 (Parcela 4/10) - não paga',
      '  ↳ Atualização (09/01/2027): Pagou R$ 90,00 referente à Parcela 3/10.',
      '• Helena Prado — R$ 500,00 (Entrada) — PAGA',
    ])
  );
  assert.deepEqual(
    itens.map((i) => [i.nomeNoEvento, i.valor, i.parcelaNumero, i.marcadoPago, i.dataISO]),
    [
      ['MARIANA DA GUARDA PRADO', 200, 1, false, '2027-01-10'],
      ['Olga Teixeira', 1150.5, 2, true, '2027-01-10'],
      ['Rita Nogueira', 150, 3, true, '2027-01-10'],
      ['Inês Quintela', 90, 4, false, '2027-01-10'],
      ['Helena Prado', 500, undefined, true, '2027-01-10'],
    ]
  );
  assert.equal(new Set(itens.map((i) => i.chave)).size, 5);
  // Evento de uma cliente só e lista sem cobrança não são separados.
  assert.equal(ler(ev('u', 'Cobrança | Olga Teixeira', '2027-01-10', '• R$ 10,00 (Parcela 1/2)')).length, 1);
  assert.equal(ler(ev('v', 'Cobrança', '2027-01-10', '• ligar cedo\n• levar recibo')).length, 1);
  // Descrição em HTML.
  assert.equal(
    ler(ev('h', 'Cobrança | Clientes', '2027-01-10', '<ul><li>Olga Teixeira — R$ 10,00 (Parcela 1/2)</li><li>Rita Nogueira — R$ 20,00 (Parcela 1/2)</li></ul>')).length,
    2
  );
});

test('lista do dia é conciliada linha a linha e nunca vira vínculo de gravação', () => {
  const a = auditar(
    [
      cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10' }]),
      cliente('C2', 'Olga Teixeira', [{ dueDate: '2027-01-10' }]),
      cliente('C3', 'Rita Nogueira', [{ dueDate: '2027-01-10' }]),
      cliente('C4', 'Inês Quintela', [{ dueDate: '2027-01-10' }]),
    ],
    [
      // Vencimento no domingo, evento na segunda.
      grupo('g', '2027-01-11', '10/01/2027', [
        '• Mariana Prado — R$ 500,00 (Parcela 1/1)',
        '• Olga Teixeira — R$ 900,00 (Parcela 1/1)',
        '• Rita Nogueira — R$ 500,00 (Parcela 1/1) — PAGA',
        '• Helena Quintela — R$ 500,00 (Parcela 1/1)',
        '• 500,00 a conferir',
      ]),
    ]
  );
  assert.deepEqual(
    a.eventos.map((e) => [e.situacao, e.alertas.map((x) => x.codigo).join()]),
    [
      ['conciliado', ''],
      ['conciliado_com_divergencia', 'VALOR_DIVERGENTE'],
      ['conciliado_com_divergencia', 'PAGO_SO_NA_AGENDA'],
      ['nao_consta', 'NAO_CONSTA'],
      ['nao_consta', 'NAO_CONSTA'],
    ]
  );
  assert.deepEqual(
    a.parcelasPendentes.map((p) => [p.clienteId, p.situacao]),
    [['C1', 'com_evento'], ['C2', 'com_evento'], ['C3', 'com_evento'], ['C4', 'sem_evento']]
  );
  assert.deepEqual(a.vinculosSeguros, {});
  assert.equal(a.totais.eventosAgrupados, 1);
  assert.equal(a.totais.cobrancasAgrupadas, 5);
});

test('paga na planilha e aberta na lista do dia: não cobrar; repetida em outro evento: duplicada', () => {
  const a = auditar(
    [cliente('C1', 'Mariana Prado', [{ dueDate: '2027-01-10', paidDate: '2026-12-20' }]),
     cliente('C2', 'Olga Teixeira', [{ dueDate: '2027-01-10' }])],
    [
      grupo('g', '2027-01-10', '10/01/2027', [
        '• Mariana Prado — R$ 500,00 (Parcela 1/1)',
        '• Olga Teixeira — R$ 500,00 (Parcela 1/1)',
      ]),
      ev('solto', 'Cobrança Olga Teixeira', '2027-01-10'),
    ]
  );
  const codigos = a.eventos.flatMap((e) => e.alertas.map((x) => x.codigo)).sort();
  assert.deepEqual(codigos, ['PARCELA_JA_PAGA', 'SEM_PARCELA']);
  assert.deepEqual(a.parcelasPendentes.map((p) => p.clienteId), ['C2']);
});
