import { describe, expect, it, vi } from 'vitest';
import {
  AppyPayClient,
  FakePaymentProvider,
  MemoryFakeChargeStore,
  extractWebhookIdentifiers,
  generateMerchantTransactionId,
  normalizeProviderStatus,
  verifyCallbackToken,
} from './appypay';
import { IntegrationError, sanitize } from './http';

const cfg = {
  environment: 'sandbox' as const,
  clientId: 'cid',
  clientSecret: 'csecret',
  tokenUrl: 'https://login.example.test/token',
  resource: 'res-sandbox',
  baseUrl: 'https://api.example.test',
  methodKeys: { GPO: 'GPO_KEY_X', REF: 'REF_KEY_Y' },
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('AppyPayClient (contrato, fetch simulado)', () => {
  it('fail closed: configuração incompleta ou sem HTTPS', () => {
    expect(() => new AppyPayClient({ ...cfg, clientSecret: '' })).toThrow(IntegrationError);
    expect(() => new AppyPayClient({ ...cfg, baseUrl: 'http://api.example.test' })).toThrow(/HTTPS/);
  });

  it('token client_credentials com resource, cache e renovação partilhada', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === cfg.tokenUrl) {
        const body = new URLSearchParams(init!.body as URLSearchParams);
        expect(body.get('grant_type')).toBe('client_credentials');
        expect(body.get('resource')).toBe('res-sandbox');
        return json(200, { access_token: 'tok1', expires_in: 3600 });
      }
      throw new Error('unexpected');
    });
    let now = 1_000_000;
    const c = new AppyPayClient(cfg, fetchMock as any, () => now);
    const [a, b] = await Promise.all([c.getAccessToken(), c.getAccessToken()]);
    expect(a).toBe('tok1');
    expect(b).toBe('tok1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now += 3600_000 - 30_000; // dentro da margem de 60 s → renova
    await c.getAccessToken();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('createCharge envia payload GPO com montante em Kz e telefone normalizado', async () => {
    let sent: any;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === cfg.tokenUrl) return json(200, { access_token: 't', expires_in: 3600 });
      expect(url).toBe('https://api.example.test/v2.0/charges');
      expect((init!.headers as any).Authorization).toBe('Bearer t');
      sent = JSON.parse(init!.body as string);
      return json(200, {
        id: 'ch_1',
        merchantTransactionId: sent.merchantTransactionId,
        responseStatus: { status: 'Pending', successful: true },
      });
    });
    const c = new AppyPayClient(cfg, fetchMock as any);
    const r = await c.createCharge({
      merchantTransactionId: 'PMABC',
      amountMinor: 948500,
      currency: 'AOA',
      method: 'GPO',
      description: 'Teste',
      phoneNumber: '+244 923 000 000',
    });
    expect(sent).toMatchObject({
      amount: '9485.00',
      currency: 'AOA',
      paymentMethod: 'GPO_KEY_X',
      paymentInfo: { phoneNumber: '923000000' },
    });
    expect(r.status).toBe('PENDING');
    expect(r.providerChargeId).toBe('ch_1');
  });

  it('método não activado e telefone em falta são recusados', async () => {
    const c = new AppyPayClient(cfg, vi.fn() as any);
    await expect(
      c.createCharge({
        merchantTransactionId: 'X',
        amountMinor: 100,
        currency: 'AOA',
        method: 'UMM',
        description: 'x',
        phoneNumber: '923000000',
      }),
    ).rejects.toThrow(/não activado/);
    await expect(
      c.createCharge({
        merchantTransactionId: 'X',
        amountMinor: 100,
        currency: 'AOA',
        method: 'GPO',
        description: 'x',
      }),
    ).rejects.toThrow(/telefone/);
  });

  it('timeout na criação = estado desconhecido (nunca repetir sem reconciliar)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === cfg.tokenUrl) return json(200, { access_token: 't', expires_in: 3600 });
      throw new Error('aborted');
    });
    const c = new AppyPayClient(cfg, fetchMock as any);
    await expect(
      c.createCharge({
        merchantTransactionId: 'X',
        amountMinor: 100,
        currency: 'AOA',
        method: 'REF',
        description: 'x',
      }),
    ).rejects.toMatchObject({ kind: 'TIMEOUT_UNKNOWN' });
  });

  it('getCharge: referência REF e 404 → UNKNOWN', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === cfg.tokenUrl) return json(200, { access_token: 't', expires_in: 3600 });
      if (url.endsWith('/ch_404')) return json(404, {});
      return json(200, {
        id: 'ch_2',
        amount: 1000,
        currency: 'AOA',
        responseStatus: {
          status: 'Success',
          reference: { entity: '12345', referenceNumber: '987654321', dueDate: '2027-01-02T00:00:00Z' },
        },
      });
    });
    const c = new AppyPayClient(cfg, fetchMock as any);
    const r = await c.getCharge({ providerChargeId: 'ch_2', merchantTransactionId: 'M' });
    expect(r.status).toBe('SUCCEEDED');
    expect(r.amountMinor).toBe(100000);
    expect(r.reference?.entity).toBe('12345');
    expect((await c.getCharge({ providerChargeId: 'ch_404', merchantTransactionId: 'M' })).status).toBe(
      'UNKNOWN',
    );
  });

  it('normalização de estados: desconhecido nunca é sucesso', () => {
    expect(normalizeProviderStatus('Success')).toBe('SUCCEEDED');
    expect(normalizeProviderStatus('pending')).toBe('PENDING');
    expect(normalizeProviderStatus('Expired')).toBe('EXPIRED');
    expect(normalizeProviderStatus('weird')).toBe('UNKNOWN');
    expect(normalizeProviderStatus(undefined)).toBe('UNKNOWN');
  });

  it('merchantTransactionId com 15 caracteres alfanuméricos', () => {
    const id = generateMerchantTransactionId();
    expect(id).toMatch(/^[A-Z0-9]{15}$/);
  });
});

describe('webhook AppyPay', () => {
  it('extrai identificadores e chave de deduplicação estável', () => {
    const raw = JSON.stringify({
      id: 'ch_1',
      merchantTransactionId: 'PM1',
      responseStatus: { status: 'Success' },
    });
    const a = extractWebhookIdentifiers(JSON.parse(raw), raw);
    const b = extractWebhookIdentifiers(JSON.parse(raw), Buffer.from(raw));
    expect(a).toMatchObject({
      providerChargeId: 'ch_1',
      merchantTransactionId: 'PM1',
      reportedStatus: 'Success',
    });
    expect(a.dedupeKey).toBe(b.dedupeKey);
  });
  it('ignora identificadores malformados', () => {
    const r = extractWebhookIdentifiers({ id: { $gt: '' }, merchantTransactionId: 'x'.repeat(500) }, '{}');
    expect(r.providerChargeId).toBeUndefined();
    expect(r.merchantTransactionId).toBeUndefined();
  });
  it('token de callback em tempo constante', () => {
    expect(verifyCallbackToken(undefined, undefined)).toBe(true);
    expect(verifyCallbackToken('s3cret', 's3cret')).toBe(true);
    expect(verifyCallbackToken('s3cret', 'nope')).toBe(false);
    expect(verifyCallbackToken('s3cret', undefined)).toBe(false);
  });
});

describe('FakePaymentProvider', () => {
  it('recusa produção', () => {
    expect(() => new FakePaymentProvider(new MemoryFakeChargeStore(), { appEnv: 'production' })).toThrow();
    expect(() => new FakePaymentProvider(new MemoryFakeChargeStore(), { appEnv: 'staging' })).toThrow();
  });
  it('simula ciclo pendente → sucesso', async () => {
    const p = new FakePaymentProvider(new MemoryFakeChargeStore(), { appEnv: 'test' });
    const c = await p.createCharge({
      merchantTransactionId: 'PM1',
      amountMinor: 100,
      currency: 'AOA',
      method: 'GPO',
      description: 'x',
      phoneNumber: '923000000',
    });
    expect(
      (await p.getCharge({ providerChargeId: c.providerChargeId, merchantTransactionId: 'PM1' })).status,
    ).toBe('PENDING');
    await p.simulate(c.providerChargeId!, 'SUCCEEDED');
    expect(
      (await p.getCharge({ providerChargeId: c.providerChargeId, merchantTransactionId: 'PM1' })).status,
    ).toBe('SUCCEEDED');
  });
});

describe('sanitize', () => {
  it('redige segredos e mascara telefones', () => {
    expect(
      sanitize({ access_token: 'abc', nested: { client_secret: 'x', phoneNumber: '923456789' }, ok: 1 }),
    ).toEqual({
      access_token: '[redacted]',
      nested: { client_secret: '[redacted]', phoneNumber: '923***789' },
      ok: 1,
    });
  });
});
