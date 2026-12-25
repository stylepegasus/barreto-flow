import test from 'node:test';
import assert from 'node:assert/strict';
import { lerAgendaGoogle } from './agendaCalendarApi.ts';
import {
  fetchDriveFileFromGoogleCloudAPI,
  fetchWorkspaceFromGoogleCloudAPIs,
  resolveGoogleCloudNativeConfig,
} from './googleCloudWorkspace.ts';

test('resolveGoogleCloudNativeConfig enables native reader when GOOGLE_SPREADSHEET_ID is set and not disabled', () => {
  const off = resolveGoogleCloudNativeConfig({});
  assert.equal(off.enabled, false);

  const on = resolveGoogleCloudNativeConfig({
    GOOGLE_SPREADSHEET_ID: 'sheet-123',
    GOOGLE_DRIVE_ROOT_FOLDER_ID: 'folder-abc',
  });
  assert.equal(on.enabled, true);
  assert.equal(on.spreadsheetId, 'sheet-123');
  assert.equal(on.driveRootFolderId, 'folder-abc');

  const disabled = resolveGoogleCloudNativeConfig({
    GOOGLE_SPREADSHEET_ID: 'sheet-123',
    GOOGLE_CLOUD_DIRECT_SYNC: 'false',
  });
  assert.equal(disabled.enabled, false);
});

test('fetchWorkspaceFromGoogleCloudAPIs combines Sheets v4, Drive v3, and Calendar v3 into canonical SSOT payload', async () => {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('sheets.googleapis.com') && url.includes('fields=sheets.properties.title')) {
      return new Response(
        JSON.stringify({
          sheets: [
            { properties: { title: 'Dashboard' } },
            { properties: { title: 'Clientes' } },
            { properties: { title: 'Cobranças' } },
            { properties: { title: 'Pagamentos' } },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('values:batchGet')) {
      return new Response(
        JSON.stringify({
          valueRanges: [
            {
              values: [
                [],
                ['', 'Dashboard'],
                [],
                ['', 'Mês', 'dezembro/2026'],
                [],
                [],
                ['', 'R$ 1.000,00', '', '', '', 'R$ 500,00', '', '', '', 'R$ 0,00'],
                [],
                [],
                ['', 'R$ 500,00', '', '', '', 'R$ 500,00', '', '', '', 'R$ 0,00'],
              ],
            },
            {
              values: [
                ['Cliente', 'CPF', 'Honorário total', 'Recebido', 'Falta receber', '1º vencimento', 'Situação', 'ID cliente', 'Tipo', 'Parcelas regulares', 'Entrada'],
                ['Maria Silva', '111.222.333-44', 'R$ 1.500,00', 'R$ 500,00', 'R$ 1.000,00', '10/12/2026', 'EM DIA', 'BA-001', 'Parcelado', '3', '0'],
              ],
            },
            {
              values: [
                ['Cliente', 'Parcela', 'Vencimento', 'Previsto', 'Recebido', 'Falta receber', 'Situação', 'Último pagamento', 'Alerta', 'Quitar', 'ID parcela', 'ID cliente', 'M', 'T', 'Data confirmada', 'S', 'O', 'VC', 'V', 'Cliente ativo', 'Previsto ativo', 'Recebido ativo', 'Saldo ativo'],
                ['Maria Silva', '1/3', '10/12/2026', 'R$ 500,00', 'R$ 500,00', 'R$ 0,00', 'PAGO', '10/12/2026', '', 'FALSE', 'BA-001-01', 'BA-001', 'FALSE', 'Parcela', 'TRUE', '1', '', '', '', 'TRUE', 'R$ 500,00', 'R$ 500,00', 'R$ 0,00'],
              ],
            },
            {
              values: [
                ['Cliente', 'Parcela', 'Valor recebido', 'Data pagamento', 'Registro', 'Obs', 'ID pagamento', 'ID parcela', 'ID cliente', 'Mês recebido', 'Valor ativo'],
                ['Maria Silva', '1/3', 'R$ 500,00', '10/12/2026', 'PAGO', '', 'PAG-1', 'BA-001-01', 'BA-001', '01/12/2026', 'R$ 500,00'],
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('drive/v3/files') && url.includes('root-folder-id')) {
      return new Response(
        JSON.stringify({
          files: [{ id: 'stage-1', name: '01- Etapa Luis', webViewLink: 'https://drive.google.com/drive/folders/stage-1' }],
        }),
        { status: 200 }
      );
    }
    if (url.includes('drive/v3/files') && url.includes('stage-1')) {
      return new Response(
        JSON.stringify({
          files: [{ id: 'cli-folder-1', name: 'Maria Silva', webViewLink: 'https://drive.google.com/drive/folders/cli-folder-1' }],
        }),
        { status: 200 }
      );
    }
    if (url.includes('drive/v3/files') && url.includes('cli-folder-1')) {
      return new Response(
        JSON.stringify({
          files: [{ id: 'file-pdf-1', name: 'Contrato.pdf', mimeType: 'application/pdf', webViewLink: 'https://drive.google.com/file/d/file-pdf-1/view' }],
        }),
        { status: 200 }
      );
    }
    if (url.includes('calendar/v3/calendars')) {
      return new Response(
        JSON.stringify({
          items: [{ id: 'ev-1', summary: 'Cobrança Maria Silva', start: { dateTime: '2026-12-10T13:30:00-03:00' }, end: { dateTime: '2026-12-10T14:30:00-03:00' } }],
        }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    const res = await fetchWorkspaceFromGoogleCloudAPIs({
      spreadsheetId: 'sheet-123',
      driveRootFolderId: 'root-folder-id',
      calendarId: 'office@example.com',
      todayISO: '2026-12-23',
      accessTokenOverride: 'gcp-test-token',
    });

    assert.equal(res.calendarIncluded, true);
    assert.equal(res.payload.clientes?.length, 1);
    assert.equal(res.payload.parcelas?.length, 1);
    assert.equal(res.payload.pagamentos?.length, 1);
    assert.equal(res.payload.driveEtapas?.length, 1);
    assert.equal(res.payload.driveEtapas?.[0].arquivos?.length, 1);
    assert.equal(res.payload.eventosAgenda?.length, 1);
    assert.equal(res.payload.dashboard?.saldoTotalAReceber, 1000);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchDriveFileFromGoogleCloudAPI blocks files outside root folder (anti-IDOR) and downloads valid PDFs', async () => {
  const originalFetch = globalThis.fetch;

  try {
    // 1. File outside root -> rejected
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/files/evil-file')) {
        return new Response(
          JSON.stringify({ id: 'evil-file', name: 'Secret.pdf', mimeType: 'application/pdf', size: '100', trashed: false, parents: ['other-root'] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ id: 'other-root', parents: [] }), { status: 200 });
    }) as typeof fetch;

    await assert.rejects(
      () =>
        fetchDriveFileFromGoogleCloudAPI({
          fileId: 'evil-file',
          rootFolderId: 'trusted-root',
          accessTokenOverride: 'gcp-test-token',
        }),
      /DRIVE_FILE_OUTSIDE_ROOT/
    );

    // 2. Valid PDF inside root -> returned as base64
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/files/good-pdf?fields=')) {
        return new Response(
          JSON.stringify({ id: 'good-pdf', name: 'Contrato.pdf', mimeType: 'application/pdf', size: '12', trashed: false, parents: ['cli-dir'] }),
          { status: 200 }
        );
      }
      if (url.includes('/files/cli-dir?fields=')) {
        return new Response(JSON.stringify({ id: 'cli-dir', parents: ['trusted-root'] }), { status: 200 });
      }
      if (url.includes('/files/good-pdf?alt=media')) {
        return new Response(Buffer.from('%PDF-1.4\n'), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const file = await fetchDriveFileFromGoogleCloudAPI({
      fileId: 'good-pdf',
      rootFolderId: 'trusted-root',
      accessTokenOverride: 'gcp-test-token',
    });
    assert.equal(file.nome, 'Contrato.pdf');
    assert.equal(file.formato, 'base64');
    assert.equal(file.mimeType, 'application/pdf');
    assert.equal(Buffer.from(file.conteudo, 'base64').toString('utf8'), '%PDF-1.4\n');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('leitura nativa segue Planilha → Drive → Calendar, pagina a agenda e nunca esconde falha', async () => {
  const originalFetch = globalThis.fetch;
  const ordem: string[] = [];
  let paginasAgenda = 0;
  let agendaStatus = 200;
  let driveStatus = 200;
  let timeMax = '';
  const json = (corpo: unknown, status = 200) =>
    new Response(JSON.stringify(corpo), { status });

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const origem = url.includes('sheets.googleapis')
      ? 'planilha'
      : url.includes('/drive/v3')
        ? 'drive'
        : 'agenda';
    if (ordem.at(-1) !== origem) ordem.push(origem);
    if (url.includes('fields=sheets.properties.title')) {
      return json({ sheets: ['Clientes', 'Cobranças'].map((title) => ({ properties: { title } })) });
    }
    if (url.includes('values:batchGet')) {
      return json({
        valueRanges: [
          { values: [['Cliente', 'CPF', 'Honorário total', 'Recebido', 'Falta receber', '1º vencimento', 'Situação', 'ID cliente'], ['Mariana Prado', '', '500', '0', '500', '10/01/2028', 'EM DIA', 'BA-001']] },
          { values: [['Cliente', 'Parcela', 'Vencimento', 'Previsto', 'Recebido', 'Falta receber', 'Situação', 'Último pagamento', 'Alerta', 'Quitar', 'ID parcela', 'ID cliente', 'Data confirmada'], ['Mariana Prado', '1/1', '10/01/2028', '500', '0', '500', 'EM DIA', '', '', '', 'P1', 'BA-001', 'TRUE']] },
        ],
      });
    }
    if (origem === 'drive') {
      if (driveStatus !== 200) return json({}, driveStatus);
      if (url.includes('raiz')) return json({ files: [{ id: 'etapa', name: '01- Etapa Luis' }] });
      if (url.includes('etapa')) return json({ files: [{ id: 'pasta', name: 'Mariana Prado' }] });
      return json({ files: [] });
    }
    if (agendaStatus !== 200) return json({}, agendaStatus);
    paginasAgenda += 1;
    timeMax = new URL(url).searchParams.get('timeMax') ?? '';
    return url.includes('pageToken=p2')
      ? json({ items: [{ id: 'b', summary: 'Cobrança Mariana Prado', start: { date: '2028-01-10' }, end: { date: '2028-01-11' } }] })
      : json({
          nextPageToken: 'p2',
          items: [
            { id: 'a', summary: 'Reunião', start: { dateTime: '2026-12-30T10:00:00-03:00' } },
            { id: 'x', status: 'cancelled' },
          ],
        });
  }) as typeof fetch;

  const ler = () =>
    fetchWorkspaceFromGoogleCloudAPIs({
      spreadsheetId: 's',
      driveRootFolderId: 'raiz',
      calendarId: 'agenda@example.com',
      todayISO: '2026-12-23',
      accessTokenOverride: 't',
    });

  try {
    const ok = await ler();
    assert.deepEqual(ordem, ['planilha', 'drive', 'agenda']);
    assert.equal(paginasAgenda, 2);
    assert.deepEqual(ok.payload.eventosAgenda?.map((e) => e.id), ['a', 'b']);
    assert.equal(ok.payload.eventosAgenda?.[1].diaInteiro, true);
    assert.match(timeMax, /^2028-01-20/);
    assert.equal(ok.payload.agendaLeitura?.status, 'lida');
    assert.equal(ok.payload.driveLeitura?.status, 'lido');

    agendaStatus = 403;
    driveStatus = 500;
    const falha = await ler();
    assert.equal(falha.calendarIncluded, false);
    assert.equal(falha.payload.agendaLeitura?.status, 'falhou');
    assert.match(falha.payload.agendaLeitura?.motivo ?? '', /HTTP 403/);
    assert.equal(falha.payload.driveLeitura?.status, 'falhou');
    assert.equal(falha.payload.clientes?.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Drive: pasta que não responde é informada, nunca vira pasta vazia', async () => {
  const originalFetch = globalThis.fetch;
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });
  const pastas = Array.from({ length: 45 }, (_, i) => `cli${String(i).padStart(2, '0')}`);
  let consultas = 0;
  let recusada = '';
  let tropecos = 0;
  let semPais = false;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.host.startsWith('sheets')) {
      return url.search.includes('sheets.properties.title')
        ? json({ sheets: ['Clientes', 'Cobranças'].map((title) => ({ properties: { title } })) })
        : json({
            valueRanges: [
              { values: [['Cliente', 'CPF', 'Honorário total', 'Recebido', 'Falta receber', '1º vencimento', 'Situação', 'ID cliente'], ['Mariana Prado', '', '500', '0', '500', '10/01/2028', 'EM DIA', 'BA-001']] },
              { values: [['Cliente', 'Parcela', 'Vencimento', 'Previsto', 'Recebido', 'Falta receber', 'Situação', 'Último pagamento', 'Alerta', 'Quitar', 'ID parcela', 'ID cliente', 'Data confirmada'], ['Mariana Prado', '1/1', '10/01/2028', '500', '0', '500', 'EM DIA', '', '', '', 'P1', 'BA-001', 'TRUE']] },
            ],
          });
    }
    const q = url.searchParams.get('q') ?? '';
    if (q.includes("'raiz' in")) return json({ files: [{ id: 'etapa', name: '01- Etapa' }] });
    if (q.includes("'etapa' in")) return json({ files: pastas.map((id) => ({ id, name: id })) });
    consultas += 1;
    if (tropecos > 0) {
      tropecos -= 1;
      return tropecos % 2 ? json({}, 429) : json({ error: { errors: [{ reason: 'userRateLimitExceeded' }] } }, 403);
    }
    const pedidas = pastas.filter((id) => q.includes(`'${id}' in parents`));
    if (pedidas.includes(recusada)) return json({}, 403);
    return json({ files: pedidas.map((id) => ({ id: `arq-${id}`, name: `${id}.pdf`, ...(semPais ? {} : { parents: [id] }) })) });
  }) as typeof fetch;
  const ler = async () => {
    consultas = 0;
    const { payload } = await fetchWorkspaceFromGoogleCloudAPIs({ spreadsheetId: 's', driveRootFolderId: 'raiz', todayISO: '2026-12-23', accessTokenOverride: 't' });
    const certas = payload.driveEtapas!.filter((e) => e.arquivos?.length === 1 && e.arquivos[0].nome === `${e.nomePasta}.pdf`);
    return { leitura: payload.driveLeitura!, certas: certas.length, total: payload.driveEtapas!.length };
  };
  try {
    assert.deepEqual(await ler(), { leitura: { status: 'lido' }, certas: 45, total: 45 });
    assert.equal(consultas, 3);
    // Limite de uso passageiro: tenta de novo e lê tudo.
    tropecos = 2;
    assert.deepEqual(await ler(), { leitura: { status: 'lido' }, certas: 45, total: 45 });
    // Resposta sem dizer de que pasta é o arquivo: lê uma a uma, sem perder nenhum.
    semPais = true;
    assert.deepEqual(await ler(), { leitura: { status: 'lido' }, certas: 45, total: 45 });
    semPais = false;
    // Uma pasta recusada não derruba as outras, e a falha aparece.
    recusada = 'cli07';
    const r = await ler();
    assert.deepEqual([r.leitura.status, r.certas, r.total], ['falhou', 44, 45]);
    assert.match(r.leitura.motivo ?? '', /^1 de 45 pastas de clientes não responderam/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GOOGLE_CALENDAR_ID ausente, "primary" ou só livre/ocupado nunca vale como agenda lida', async () => {
  assert.equal(resolveGoogleCloudNativeConfig({ GOOGLE_CALENDAR_ID: ' primary ' }).calendarId, '');
  assert.equal(
    resolveGoogleCloudNativeConfig({ GOOGLE_CALENDAR_ID: ' cobrancas@example.com ' }).calendarId,
    'cobrancas@example.com'
  );
  const ler = (origem: 'agenda_configurada' | 'agenda_padrao', corpo: unknown) =>
    lerAgendaGoogle({
      buscar: async () => Response.json(corpo),
      accessToken: 't',
      calendarId: 'x',
      origem,
      periodo: { de: '2026-12-01', ate: '2027-03-01' },
    });
  const ocupado = await ler('agenda_configurada', {
    accessRole: 'freeBusyReader',
    items: [{ id: 'a', start: { date: '2027-01-10' } }],
  });
  assert.equal(ocupado.leitura.status, 'falhou');
  assert.match(ocupado.leitura.motivo ?? '', /livre\/ocupado/);
  const padrao = await ler('agenda_padrao', { items: [{ id: 'a', summary: 'x' }] });
  assert.equal(padrao.leitura.status, 'nao_confirmada');
  assert.equal(padrao.eventos.length, 1);
  assert.equal((await ler('agenda_configurada', { items: [] })).leitura.status, 'lida');
});
