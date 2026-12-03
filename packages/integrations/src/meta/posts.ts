import { GraphClient, GraphClientOptions } from './graph';

export interface PagePost {
  /** ID no formato <page_id>_<post_id> — usado como object_story_id (a publicação original não é alterada). */
  id: string;
  message: string | null;
  imageUrl: string | null;
  createdAt: string | null;
  permalink: string | null;
  eligible: boolean;
  demo?: boolean;
}

/**
 * Publicações elegíveis de uma Página autorizada pelo cliente (Graph API oficial, só leitura).
 * Requer pages_read_engagement e uma tarefa sobre a Página; o token de Página é obtido a partir do token do cliente.
 * Nunca edita a publicação: a promoção usa object_story_id e o "novo anúncio a partir da publicação" copia o texto.
 */
export async function listPagePosts(
  opts: Omit<GraphClientOptions, 'accessToken'> & { userAccessToken: string },
  pageId: string,
  limit = 25,
): Promise<PagePost[]> {
  const user = new GraphClient({ ...opts, accessToken: opts.userAccessToken });
  const page = await user.request<{ access_token?: string }>('GET', pageId, { fields: 'access_token' });
  if (!page.access_token) return [];
  const pg = new GraphClient({ ...opts, accessToken: page.access_token });
  const r = await pg.request<{ data?: any[] }>('GET', `${pageId}/published_posts`, {
    fields: 'id,message,full_picture,created_time,permalink_url,is_eligible_for_promotion',
    limit: Math.min(Math.max(limit, 1), 50),
  });
  return (r.data ?? []).map((p) => ({
    id: String(p.id),
    message: p.message ?? null,
    imageUrl: p.full_picture ?? null,
    createdAt: p.created_time ?? null,
    permalink: p.permalink_url ?? null,
    eligible: p.is_eligible_for_promotion !== false,
  }));
}

/** Publicações de demonstração (modo mock) — claramente marcadas, sem acesso à Meta. */
export function demoPagePosts(pageExternalId: string): PagePost[] {
  return [
    {
      id: `${pageExternalId}_1001`,
      message: 'Publicação DEMO — novidades da semana.',
      imageUrl: null,
      createdAt: new Date(Date.UTC(2026, 10, 20)).toISOString(),
      permalink: null,
      eligible: true,
      demo: true,
    },
    {
      id: `${pageExternalId}_1002`,
      message: 'Publicação DEMO — não elegível para promoção (ex.: partilha).',
      imageUrl: null,
      createdAt: new Date(Date.UTC(2026, 10, 18)).toISOString(),
      permalink: null,
      eligible: false,
      demo: true,
    },
  ];
}
