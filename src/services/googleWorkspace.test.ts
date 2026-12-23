import test from 'node:test';
import assert from 'node:assert/strict';
import {
  batchFetchSheetRanges,
  definirAgendaCobrancas,
  executeAtomicClientRegistration,
  executeAtomicInstallmentPayment,
  executeAtomicRetryAction,
  fetchDriveFileContentAuthenticated,
  inspectAndFetchGoogleSheet,
  invalidateAppsScriptSyncCache,
  invalidateServerWorkspaceCache,
  syncWorkspaceFromServer,
  syncWorkspaceWithSWR,
} from './googleWorkspace';
import type { ClientCase } from '../types/honorarios';

function buildServerSnapshot(version: number) {
  return {
    clients: [
      {
        id: `R00${version}`,
        fullName: `Cliente Versão ${version}`,
        phone: '61999990000',
        caseType: 'Direito de Família',
        driveStage: '01- Etapa Luis' as const,
        driveFolderUrl: 'https://drive.google.com/drive/folders/real-1',
        modality: 'Parcelado' as const,
        contractedTotal: 1500 * version,
        installments: [],
        syncWarnings: [],
      },
    ],
    calendarEvents: [],
    driveEtapas: [
      {
        etapa: '01- Etapa Luis',
        nomePasta: `Cliente Versão ${version}`,
        urlPasta: 'https://drive.google.com/drive/folders/real-1',
      },
    ],
    parseIssues: [],
    healthReport: {
      checkedAt: '2026-11-30T12:00:00Z',
      ssotAuthority: 'Google Sheets' as const,
      totalClients: 1,
      healthyClientsCount: 1,
      clientsWithWarningsCount: 0,
      missingDriveCount: 0,
      missingCalendarEventsCount: 0,
      corruptedRowsCount: 0,
      parseIssues: [],
      warningsByClientId: {},
      healthByClientId: {},
    },
    summary: {
      syncedAt: '2026-11-30T12:00:00Z',
      clientesCount: 1,
      parcelasCount: 0,
      driveEtapasCount: 1,
      matchedDriveCount: 1,
      driveFilesCount: 0,
      eventosAgendaCount: 0,
    },
  };
}

test('syncWorkspaceFromServer calls authenticated /api/workspace/sync without client Apps Script URL', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedMethod = '';
  let capturedAuth = '';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedMethod = String(init?.method ?? 'GET');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    capturedAuth = headers.Authorization ?? '';
    return new Response(JSON.stringify(buildServerSnapshot(1)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await syncWorkspaceFromServer('firebase-token-abc');
    assert.equal(capturedUrl, '/api/workspace/sync');
    assert.equal(capturedMethod, 'GET');
    assert.equal(capturedAuth, 'Bearer firebase-token-abc');
    assert.equal(result.clients.length, 1);
    assert.equal(result.clients[0].fullName, 'Cliente Versão 1');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('syncWorkspaceFromServer throws a clear Portuguese error when server returns HTTP error', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ error: 'Sessão expirada ou sem autorização.' }),
      { status: 401 }
    )) as typeof fetch;

  try {
    await assert.rejects(
      () => syncWorkspaceFromServer('expired-token'),
      /Sessão expirada/i
    );
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAppsScriptSyncCache();
  }
});

test('syncWorkspaceWithSWR serves fresh/stale cache instantaneously and revalidates in background via authenticated /api/workspace/sync', async () => {
  invalidateAppsScriptSyncCache();
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  const calledUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCount += 1;
    calledUrls.push(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer swr-id-token');
    return new Response(JSON.stringify(buildServerSnapshot(fetchCount)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const getIdToken = async () => 'swr-id-token';

  try {
    // 1. Initial load (cache miss)
    const first = await syncWorkspaceWithSWR(getIdToken, {
      freshTtlMs: 60_000,
    });
    assert.equal(first.fromCache, false);
    assert.equal(first.isStale, false);
    assert.equal(first.data.clients[0].fullName, 'Cliente Versão 1');
    assert.equal(fetchCount, 1);
    assert.equal(calledUrls[0], '/api/workspace/sync');

    // 2. Fresh cache hit -> zero additional network requests
    const freshHit = await syncWorkspaceWithSWR(getIdToken, {
      freshTtlMs: 60_000,
    });
    assert.equal(freshHit.fromCache, true);
    assert.equal(freshHit.isStale, false);
    assert.equal(fetchCount, 1);

    // 3. Stale hit (seed with expired fresh TTL) -> returns stale immediately & revalidates in background
    invalidateAppsScriptSyncCache();
    await syncWorkspaceWithSWR(getIdToken, {
      freshTtlMs: -10,
      maxStaleMs: 60_000,
    });
    assert.equal(fetchCount, 2);

    let revalidatedName = '';
    const staleHit = await syncWorkspaceWithSWR(getIdToken, {
      freshTtlMs: 60_000,
      maxStaleMs: 60_000,
      onRevalidated: (fresh) => {
        revalidatedName = fresh.clients[0]?.fullName ?? '';
      },
    });
    assert.equal(staleHit.fromCache, true);
    assert.equal(staleHit.isStale, true);
    assert.equal(staleHit.revalidating, true);
    assert.equal(staleHit.data.clients[0].fullName, 'Cliente Versão 2');

    const bg = await staleHit.backgroundRevalidation;
    assert.equal(bg?.clients[0].fullName, 'Cliente Versão 3');
    assert.equal(revalidatedName, 'Cliente Versão 3');
    assert.equal(fetchCount, 3);
  } finally {
    globalThis.fetch = originalFetch;
    invalidateAppsScriptSyncCache();
  }
});

test('batchFetchSheetRanges chunks large tab lists into batched values:batchGet calls', async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calledUrls.push(url);
    const matches = url.match(/ranges=/g) ?? [];
    return new Response(
      JSON.stringify({
        valueRanges: matches.map((_, idx) => ({ values: [[`Row-${idx}`]] })),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const tabs = Array.from({ length: 12 }, (_, i) => `Aba ${i + 1}`);
    const data = await batchFetchSheetRanges('tok-1', 'sheet-123', tabs, 10);
    assert.equal(calledUrls.length, 2);
    assert.equal(Object.keys(data).length, 12);
    assert.deepEqual(data['Aba 1'], [['Row-0']]);
    assert.deepEqual(data['Aba 12'], [['Row-1']]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('executeAtomicClientRegistration enforces Sheets SSOT first and preserves commit with retryActions when Calendar/Drive fail', async () => {
  const originalFetch = globalThis.fetch;
  const sampleClient: ClientCase = {
    id: 'cli-atomic-1',
    fullName: 'Beatriz Nogueira',
    phone: '61991112222',
    caseType: 'Divórcio',
    driveStage: '02- Etapa Carlos',
    driveFolderUrl: 'https://drive.google.com/drive/my-drive',
    modality: 'Parcelado',
    contractedTotal: 1500,
    installments: [
      {
        id: 'inst-1',
        clientId: 'cli-atomic-1',
        clientName: 'Beatriz Nogueira',
        installmentNumber: 1,
        totalInstallments: 1,
        amount: 1500,
        dueDate: '2026-12-20',
      },
    ],
  };

  try {
    // Case A: Step 1 (Sheets SSOT) fails -> must abort without touching Calendar or Drive
    const callsOnSheetFail: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      callsOnSheetFail.push(url);
      return new Response('Forbidden', { status: 403 });
    }) as typeof fetch;

    const failedSsot = await executeAtomicClientRegistration({
      accessToken: 'tok',
      spreadsheetId: 'sheet-1',
      sheetTabTitle: 'Honorários',
      client: sampleClient,
      readOnlyMode: false,
    });
    assert.equal(failedSsot.ok, false);
    assert.equal(failedSsot.ssotCommitted, false);
    assert.equal(failedSsot.steps.sheets.status, 'failed');
    assert.equal(failedSsot.steps.calendar.status, 'skipped');
    assert.equal(failedSsot.steps.drive.status, 'skipped');
    assert.equal(callsOnSheetFail.length, 1);

    // Case B: Step 1 succeeds, Step 2 (Calendar) fails, Step 3 (Drive) succeeds
    // -> Sheets MUST stay committed and return structured Calendar retryAction
    const sequence: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method ?? 'GET');
      if (url.includes('sheets.googleapis.com')) {
        sequence.push('sheets');
        return new Response(
          JSON.stringify({ updates: { updatedRange: 'Honorários!A10:J10' } }),
          { status: 200 }
        );
      }
      if (url.includes('googleapis.com/calendar')) {
        sequence.push('calendar');
        return new Response('Calendar Error', { status: 500 });
      }
      if (url.includes('googleapis.com/drive') && method === 'GET') {
        sequence.push('drive-search');
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.includes('googleapis.com/drive') && method === 'POST') {
        sequence.push('drive-create');
        return new Response(
          JSON.stringify({
            id: 'drv-new-1',
            webViewLink: 'https://drive.google.com/drive/folders/drv-new-1',
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const partialResult = await executeAtomicClientRegistration({
      accessToken: 'tok',
      spreadsheetId: 'sheet-1',
      sheetTabTitle: 'Honorários',
      client: sampleClient,
      parentDriveFolderId: 'stage-carlos-id',
      readOnlyMode: false,
    });

    assert.deepEqual(sequence, ['sheets', 'calendar', 'drive-search', 'drive-create']);
    assert.equal(partialResult.ok, true);
    assert.equal(partialResult.ssotCommitted, true);
    assert.equal(partialResult.partialFailure, true);
    assert.equal(partialResult.steps.sheets.status, 'completed');
    assert.equal(partialResult.steps.calendar.status, 'failed');
    assert.equal(partialResult.steps.drive.status, 'completed');
    assert.equal(partialResult.retryActions.length, 1);
    assert.equal(partialResult.retryActions[0].step, 'calendar');
    assert.equal(
      partialResult.data?.driveFolderUrl,
      'https://drive.google.com/drive/folders/drv-new-1'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('executeAtomicInstallmentPayment commits Sheets first and returns retryAction if Drive fails', async () => {
  const originalFetch = globalThis.fetch;
  const sampleClient: ClientCase = {
    id: 'cli-pay-1',
    fullName: 'Mariana Souza Almeida',
    phone: '11999990001',
    caseType: 'Divórcio',
    driveStage: '02- Etapa Carlos',
    driveFolderUrl: 'https://drive.google.com/drive/my-drive',
    modality: 'Parcelado',
    contractedTotal: 1000,
    installments: [
      {
        id: 'inst-pay-1',
        clientId: 'cli-pay-1',
        clientName: 'Mariana Souza Almeida',
        installmentNumber: 1,
        totalInstallments: 2,
        amount: 500,
        dueDate: '2026-11-20',
        sheetRowNumber: 14,
        calendarEventId: 'evt-14',
      },
    ],
  };

  try {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('sheets.googleapis.com')) {
        return new Response(JSON.stringify({ updatedCells: 1 }), { status: 200 });
      }
      if (url.includes('googleapis.com/calendar')) {
        return new Response(JSON.stringify({ id: 'evt-14' }), { status: 200 });
      }
      if (url.includes('googleapis.com/drive')) {
        return new Response('Drive Unavailable', { status: 503 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const tx = await executeAtomicInstallmentPayment({
      accessToken: 'tok',
      spreadsheetId: 'sheet-1',
      sheetTabTitle: 'Honorários',
      client: sampleClient,
      installment: sampleClient.installments[0],
      paidDateISO: '2026-11-20',
      readOnlyMode: false,
    });

    assert.equal(tx.ok, true);
    assert.equal(tx.ssotCommitted, true);
    assert.equal(tx.partialFailure, true);
    assert.equal(tx.steps.sheets.status, 'completed');
    assert.equal(tx.steps.calendar.status, 'completed');
    assert.equal(tx.steps.drive.status, 'failed');
    assert.equal(tx.retryActions.length, 1);
    assert.equal(tx.retryActions[0].step, 'drive');

    // Read-only mode guard
    const blocked = await executeAtomicInstallmentPayment({
      accessToken: 'tok',
      spreadsheetId: 'sheet-1',
      sheetTabTitle: 'Honorários',
      client: sampleClient,
      installment: sampleClient.installments[0],
      paidDateISO: '2026-11-20',
      readOnlyMode: true,
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.blockedByReadOnly, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('executeAtomicRetryAction re-executes failed Calendar and Drive actions cleanly', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method ?? 'GET');
      if (url.includes('googleapis.com/calendar')) {
        return new Response(JSON.stringify({ id: 'evt-retried-1' }), {
          status: 200,
        });
      }
      if (url.includes('googleapis.com/drive') && method === 'GET') {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.includes('googleapis.com/drive') && method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'drv-retried-1',
            webViewLink: 'https://drive.google.com/drive/folders/drv-retried-1',
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const calRetry = await executeAtomicRetryAction('tok', {
      step: 'calendar',
      action: 'sync_calendar_event',
      description: 'Recriar evento',
      payload: {
        summary: 'Cobrança Honorários — Ana',
        description: 'Parcela 1/2',
        dateISO: '2026-12-10',
      },
    });
    assert.equal(calRetry.ok, true);
    assert.equal(calRetry.calendarEventId, 'evt-retried-1');

    const drvRetry = await executeAtomicRetryAction('tok', {
      step: 'drive',
      action: 'ensure_drive_folder',
      description: 'Garantir pasta no Drive',
      payload: {
        clientName: 'Ana Paula',
        parentFolderId: 'root-id',
      },
    });
    assert.equal(drvRetry.ok, true);
    assert.equal(
      drvRetry.driveFolderUrl,
      'https://drive.google.com/drive/folders/drv-retried-1'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('invalidateServerWorkspaceCache clears local cache and calls POST /api/workspace/cache/invalidate', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedMethod = '';
  let capturedAuth = '';
  let capturedBody = '';

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedMethod = String(init?.method ?? 'GET');
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuth = headers.Authorization ?? '';
      capturedBody = String(init?.body ?? '');
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const ok = await invalidateServerWorkspaceCache('firebase-id-token-123');
    assert.equal(ok, true);
    assert.equal(capturedUrl, '/api/workspace/cache/invalidate');
    assert.equal(capturedMethod, 'POST');
    assert.equal(capturedAuth, 'Bearer firebase-id-token-123');
    assert.deepEqual(JSON.parse(capturedBody), {});
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchDriveFileContentAuthenticated calls /api/workspace/drive-file with Firebase Bearer token (without url param) and rejects unauthorized responses', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedAuth = '';

  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuth = headers.Authorization ?? '';
      return new Response(
        JSON.stringify({
          nome: 'Contrato Honorários.pdf',
          mimeType: 'application/pdf',
          formato: 'base64',
          conteudo: 'JVBERi0xLjQK',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const file = await fetchDriveFileContentAuthenticated(
      'firebase-id-token-xyz',
      '1YBosHy12iVTHVPnGUgdF8dB69y75OGsx'
    );
    assert.equal(
      capturedUrl,
      '/api/workspace/drive-file?fileId=1YBosHy12iVTHVPnGUgdF8dB69y75OGsx'
    );
    assert.equal(capturedAuth, 'Bearer firebase-id-token-xyz');
    assert.equal(file.nome, 'Contrato Honorários.pdf');
    assert.equal(file.formato, 'base64');

    // Unauthorized rejection must return safe Portuguese message
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'Sessão inválida ou expirada.' }), {
        status: 401,
      })) as typeof fetch;

    await assert.rejects(
      () =>
        fetchDriveFileContentAuthenticated(
          'expired-token',
          '1YBosHy12iVTHVPnGUgdF8dB69y75OGsx'
        ),
      /Sessão inválida/i
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('inspectAndFetchGoogleSheet reads Calendar last and reports divergences and read failures', async () => {
  const originalFetch = globalThis.fetch;
  let agendaStatus = 200;
  let agendaEsperada = 'primary';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    assert.equal(init?.method ?? 'GET', 'GET');
    if (url.includes('fields=properties.title')) {
      return Response.json({
        properties: { title: 'Planilha fictícia' },
        sheets: ['Clientes', 'Cobranças'].map((title, sheetId) => ({
          properties: { sheetId, title },
        })),
      });
    }
    if (url.includes('values:batchGet')) {
      return Response.json({
        valueRanges: [
          { values: [['Cliente', 'CPF', 'Honorário total', 'Recebido', 'Falta receber', '1º vencimento', 'Situação', 'ID cliente'], ['Mariana Prado', '', '500', '0', '500', '10/01/2028', 'EM DIA', 'BA-001']] },
          { values: [['Cliente', 'Parcela', 'Vencimento', 'Previsto', 'Recebido', 'Falta receber', 'Situação', 'Último pagamento', 'Alerta', 'Quitar', 'ID parcela', 'ID cliente', 'Data confirmada'], ['Mariana Prado', '1/1', '10/01/2028', '500', '0', '500', 'EM DIA', '', '', '', 'P1', 'BA-001', 'TRUE']] },
        ],
      });
    }
    assert.ok(url.includes(`/calendars/${encodeURIComponent(agendaEsperada)}/events`), url);
    return agendaStatus === 200
      ? Response.json({
          items: [
            { id: 'a', summary: 'Cobrança Mariana Souza Prado', start: { date: '2028-01-10' } },
          ],
        })
      : new Response('{}', { status: agendaStatus });
  }) as typeof fetch;

  try {
    // Sem GOOGLE_CALENDAR_ID, a agenda principal é só diagnóstico.
    const diag = (await inspectAndFetchGoogleSheet('t', 'planilha')).relationalSync!;
    assert.equal(diag.healthReport.calendarAudit?.leitura.status, 'nao_confirmada');
    assert.equal(diag.healthReport.calendarAudit?.totais.parcelasNaoVerificadas, 1);

    agendaEsperada = 'cobrancas@example.com';
    definirAgendaCobrancas(agendaEsperada);
    const lido = (await inspectAndFetchGoogleSheet('t', 'planilha')).relationalSync!;
    assert.equal(lido.calendarEvents.length, 1);
    assert.deepEqual(
      lido.healthReport.calendarAudit?.eventos[0].alertas.map((a) => a.codigo),
      ['NOME_DIVERGENTE']
    );
    agendaStatus = 403;
    const falhou = (await inspectAndFetchGoogleSheet('t', 'planilha')).relationalSync!;
    assert.equal(falhou.healthReport.calendarAudit?.leitura.status, 'falhou');
    assert.equal(falhou.healthReport.missingCalendarEventsCount, 0);
  } finally {
    definirAgendaCobrancas(null);
    globalThis.fetch = originalFetch;
  }
});
