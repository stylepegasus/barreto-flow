/**
 * Server-side security primitives for Barreto Flow:
 * - Bounded in-memory rate limiter (IP, authenticated email, ?force=true, 401/403 brute-force)
 * - HTTP security headers (CSP compatible with Firebase Auth + Google Fonts, HSTS, X-Frame-Options, etc.)
 * - Server-enforced Read-Only mode guard
 */

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, RateLimitBucket>();
  private readonly maxEntries: number;
  private lastSweepAtMs = 0;

  constructor(maxEntries = 5_000) {
    this.maxEntries = Math.max(100, maxEntries);
  }

  private sweepExpired(nowMs: number): void {
    if (nowMs - this.lastSweepAtMs < 30_000 && this.buckets.size < this.maxEntries) {
      return;
    }
    this.lastSweepAtMs = nowMs;
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAtMs <= nowMs) {
        this.buckets.delete(key);
      }
    }
    while (this.buckets.size >= this.maxEntries) {
      const oldestKey = this.buckets.keys().next().value;
      if (!oldestKey) break;
      this.buckets.delete(oldestKey);
    }
  }

  peek(
    key: string,
    maxRequests: number,
    windowMs: number,
    nowMs: number = Date.now()
  ): RateLimitResult {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= nowMs) {
      return {
        allowed: true,
        limit: maxRequests,
        remaining: maxRequests,
        retryAfterSeconds: 0,
      };
    }
    const remaining = Math.max(0, maxRequests - existing.count);
    const allowed = existing.count < maxRequests;
    const retryAfterSeconds = allowed
      ? 0
      : Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
    return { allowed, limit: maxRequests, remaining, retryAfterSeconds };
  }

  consume(
    key: string,
    maxRequests: number,
    windowMs: number,
    nowMs: number = Date.now()
  ): RateLimitResult {
    this.sweepExpired(nowMs);
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= nowMs) {
      this.buckets.set(key, {
        count: 1,
        resetAtMs: nowMs + windowMs,
      });
      return {
        allowed: true,
        limit: maxRequests,
        remaining: Math.max(0, maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= maxRequests) {
      return {
        allowed: false,
        limit: maxRequests,
        remaining: 0,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((existing.resetAtMs - nowMs) / 1000)
        ),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - existing.count),
      retryAfterSeconds: 0,
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  clear(): void {
    this.buckets.clear();
  }
}

export function extractClientIp(headers: Record<string, unknown>, remoteAddress?: string): string {
  const forwarded = headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    // O Cloud Run acrescenta o IP real no fim; o que vem antes é texto do cliente.
    const last = forwarded.split(',').at(-1)?.trim();
    if (last) return last.slice(0, 64);
  }
  return String(remoteAddress || 'unknown').trim().slice(0, 64) || 'unknown';
}

export function buildContentSecurityPolicy(isProduction: boolean): string {
  const directives = [
    "default-src 'self'",
    isProduction
      ? "script-src 'self' https://apis.google.com https://accounts.google.com https://www.gstatic.com"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://accounts.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://*.googleusercontent.com",
    "connect-src 'self' https://*.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://oauth2.googleapis.com https://accounts.google.com https://*.firebaseio.com https://*.firebaseapp.com",
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://apis.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];

  if (isProduction) {
    directives.push('upgrade-insecure-requests');
  }

  return directives.join('; ');
}

export function buildSecurityHeaders(options: {
  isProduction: boolean;
  isHttps?: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Security-Policy': buildContentSecurityPolicy(options.isProduction),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  };

  if (options.isProduction || options.isHttps) {
    headers['Strict-Transport-Security'] =
      'max-age=31536000; includeSubDomains';
  }

  return headers;
}

/**
 * Server-enforced Read-Only mode (defaults to TRUE for maximum SSOT protection).
 * Only returns false if `process.env.READ_ONLY_MODE` is explicitly set to `"false"`.
 */
export function isServerReadOnlyMode(rawEnv?: string): boolean {
  const raw =
    rawEnv !== undefined
      ? rawEnv
      : typeof process !== 'undefined' && process.env
        ? process.env.READ_ONLY_MODE
        : undefined;
  return String(raw ?? 'true').trim().toLowerCase() !== 'false';
}

const READ_ONLY_ALLOWED_API_POST_PATHS = new Set([
  '/api/assistant/chat',
  '/api/workspace/cache/invalidate',
]);

export function isRequestBlockedByServerReadOnly(
  method: string,
  path: string,
  readOnlyMode: boolean = isServerReadOnlyMode()
): boolean {
  if (!readOnlyMode) return false;
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') {
    return false;
  }
  if (upper === 'POST' && READ_ONLY_ALLOWED_API_POST_PATHS.has(path)) {
    return false;
  }
  // O painel de tarefas tem banco próprio e não grava na planilha.
  if (path.startsWith('/api/flow/') || path === '/api/jobs/diario') return false;
  return path.startsWith('/api/');
}

/** Endereço novo do app, ou null. Só aceita a raiz de um site HTTPS. */
export function enderecoDeRedirecionamento(bruto: string | undefined): string | null {
  try {
    const u = new URL(String(bruto ?? '').trim());
    return u.protocol === 'https:' ? `${u.origin}/` : null;
  } catch {
    return null;
  }
}
