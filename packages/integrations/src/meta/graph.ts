import { createHmac } from 'crypto';
import { FetchLike, IntegrationError, fetchWithTimeout, withRetry } from '../http';

/**
 * Cliente mínimo da Graph API com versão fixada por configuração, appsecret_proof, timeout, retry com
 * backoff+jitter e classificação de erros. Tokens nunca são registados.
 */
export interface GraphClientOptions {
  version: string;
  accessToken: string;
  appSecret?: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  retries?: number;
  sleepFn?: (ms: number) => Promise<void>;
  baseUrl?: string;
}

export function classifyMetaError(status: number, err: any): IntegrationError {
  const code = err?.code;
  const sub = err?.error_subcode;
  const msg = `Meta: ${err?.message ?? `HTTP ${status}`}`.slice(0, 400);
  const details = { status, code, subcode: sub, traceId: err?.fbtrace_id };
  if ([4, 17, 32, 613, 80000, 80003, 80004, 80014].includes(code))
    return new IntegrationError(msg, 'RATE_LIMIT', 'META', details);
  if (code === 190 || code === 102) return new IntegrationError(msg, 'AUTH', 'META', details);
  if (code === 10 || code === 200 || (code >= 200 && code <= 299) || code === 294)
    return new IntegrationError(msg, 'PERMISSION', 'META', details);
  if (err?.is_transient || code === 1 || code === 2 || status >= 500)
    return new IntegrationError(msg, 'RETRYABLE', 'META', details);
  if (code === 100 || status === 400) return new IntegrationError(msg, 'VALIDATION', 'META', details);
  return new IntegrationError(msg, 'PERMANENT', 'META', details);
}

export class GraphClient {
  private readonly fetchImpl: FetchLike;
  constructor(private readonly o: GraphClientOptions) {
    if (!/^v\d+\.\d+$/.test(o.version))
      throw new IntegrationError('META_GRAPH_API_VERSION inválida', 'PERMANENT', 'META');
    this.fetchImpl = o.fetchImpl ?? fetch;
  }

  private proof(): string | undefined {
    return this.o.appSecret
      ? createHmac('sha256', this.o.appSecret).update(this.o.accessToken).digest('hex')
      : undefined;
  }

  private url(path: string, params: Record<string, unknown> = {}): string {
    const u = new URL(
      `${this.o.baseUrl ?? 'https://graph.facebook.com'}/${this.o.version}/${path.replace(/^\//, '')}`,
    );
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined) continue;
      u.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
    return u.toString();
  }

  async request<T = any>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    params: Record<string, unknown> = {},
    opts: { retryable?: boolean } = {},
  ): Promise<T> {
    const exec = async () => {
      const auth: Record<string, string> = { access_token: this.o.accessToken };
      const p = this.proof();
      if (p) auth.appsecret_proof = p;
      let res: Response;
      try {
        if (method === 'GET' || method === 'DELETE') {
          res = await fetchWithTimeout(
            this.fetchImpl,
            this.url(path, { ...params, ...auth }),
            { method },
            this.o.timeoutMs ?? 30_000,
          );
        } else {
          const body = new URLSearchParams();
          for (const [k, v] of Object.entries({ ...params, ...auth })) {
            if (v === undefined) continue;
            body.set(k, typeof v === 'string' ? v : JSON.stringify(v));
          }
          res = await fetchWithTimeout(
            this.fetchImpl,
            this.url(path),
            { method, body },
            this.o.timeoutMs ?? 30_000,
          );
        }
      } catch {
        throw new IntegrationError('Meta: sem resposta (estado desconhecido)', 'TIMEOUT_UNKNOWN', 'META');
      }
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok || json?.error) throw classifyMetaError(res.status, json?.error ?? {});
      return json as T;
    };
    // POSTs de criação não são repetidos às cegas: o chamador reconcilia por tag.
    const retryable = opts.retryable ?? method === 'GET';
    return retryable ? withRetry(exec, { retries: this.o.retries ?? 3, sleepFn: this.o.sleepFn }) : exec();
  }

  async upload(
    path: string,
    field: string,
    file: { bytes: Buffer; filename: string; mime: string },
    extra: Record<string, string> = {},
  ): Promise<any> {
    const form = new FormData();
    form.set('access_token', this.o.accessToken);
    const p = this.proof();
    if (p) form.set('appsecret_proof', p);
    for (const [k, v] of Object.entries(extra)) form.set(k, v);
    form.set(field, new Blob([new Uint8Array(file.bytes)], { type: file.mime }), file.filename);
    let res: Response;
    try {
      res = await fetchWithTimeout(
        this.fetchImpl,
        this.url(path),
        { method: 'POST', body: form },
        this.o.timeoutMs ?? 120_000,
      );
    } catch {
      throw new IntegrationError('Meta: upload sem resposta', 'TIMEOUT_UNKNOWN', 'META');
    }
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) throw classifyMetaError(res.status, json?.error ?? {});
    return json;
  }
}
