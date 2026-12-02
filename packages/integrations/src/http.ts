/** Utilitários HTTP: timeout, retry com backoff exponencial + jitter e classificação de erros. */

export type ErrorKind =
  'RETRYABLE' | 'RATE_LIMIT' | 'AUTH' | 'PERMISSION' | 'VALIDATION' | 'PERMANENT' | 'TIMEOUT_UNKNOWN';

export class IntegrationError extends Error {
  constructor(
    message: string,
    public readonly kind: ErrorKind,
    public readonly provider: string,
    public readonly details: {
      status?: number;
      code?: string | number;
      subcode?: string | number;
      traceId?: string;
    } = {},
  ) {
    super(message);
    this.name = 'IntegrationError';
  }
  get retryable(): boolean {
    return this.kind === 'RETRYABLE' || this.kind === 'RATE_LIMIT';
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export function backoffMs(attempt: number, baseMs = 500, maxMs = 30_000, random = Math.random): number {
  const exp = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.floor(exp / 2 + random() * (exp / 2));
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { retries: number; baseMs?: number; sleepFn?: (ms: number) => Promise<void> },
): Promise<T> {
  const sleepFn = opts.sleepFn ?? sleep;
  let last: unknown;
  for (let attempt = 0; attempt <= opts.retries; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      last = e;
      if (!(e instanceof IntegrationError) || !e.retryable || attempt === opts.retries) throw e;
      await sleepFn(backoffMs(attempt, opts.baseMs));
    }
  }
  throw last;
}

const SECRET_KEYS = /token|secret|password|authorization|client_secret|access_token|appsecret|phone|msisdn/i;

/** Remove/mascara campos sensíveis antes de persistir ou registar. */
export function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[depth]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitize(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.test(k)) {
        out[k] = typeof v === 'string' && /phone|msisdn/i.test(k) ? maskPhone(v) : '[redacted]';
      } else out[k] = sanitize(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 2000) return value.slice(0, 2000) + '…';
  return value;
}

export function maskPhone(p: string): string {
  const d = p.replace(/\D/g, '');
  if (d.length < 6) return '***';
  return `${d.slice(0, 3)}***${d.slice(-3)}`;
}
