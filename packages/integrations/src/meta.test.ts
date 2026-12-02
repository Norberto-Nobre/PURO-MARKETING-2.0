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
