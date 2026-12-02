'use client';
import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
  }
}

let csrfToken: string | null = null;
let csrfPromise: Promise<string> | null = null;
const ORG_KEY = 'pm2.org';

export function getOrgId(): string | null {
  try {
    return localStorage.getItem(ORG_KEY);
  } catch {
    return null;
  }
}
export function setOrgId(id: string | null) {
  try {
    if (id) localStorage.setItem(ORG_KEY, id);
    else localStorage.removeItem(ORG_KEY);
  } catch {
    /* sem armazenamento: usa organização activa da sessão */
  }
}

async function ensureCsrf(): Promise<string> {
  if (csrfToken) return csrfToken;
  csrfPromise ??= fetch('/api/auth/csrf', { credentials: 'include' })
    .then((r) => r.json())
    .then((j) => (csrfToken = j.csrfToken as string))
    .finally(() => (csrfPromise = null));
  return csrfPromise;
}

export async function apiFetch<T = any>(
  path: string,
  init: RequestInit & { json?: unknown; noOrg?: boolean } = {},
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    init.body = JSON.stringify(init.json);
  }
  if (!['GET', 'HEAD'].includes(method)) headers.set('x-csrf-token', await ensureCsrf());
  const org = getOrgId();
  if (org && !init.noOrg) headers.set('x-org-id', org);
  const res = await fetch(`/api${path}`, { ...init, method, headers, credentials: 'include' });
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get('content-type') ?? '';
  const body = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    if (res.status === 403 && (body as any)?.code === 'CSRF') csrfToken = null;
    throw new ApiError(
      res.status,
      (body as any)?.code ?? 'HTTP_' + res.status,
      (body as any)?.message ?? 'Ocorreu um erro. Tente novamente.',
      (body as any)?.details,
    );
  }
  return body as T;
}

export const api = {
  get: <T = any>(p: string) => apiFetch<T>(p),
  post: <T = any>(p: string, json?: unknown) => apiFetch<T>(p, { method: 'POST', json: json ?? {} }),
  patch: <T = any>(p: string, json?: unknown) => apiFetch<T>(p, { method: 'PATCH', json: json ?? {} }),
  put: <T = any>(p: string, json?: unknown) => apiFetch<T>(p, { method: 'PUT', json: json ?? {} }),
  del: <T = any>(p: string) => apiFetch<T>(p, { method: 'DELETE' }),
  upload: <T = any>(p: string, form: FormData) => apiFetch<T>(p, { method: 'POST', body: form }),
};

/** Hook simples de leitura com estados de carregamento, erro e recarregamento. */
export function useApi<T = any>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const id = ++seq.current;
    setLoading(true);
    try {
      const d = await api.get<T>(path);
      if (id === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (id === seq.current)
        setError(
          e instanceof ApiError
            ? e
            : new ApiError(0, 'NETWORK', 'Sem ligação ao servidor. Verifique a internet.'),
        );
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}
