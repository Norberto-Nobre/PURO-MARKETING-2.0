import { describe, expect, it, vi } from 'vitest';
import {
  GraphClient,
  classifyMetaError,
  MetaAdsAdapter,
  MockMetaAdapter,
  mapObjective,
  normalizeMetaStatus,
  specialAdCategories,
  buildAuthorizeUrl,
  ExternalObjectStore,
  ExternalObjectRecord,
  PublishContext,
  UnavailableAdapter,
  listPagePosts,
  demoPagePosts,
} from './index';

function memStore(): ExternalObjectStore & { rows: Map<string, ExternalObjectRecord> } {
  const rows = new Map<string, ExternalObjectRecord>();
  return {
    rows,
    async find(k) {
      return rows.get(k) ?? null;
    },
    async save(r) {
      rows.set(r.idempotencyKey, {
        objectType: r.objectType,
        externalId: r.externalId,
        idempotencyKey: r.idempotencyKey,
      });
    },
  };
}

const ctx: PublishContext = {
  campaignId: 'c1',
  campaignVersionId: 'v1',
  tag: 'pm2-v1',
  adAccountExternalId: 'act_123',
  accountCurrency: 'AOA',
  objective: 'MESSAGES',
  destination: 'WHATSAPP',
  format: 'IMAGE',
  placements: ['FACEBOOK', 'INSTAGRAM'],
  name: 'Promo',
  primaryText: 'Olá',
  headline: 'Promo',
  whatsappNumber: '+244923000000',
  pageId: 'page_1',
  instagramAccountId: 'ig_1',
  media: {
    type: 'IMAGE',
    bytes: async () => Buffer.from([0xff, 0xd8, 0xff]),
    filename: 'a.jpg',
    mime: 'image/jpeg',
  },
  lifetimeBudgetMinor: 948500,
  startTime: new Date('2027-01-09T23:00:00Z'),
  endTime: new Date('2027-01-16T23:00:00Z'),
  geo: { mode: 'COUNTRY', country: 'AO' },
  regulated: 'NONE',
  scheduleMode: 'AUTO',
};

describe('Graph API client', () => {
  it('classifica erros', () => {
    expect(classifyMetaError(400, { code: 17 }).kind).toBe('RATE_LIMIT');
    expect(classifyMetaError(400, { code: 190 }).kind).toBe('AUTH');
    expect(classifyMetaError(403, { code: 200 }).kind).toBe('PERMISSION');
    expect(classifyMetaError(500, { code: 2, is_transient: true }).kind).toBe('RETRYABLE');
    expect(classifyMetaError(400, { code: 100 }).kind).toBe('VALIDATION');
  });
  it('recusa versão inválida', () => {
    expect(() => new GraphClient({ version: 'latest', accessToken: 'x' })).toThrow();
  });
  it('GET repete erros transitórios; POST não repete', async () => {
    let n = 0;
    const f = vi.fn(async () => {
      n++;
      return n < 3
        ? new Response(JSON.stringify({ error: { code: 2, is_transient: true } }), { status: 500 })
        : new Response(JSON.stringify({ id: 'ok' }));
    });
    const g = new GraphClient({
      version: 'v99.0',
      accessToken: 't',
      appSecret: 's',
      fetchImpl: f as any,
      sleepFn: async () => {},
    });
    expect((await g.request('GET', 'me')).id).toBe('ok');
    expect(f).toHaveBeenCalledTimes(3);
    const url = new URL((f.mock.calls[0] as any)[0]);
    expect(url.searchParams.get('appsecret_proof')).toMatch(/^[a-f0-9]{64}$/);
    n = 0;
    await expect(g.request('POST', 'act_1/campaigns', {})).rejects.toMatchObject({ kind: 'RETRYABLE' });
    expect(f).toHaveBeenCalledTimes(4);
  });
  it('OAuth URL inclui state e config_id', () => {
    const u = new URL(
      buildAuthorizeUrl(
        {
          appId: '1',
          appSecret: 's',
          redirectUri: 'https://x.ao/api/integrations/meta/callback',
          configId: 'cfg',
          version: 'v99.0',
        },
        'STATE',
      ),
    );
    expect(u.searchParams.get('state')).toBe('STATE');
    expect(u.searchParams.get('config_id')).toBe('cfg');
    expect(u.searchParams.get('client_secret')).toBeNull();
  });
});

describe('mapeamentos Meta', () => {
  it('mensagens WhatsApp → OUTCOME_ENGAGEMENT + destination WHATSAPP', () => {
    expect(mapObjective('MESSAGES', 'WHATSAPP')).toMatchObject({
      objective: 'OUTCOME_ENGAGEMENT',
      destinationType: 'WHATSAPP',
    });
    expect(mapObjective('TRAFFIC', 'WEBSITE').objective).toBe('OUTCOME_TRAFFIC');
  });
  it('categorias especiais e estados', () => {
    expect(specialAdCategories('HOUSING')).toEqual(['HOUSING']);
    expect(specialAdCategories('NONE')).toEqual([]);
    expect(normalizeMetaStatus('DISAPPROVED')).toBe('REJECTED');
    expect(normalizeMetaStatus('PENDING_REVIEW')).toBe('IN_REVIEW');
  });
});

describe('MetaAdsAdapter.publishPaused (fetch simulado)', () => {
  function fakeGraph() {
    const posts: { path: string; body: Record<string, string> }[] = [];
    let id = 0;
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (init?.method === 'POST') {
        const body: Record<string, string> = {};
        if (init.body instanceof URLSearchParams) init.body.forEach((v, k) => (body[k] = v));
        posts.push({ path: u.pathname, body });
        if (u.pathname.endsWith('/adimages'))
          return new Response(JSON.stringify({ images: { 'a.jpg': { hash: 'HASH1' } } }));
        return new Response(JSON.stringify({ id: `ext_${++id}` }));
      }
      return new Response(JSON.stringify({ data: [] }));
    });
    return { f, posts };
  }

  it('cria todos os objectos em PAUSED, por ordem, e não duplica ao repetir', async () => {
    const { f, posts } = fakeGraph();
    const a = new MetaAdsAdapter(
      new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any }),
    );
    const store = memStore();
    const r = await a.publishPaused(ctx, store);
    expect(r.objects.map((o) => o.objectType)).toEqual(['CAMPAIGN', 'ADSET', 'IMAGE', 'CREATIVE', 'AD']);
    const camp = posts.find((p) => p.path.endsWith('/campaigns'))!;
    expect(camp.body.status).toBe('PAUSED');
    expect(camp.body.objective).toBe('OUTCOME_ENGAGEMENT');
    expect(camp.body.name).toContain('[pm2-v1]');
    const adset = posts.find((p) => p.path.endsWith('/adsets'))!;
    expect(adset.body.status).toBe('PAUSED');
    expect(adset.body.destination_type).toBe('WHATSAPP');
    expect(adset.body.lifetime_budget).toBe('948500');
    expect(JSON.parse(adset.body.targeting).geo_locations).toEqual({ countries: ['AO'] });
    expect(posts.find((p) => p.path.endsWith('/ads'))!.body.status).toBe('PAUSED');
    const before = posts.length;
    await a.publishPaused(ctx, store);
    expect(posts.length).toBe(before); // idempotente
  });

  it('reconcilia por tag após perda de resposta', async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (!init?.method || init.method === 'GET') {
        if (u.pathname.endsWith('/campaigns'))
          return new Response(JSON.stringify({ data: [{ id: 'existing_camp', name: 'x [pm2-v1]' }] }));
        return new Response(JSON.stringify({ data: [] }));
      }
      if (u.pathname.endsWith('/adimages'))
        return new Response(JSON.stringify({ images: { a: { hash: 'H' } } }));
      if (u.pathname.endsWith('/campaigns')) throw new Error('should not create campaign again');
      return new Response(JSON.stringify({ id: 'new' }));
    });
    const a = new MetaAdsAdapter(
      new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any }),
    );
    const store = memStore();
    const r = await a.publishPaused(ctx, store);
    expect(r.objects[0].externalId).toBe('existing_camp');
  });
});

describe('MockMetaAdapter', () => {
  it('falha parcial com timeout → retoma e reconcilia sem duplicar', async () => {
    const m = new MockMetaAdapter({ failAt: 'ADSET', kind: 'TIMEOUT_UNKNOWN', times: 1 });
    const store = memStore();
    await expect(m.publishPaused(ctx, store)).rejects.toMatchObject({ kind: 'TIMEOUT_UNKNOWN' });
    expect(store.rows.size).toBe(1);
    const r = await m.publishPaused(ctx, store);
    expect(r.objects).toHaveLength(5);
    expect(m.calls).toContain('reconcile:ADSET');
    expect(m.calls.filter((c) => c === 'create:CAMPAIGN')).toHaveLength(1);
  });
  it('outros fornecedores indisponíveis não simulam sucesso', async () => {
    const g = new UnavailableAdapter('GOOGLE');
    await expect(g.publishPaused()).rejects.toThrow(/NÃO DISPONÍVEL/);
    expect((await g.validate())[0].blocking).toBe(true);
  });
});

describe('MetaAdsAdapter — conformidade com a documentação oficial (verificada 2026-12-02)', () => {
  function capture(responses: (u: URL, init?: RequestInit) => any) {
    const posts: { path: string; body: Record<string, string> }[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (init?.method === 'POST') {
        const body: Record<string, string> = {};
        if (init.body instanceof URLSearchParams) init.body.forEach((v, k) => (body[k] = v));
        posts.push({ path: u.pathname, body });
      }
      return new Response(JSON.stringify(responses(u, init)));
    });
    return { f, posts };
  }
  const base = (u: URL, init?: RequestInit) => {
    if (init?.method === 'POST' && u.pathname.endsWith('/adimages')) return { images: { a: { hash: 'H' } } };
    if (init?.method === 'POST' && u.pathname.endsWith('/advideos')) return { id: 'vid1' };
    if (init?.method === 'POST') return { id: 'x' + Math.random().toString(36).slice(2, 6) };
    if (u.pathname.endsWith('/vid1')) return { picture: 'https://scontent.example/thumb.jpg' };
    return { data: [] };
  };

  it('click-to-WhatsApp: link oficial sem telefone, CTA WHATSAPP_MESSAGE e promoted_object com page_id + whatsapp_phone_number', async () => {
    const { f, posts } = capture(base);
    const a = new MetaAdsAdapter(
      new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any }),
    );
    await a.publishPaused(ctx, memStore());
    const adset = posts.find((p) => p.path.endsWith('/adsets'))!;
    expect(JSON.parse(adset.body.promoted_object)).toEqual({
      page_id: 'page_1',
      whatsapp_phone_number: '244923000000',
    });
    const creative = JSON.parse(posts.find((p) => p.path.endsWith('/adcreatives'))!.body.object_story_spec);
    expect(creative.link_data.link).toBe('https://api.whatsapp.com/send');
    expect(creative.link_data.call_to_action).toEqual({
      type: 'WHATSAPP_MESSAGE',
      value: { app_destination: 'WHATSAPP' },
    });
    expect(creative.instagram_user_id).toBe('ig_1');
  });

  it('categoria especial: CREDIT própria e special_ad_category_country=[AO]; sem categoria não envia país', async () => {
    const { f, posts } = capture(base);
    const a = new MetaAdsAdapter(
      new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any }),
    );
    await a.publishPaused({ ...ctx, campaignVersionId: 'v-credit', regulated: 'CREDIT' }, memStore());
    const camp = posts.find((p) => p.path.endsWith('/campaigns'))!;
    expect(JSON.parse(camp.body.special_ad_categories)).toEqual(['CREDIT']);
    expect(JSON.parse(camp.body.special_ad_category_country)).toEqual(['AO']);
    posts.length = 0;
    await a.publishPaused({ ...ctx, campaignVersionId: 'v-none' }, memStore());
    expect(
      posts.find((p) => p.path.endsWith('/campaigns'))!.body.special_ad_category_country,
    ).toBeUndefined();
  });

  it('vídeo: criativo inclui image_url (miniatura) com video_id, como no exemplo oficial', async () => {
    const { f, posts } = capture(base);
    const a = new MetaAdsAdapter(
      new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any }),
    );
    await a.publishPaused(
      {
        ...ctx,
        campaignVersionId: 'v-video',
        format: 'VIDEO',
        media: { type: 'VIDEO', bytes: async () => Buffer.alloc(16), filename: 'v.mp4', mime: 'video/mp4' },
      },
      memStore(),
    );
    const spec = JSON.parse(posts.find((p) => p.path.endsWith('/adcreatives'))!.body.object_story_spec);
    expect(spec.video_data).toMatchObject({
      video_id: 'vid1',
      image_url: 'https://scontent.example/thumb.jpg',
    });
  });

  it('validação recusa moeda não suportada (AOA) e conta não activa', async () => {
    const f = vi.fn(async (url: string) => {
      const u = new URL(url);
      if (u.pathname.endsWith('/act_123'))
        return new Response(JSON.stringify({ account_status: 2, currency: 'AOA' }));
      return new Response(JSON.stringify({ id: 'page_1' }));
    });
    const a = new MetaAdsAdapter(
      new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any }),
    );
    const issues = await a.validate({ ...ctx, accountCurrency: 'AOA' });
    expect(issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['CURRENCY_UNSUPPORTED', 'ACCOUNT_STATUS']),
    );
  });

  it('Insights: gasto convertido com o offset oficial (USD cêntimos, JPY unidades) e paginação por cursor', async () => {
    let calls = 0;
    const f = vi.fn(async (url: string) => {
      const u = new URL(url);
      calls++;
      if (!u.searchParams.get('after'))
        return new Response(
          JSON.stringify({
            data: [
              {
                date_start: '2027-01-10',
                spend: '9.98',
                account_currency: 'USD',
                impressions: '100',
                actions: [{ action_type: 'lead', value: '2' }],
              },
            ],
            paging: { cursors: { after: 'C2' }, next: 'https://next' },
          }),
        );
      return new Response(
        JSON.stringify({
          data: [{ date_start: '2027-01-11', spend: '1554', account_currency: 'JPY' }],
          paging: { cursors: { after: 'C3' } },
        }),
      );
    });
    const a = new MetaAdsAdapter(
      new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any }),
    );
    const rows = await a.fetchInsights(
      [{ objectType: 'CAMPAIGN', externalId: 'c1', idempotencyKey: 'k' }],
      '2027-01-10',
      '2027-01-11',
    );
    expect(rows.map((r) => r.spendMinor)).toEqual([998, 1554]);
    expect(rows[0].leads).toBe(2);
    expect(calls).toBe(2);
  });
  it('META_BUSINESS_MANAGER_ID: descobre contas próprias + de clientes do Business Manager, sem duplicados', async () => {
    const paths: string[] = [];
    const acc = (id: string) => ({
      id,
      name: id,
      currency: 'USD',
      timezone_name: 'Africa/Luanda',
      account_status: 1,
    });
    const f = vi.fn(async (url: string) => {
      const u = new URL(url);
      paths.push(u.pathname);
      if (u.pathname.endsWith('/owned_ad_accounts'))
        return new Response(JSON.stringify({ data: [acc('act_1'), acc('act_2')] }));
      if (u.pathname.endsWith('/client_ad_accounts'))
        return new Response(JSON.stringify({ data: [acc('act_2'), acc('act_3')] }));
      return new Response(JSON.stringify({ data: [acc('act_me')] }));
    });
    const g = new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any });
    const withBm = await new MetaAdsAdapter(g, { businessId: '987' }).discoverAccounts();
    expect(withBm.map((x) => x.externalId)).toEqual(['act_1', 'act_2', 'act_3']);
    expect(paths).toEqual(['/v99.0/987/owned_ad_accounts', '/v99.0/987/client_ad_accounts']);
    paths.length = 0;
    const noBm = await new MetaAdsAdapter(g).discoverAccounts();
    expect(noBm.map((x) => x.externalId)).toEqual(['act_me']);
    expect(paths).toEqual(['/v99.0/me/adaccounts']);
  });

  it('META_CAMPAIGN_DEFAULT_STATUS: estado inicial configurado é aplicado e só PAUSED é aceite', async () => {
    const posts: { path: string; body: Record<string, string> }[] = [];
    let id = 0;
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (init?.method === 'POST') {
        const body: Record<string, string> = {};
        if (init.body instanceof URLSearchParams) init.body.forEach((v, k) => (body[k] = v));
        posts.push({ path: u.pathname, body });
        if (u.pathname.endsWith('/adimages'))
          return new Response(JSON.stringify({ images: { 'a.jpg': { hash: 'H' } } }));
        return new Response(JSON.stringify({ id: `x_${++id}` }));
      }
      return new Response(JSON.stringify({ data: [] }));
    });
    const a = new MetaAdsAdapter(
      new GraphClient({ version: 'v99.0', accessToken: 't', fetchImpl: f as any }),
      {
        initialStatus: 'PAUSED',
      },
    );
    await a.publishPaused(ctx, memStore());
    const created = posts.filter((p) => /\/(campaigns|adsets|ads)$/.test(p.path));
    expect(created).toHaveLength(3);
    expect(created.every((p) => p.body.status === 'PAUSED')).toBe(true);
    expect(posts.some((p) => p.body.status === 'ACTIVE')).toBe(false);
  });
});

describe('publicações existentes da Página (só leitura)', () => {
  it('obtém o token de Página e lista publicações, marcando as não elegíveis', async () => {
    const calls: string[] = [];
    const f = vi.fn(async (url: string) => {
      calls.push(url);
      const body = url.includes('/published_posts')
        ? {
            data: [
              {
                id: '111_1',
                message: 'Olá',
                full_picture: 'https://x/y.jpg',
                is_eligible_for_promotion: true,
              },
              { id: '111_2', is_eligible_for_promotion: false },
            ],
          }
        : { access_token: 'PAGE_TOKEN', id: '111' };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    const posts = await listPagePosts(
      { version: 'v99.0', userAccessToken: 'USER', fetchImpl: f as any },
      '111',
    );
    expect(posts).toEqual([
      expect.objectContaining({ id: '111_1', message: 'Olá', imageUrl: 'https://x/y.jpg', eligible: true }),
      expect.objectContaining({ id: '111_2', message: null, eligible: false }),
    ]);
    expect(calls[0]).toContain('/111?');
    expect(calls[1]).toContain('/111/published_posts');
    // Apenas pedidos GET: a publicação original nunca é alterada.
    for (const c of f.mock.calls) expect((c as any[])[1]?.method ?? 'GET').toBe('GET');
  });
  it('publicações DEMO claramente marcadas', () => {
    expect(demoPagePosts('demo_page').every((p) => p.demo && p.id.startsWith('demo_page_'))).toBe(true);
  });
});
