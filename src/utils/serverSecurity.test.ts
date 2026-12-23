import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InMemoryRateLimiter,
  buildContentSecurityPolicy,
  buildSecurityHeaders,
  enderecoDeRedirecionamento,
  extractClientIp,
  isRequestBlockedByServerReadOnly,
  isServerReadOnlyMode,
} from './serverSecurity';
import {
  clearBarretoBrowserStorage,
  toSafeUiErrorMessage,
} from './uiSafety';

test('InMemoryRateLimiter enforces fixed window limits, retryAfter, reset, and window expiry', () => {
  const limiter = new InMemoryRateLimiter(100);
  const t0 = 1_700_000_000_000;

  const r1 = limiter.consume('chat:user:a@b.com', 2, 60_000, t0);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);

  const r2 = limiter.consume('chat:user:a@b.com', 2, 60_000, t0 + 1000);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);

  // 3rd request inside window is rejected with 429 Retry-After
  const r3 = limiter.consume('chat:user:a@b.com', 2, 60_000, t0 + 2000);
  assert.equal(r3.allowed, false);
  assert.equal(r3.remaining, 0);
  assert.ok(r3.retryAfterSeconds >= 57 && r3.retryAfterSeconds <= 58);

  // Peek reflects blocked state without incrementing
  const peeked = limiter.peek('chat:user:a@b.com', 2, 60_000, t0 + 2500);
  assert.equal(peeked.allowed, false);

  // After window expires, requests are allowed again
  const rAfter = limiter.consume('chat:user:a@b.com', 2, 60_000, t0 + 61_000);
  assert.equal(rAfter.allowed, true);
  assert.equal(rAfter.remaining, 1);

  // Explicit reset (e.g. after successful login) clears failure bucket
  limiter.consume('authfail:ip:1.2.3.4', 1, 300_000, t0);
  assert.equal(
    limiter.peek('authfail:ip:1.2.3.4', 1, 300_000, t0 + 10).allowed,
    false
  );
  limiter.reset('authfail:ip:1.2.3.4');
  assert.equal(
    limiter.peek('authfail:ip:1.2.3.4', 1, 300_000, t0 + 10).allowed,
    true
  );
});

test('extractClientIp usa o IP acrescentado pelo Cloud Run e ignora o que o cliente inventou', () => {
  assert.equal(
    extractClientIp({ 'x-forwarded-for': '1.1.1.1, 203.0.113.10' }, '127.0.0.1'),
    '203.0.113.10'
  );
  assert.equal(extractClientIp({}, '198.51.100.5'), '198.51.100.5');
});

test('buildSecurityHeaders outputs strict CSP compatible with Firebase Auth/Google Fonts and hardened headers', () => {
  const prodHeaders = buildSecurityHeaders({ isProduction: true, isHttps: true });
  assert.equal(prodHeaders['X-Content-Type-Options'], 'nosniff');
  assert.equal(prodHeaders['X-Frame-Options'], 'DENY');
  assert.equal(prodHeaders['Referrer-Policy'], 'no-referrer');
  assert.match(prodHeaders['Strict-Transport-Security'], /max-age=31536000/);

  const csp = buildContentSecurityPolicy(true);
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /https:\/\/\*\.firebaseapp\.com/);
  assert.match(csp, /https:\/\/fonts\.googleapis\.com/);
  assert.match(csp, /https:\/\/fonts\.gstatic\.com/);
  assert.match(csp, /upgrade-insecure-requests/);
  assert.doesNotMatch(csp, /'unsafe-eval'/);
});

test('server-enforced read-only mode defaults to true and blocks mutating API routes', () => {
  assert.equal(isServerReadOnlyMode(undefined), true);
  assert.equal(isServerReadOnlyMode('true'), true);
  assert.equal(isServerReadOnlyMode('false'), false);

  assert.equal(isRequestBlockedByServerReadOnly('POST', '/api/flow/casos/1/concluir', true), false);
  assert.equal(isRequestBlockedByServerReadOnly('POST', '/api/workspace/outra', true), true);
  // Read-only active: GET allowed, chat & cache-invalidate POST allowed, PUT/DELETE/other POST blocked
  assert.equal(isRequestBlockedByServerReadOnly('GET', '/api/workspace/sync', true), false);
  assert.equal(isRequestBlockedByServerReadOnly('POST', '/api/assistant/chat', true), false);
  assert.equal(
    isRequestBlockedByServerReadOnly('POST', '/api/workspace/cache/invalidate', true),
    false
  );
  assert.equal(isRequestBlockedByServerReadOnly('POST', '/api/clients', true), true);
  assert.equal(isRequestBlockedByServerReadOnly('PUT', '/api/installments/1', true), true);
  assert.equal(isRequestBlockedByServerReadOnly('DELETE', '/api/clients/1', true), true);
  assert.equal(isRequestBlockedByServerReadOnly('POST', '/api/clients', false), false);
});

test('toSafeUiErrorMessage maps Firebase codes and blocks raw technical/secret error leaks', () => {
  assert.equal(
    toSafeUiErrorMessage({ code: 'auth/popup-blocked' }, 'Fallback'),
    'O navegador bloqueou a janela de login do Google. Libere popups para este site e tente novamente.'
  );
  assert.equal(
    toSafeUiErrorMessage(
      new Error('Firebase: Error (auth/internal-error).'),
      'Erro seguro.'
    ),
    'Erro seguro.'
  );
  assert.equal(
    toSafeUiErrorMessage(
      new Error('ZAPSIGN_API_TOKEN missing at server.ts'),
      'Erro seguro.'
    ),
    'Erro seguro.'
  );
  assert.equal(
    toSafeUiErrorMessage(
      new Error('Failed with AIzaSyDummySecretValue123456789012345'),
      'Erro seguro.'
    ),
    'Erro seguro.'
  );
  assert.equal(
    toSafeUiErrorMessage(
      new Error('Sessão expirada. Entre novamente com o Google.'),
      'Erro seguro.'
    ),
    'Sessão expirada. Entre novamente com o Google.'
  );
});

test('clearBarretoBrowserStorage purges all barreto_* keys from localStorage and sessionStorage while leaving unrelated keys intact', () => {
  const makeMockStorage = (initial: Record<string, string>) => {
    const map = new Map(Object.entries(initial));
    return {
      get length() {
        return map.size;
      },
      key(index: number) {
        return Array.from(map.keys())[index] ?? null;
      },
      removeItem(k: string) {
        map.delete(k);
      },
      has(k: string) {
        return map.has(k);
      },
    };
  };

  const localMock = makeMockStorage({
    barreto_honorarios_config_v1: '{}',
    barreto_honorarios_demo_clients_v1: '[]',
    barreto_honorarios_goals_v1: '{}',
    barreto_honorarios_simulator_v1: '{}',
    barreto_honorarios_zapsign_links_v1: '{}',
    'barreto_swr_sync_v2:old': '{}',
    other_app_key: 'keep-me',
  });
  const sessionMock = makeMockStorage({
    barreto_swr_server_v3: '{}',
    other_session_key: 'keep-me',
  });

  const removed = clearBarretoBrowserStorage([localMock, sessionMock]);
  assert.equal(removed, 7);
  assert.equal(localMock.has('barreto_honorarios_config_v1'), false);
  assert.equal(localMock.has('barreto_honorarios_zapsign_links_v1'), false);
  assert.equal(localMock.has('other_app_key'), true);
  assert.equal(sessionMock.has('barreto_swr_server_v3'), false);
  assert.equal(sessionMock.has('other_session_key'), true);
});

test('redirecionamento só aceita a raiz de um site HTTPS', () => {
  assert.equal(enderecoDeRedirecionamento(undefined), null);
  assert.equal(enderecoDeRedirecionamento('http://novo.exemplo.com'), null);
  assert.equal(enderecoDeRedirecionamento('javascript:alert(1)'), null);
  assert.equal(enderecoDeRedirecionamento('https://novo.exemplo.com/x?y=1'), 'https://novo.exemplo.com/');
});
