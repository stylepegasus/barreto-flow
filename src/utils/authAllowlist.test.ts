import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  getAuthorizedEmails,
  isAuthorizedEmail,
  normalizeEmail,
  UNAUTHORIZED_USER_MESSAGE,
} from './authAllowlist';
import { verifyFirebaseIdTokenAndAllowlist } from './serverAuth';

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createSignedJwt(
  privateKeyPem: string,
  kid: string,
  claims: Record<string, unknown>
): string {
  const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const payload = toBase64Url(JSON.stringify(claims));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  const signature = toBase64Url(signer.sign(privateKeyPem));
  return `${header}.${payload}.${signature}`;
}

const LISTA = 'socio@barreto.adv.br, financeiro@barreto.adv.br';

test('lista de e-mails: vem só da variável, sem conta padrão no código', () => {
  // Variável ausente ou vazia fecha a porta para todos.
  assert.deepEqual(getAuthorizedEmails(''), []);
  assert.equal(isAuthorizedEmail('socio@barreto.adv.br', ''), false);
  assert.doesNotMatch(readFileSync(new URL('./authAllowlist.ts', import.meta.url), 'utf8'), /[\w.]+@[\w.]+/);

  assert.deepEqual(getAuthorizedEmails(LISTA), ['socio@barreto.adv.br', 'financeiro@barreto.adv.br']);
  assert.deepEqual(getAuthorizedEmails('a@x.com;A@x.com\nb@x.com'), ['a@x.com', 'b@x.com']);
  assert.equal(isAuthorizedEmail('  SOCIO@BARRETO.ADV.BR\n', LISTA), true);
});

test('lista de e-mails: recusa outra conta, domínio parecido e valor vazio', () => {
  for (const e of ['intruso@exemplo.com', 'socio@barreto.com', 'socio@barreto.adv.br.com', 'ocio@barreto.adv.br', '', '   ', null, undefined]) {
    assert.equal(isAuthorizedEmail(e, LISTA), false, String(e));
  }
  assert.equal(normalizeEmail(' Test@Exemplo.Com '), 'test@exemplo.com');
  assert.equal(
    UNAUTHORIZED_USER_MESSAGE,
    'PODE FECHAR A ABA! VOCÊ NÃO ESTÁ AUTORIZADO, MALANDRO(a)!'
  );
});

test('verifyFirebaseIdTokenAndAllowlist enforces token validity (401), email_verified === true (403), and allowlist (403/200)', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const projectId = 'gen-lang-client-0925403191';
  const kid = 'test-key-1';
  const nowSec = 1_750_000_000;
  const certsProvider = async () => ({ [kid]: publicKey });

  // Missing header -> 401
  const missingRes = await verifyFirebaseIdTokenAndAllowlist(undefined, {
    projectId,
    nowSeconds: nowSec,
    certsProvider,
    allowedEmailsEnv: LISTA,
  });
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.status, 401);

  // Expired token -> 401
  const expiredToken = createSignedJwt(privateKey, kid, {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: 'uid-1',
    iat: nowSec - 7200,
    exp: nowSec - 10,
    email: 'financeiro@barreto.adv.br',
    email_verified: true,
  });
  const expiredRes = await verifyFirebaseIdTokenAndAllowlist(
    `Bearer ${expiredToken}`,
    { projectId, nowSeconds: nowSec, certsProvider, allowedEmailsEnv: LISTA }
  );
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.status, 401);

  // Valid token for authorized email WITHOUT email_verified === true -> 403
  const unverifiedEmailToken = createSignedJwt(privateKey, kid, {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: 'uid-unverified',
    iat: nowSec - 60,
    exp: nowSec + 3600,
    email: 'financeiro@barreto.adv.br',
    email_verified: false,
  });
  const unverifiedRes = await verifyFirebaseIdTokenAndAllowlist(
    `Bearer ${unverifiedEmailToken}`,
    { projectId, nowSeconds: nowSec, certsProvider, allowedEmailsEnv: LISTA }
  );
  assert.equal(unverifiedRes.ok, false);
  assert.equal(unverifiedRes.status, 403);

  // Valid token for unauthorized email -> 403 without echoing rejected email
  const unauthorizedToken = createSignedJwt(privateKey, kid, {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: 'uid-2',
    iat: nowSec - 60,
    exp: nowSec + 3600,
    email: 'invasor@exemplo.com',
    email_verified: true,
  });
  const unauthorizedRes = await verifyFirebaseIdTokenAndAllowlist(
    `Bearer ${unauthorizedToken}`,
    { projectId, nowSeconds: nowSec, certsProvider, allowedEmailsEnv: LISTA }
  );
  assert.equal(unauthorizedRes.ok, false);
  assert.equal(unauthorizedRes.status, 403);
  assert.equal(unauthorizedRes.email, undefined);

  // Valid token for authorized email with email_verified: true (mixed case) -> 200
  const authorizedToken = createSignedJwt(privateKey, kid, {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    sub: 'uid-3',
    iat: nowSec - 60,
    exp: nowSec + 3600,
    email: 'Socio@Barreto.adv.br',
    email_verified: true,
  });
  const authorizedRes = await verifyFirebaseIdTokenAndAllowlist(
    `Bearer ${authorizedToken}`,
    { projectId, nowSeconds: nowSec, certsProvider, allowedEmailsEnv: LISTA }
  );
  assert.equal(authorizedRes.ok, true);
  assert.equal(authorizedRes.status, 200);
  assert.equal(authorizedRes.email, 'socio@barreto.adv.br');
});
