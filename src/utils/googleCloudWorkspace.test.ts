import test from 'node:test';
import assert from 'node:assert/strict';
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
