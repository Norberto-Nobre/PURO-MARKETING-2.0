import { FetchLike, IntegrationError, fetchWithTimeout } from '../http';
import { DiscoveredAsset } from '../adapters/types';
import { GraphClient } from './graph';

/**
 * Facebook Login for Business: o cliente autoriza os SEUS activos (Página, Instagram profissional, WhatsApp) sem
 * entregar palavra-passe. A troca do código é feita no servidor; o token do cliente nunca chega ao frontend.
 */
export interface MetaOAuthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  configId: string;
  version: string;
}

export function buildAuthorizeUrl(cfg: MetaOAuthConfig, state: string): string {
  const u = new URL(`https://www.facebook.com/${cfg.version}/dialog/oauth`);
  u.searchParams.set('client_id', cfg.appId);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('state', state);
  u.searchParams.set('config_id', cfg.configId);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('override_default_response_type', 'true');
  return u.toString();
}

export async function exchangeCode(
  cfg: MetaOAuthConfig,
  code: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ accessToken: string; expiresAt?: Date }> {
  const u = new URL(`https://graph.facebook.com/${cfg.version}/oauth/access_token`);
  u.searchParams.set('client_id', cfg.appId);
  u.searchParams.set('client_secret', cfg.appSecret);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('code', code);
  const res = await fetchWithTimeout(fetchImpl, u.toString(), { method: 'GET' }, 15_000).catch(() => {
    throw new IntegrationError('Meta: falha de rede na troca do código', 'RETRYABLE', 'META');
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token)
    throw new IntegrationError('Meta: troca do código recusada', 'AUTH', 'META', {
      status: res.status,
      code: json?.error?.code,
    });
  return {
    accessToken: json.access_token,
    expiresAt: json.expires_in ? new Date(Date.now() + Number(json.expires_in) * 1000) : undefined,
  };
}

export const REQUIRED_CLIENT_PERMISSIONS = [
  'pages_show_list',
  'pages_read_engagement',
  'business_management',
];
export const OPTIONAL_CLIENT_PERMISSIONS = [
  'instagram_basic',
  'whatsapp_business_management',
  'leads_retrieval',
  'pages_manage_ads',
];

export async function readClientAuthorization(graph: GraphClient): Promise<{
  userId: string;
  name?: string;
  granted: string[];
  missing: string[];
  assets: DiscoveredAsset[];
}> {
  const me = await graph.request('GET', 'me', { fields: 'id,name' });
  const perms = await graph.request('GET', 'me/permissions');
  const granted: string[] = (perms.data ?? [])
    .filter((p: any) => p.status === 'granted')
    .map((p: any) => p.permission);
  const missing = REQUIRED_CLIENT_PERMISSIONS.filter((p) => !granted.includes(p));
  const pages = await graph.request('GET', 'me/accounts', {
    fields: 'id,name,tasks,instagram_business_account{id,username}',
    limit: 100,
  });
  const assets: DiscoveredAsset[] = [];
  for (const p of pages.data ?? []) {
    assets.push({ type: 'FB_PAGE', externalId: p.id, name: p.name, permissions: p.tasks ?? [] });
    if (p.instagram_business_account?.id)
      assets.push({
        type: 'IG_ACCOUNT',
        externalId: p.instagram_business_account.id,
        name: p.instagram_business_account.username ?? 'Instagram',
      });
  }
  return { userId: me.id, name: me.name, granted, missing, assets };
}
