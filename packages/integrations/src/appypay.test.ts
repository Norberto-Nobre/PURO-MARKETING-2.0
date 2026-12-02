import { describe, expect, it, vi } from 'vitest';
import {
  AppyPayClient,
  FakePaymentProvider,
  MemoryFakeChargeStore,
  appyPayOutcome,
  extractWebhookIdentifiers,
  generateMerchantTransactionId,
  generateReferenceNumber,
  luandaLocalDateTime,
  normalizeProviderStatus,
  sanitizeChargeDescription,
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

  it('createCharge GPO: payload conforme doc. oficial (amount number, paymentInfo.phoneNumber, description sem especiais)', async () => {
    let sent: any;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === cfg.tokenUrl) return json(200, { access_token: 't', expires_in: '3599' });
      expect(url).toBe('https://api.example.test/v2.0/charges');
      expect((init!.headers as any).Authorization).toBe('Bearer t');
      expect((init!.headers as any).Accept).toBe('application/json');
      sent = JSON.parse(init!.body as string);
      // resposta oficial de aceitação: status "Success" com code 101 = aceite para processamento
      return json(200, {
        id: '50625c7f-894b-410b-9ee8-6ef958a534d9',
        responseStatus: {
          successful: true,
          status: 'Success',
          code: 101,
          message: 'The request has been accepted for processing.',
          source: 'GPO',
        },
      });
    });
    const c = new AppyPayClient(cfg, fetchMock as any);
    const r = await c.createCharge({
      merchantTransactionId: 'PMABC123456789X',
      amountMinor: 1090775,
      currency: 'AOA',
      method: 'GPO',
      description: 'PM2.0 campanha #1 — Kz',
      phoneNumber: '+244 923 000 000',
    });
    expect(sent).toEqual({
      amount: 10907.75,
      currency: 'AOA',
      description: 'PM2 0 campanha 1 Kz',
      merchantTransactionId: 'PMABC123456789X',
      paymentMethod: 'GPO_KEY_X',
      paymentInfo: { phoneNumber: '923000000' },
    });
    expect(typeof sent.amount).toBe('number');
    expect(r.status).toBe('PENDING'); // aceite ≠ pago
    expect(r.providerChargeId).toBe('50625c7f-894b-410b-9ee8-6ef958a534d9');
  });

  it('createCharge REF: exige referenceNumber e dueDate gerados pelo comerciante', async () => {
    let sent: any;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === cfg.tokenUrl) return json(200, { access_token: 't', expires_in: 3600 });
      sent = JSON.parse(init!.body as string);
      return json(200, {
        id: 'r1',
        responseStatus: {
          successful: true,
          status: 'Success',
          code: 101,
          source: 'REF',
          reference: { referenceNumber: '123456789', dueDate: '2026-12-31T23:59:59', entity: '00123' },
        },
      });
    });
    const c = new AppyPayClient(cfg, fetchMock as any);
    await expect(
      c.createCharge({
        merchantTransactionId: 'PMREF1',
        amountMinor: 500000,
        currency: 'AOA',
        method: 'REF',
        description: 'x',
      }),
    ).rejects.toThrow(/referenceNumber/);
    const r = await c.createCharge({
      merchantTransactionId: 'PMREF1',
      amountMinor: 500000,
      currency: 'AOA',
      method: 'REF',
      description: 'Fatura',
      reference: { number: '123456789', dueDate: '2026-12-31T23:59:59' },
    });
    expect(sent.paymentInfo).toEqual({ referenceNumber: '123456789', dueDate: '2026-12-31T23:59:59' });
    expect(sent.amount).toBe(5000);
    expect(r.reference).toMatchObject({ entity: '00123', number: '123456789' });
    expect(r.status).toBe('PENDING');
  });

  it('merchantTransactionId inválido (>15 ou não alfanumérico) é recusado antes do envio', async () => {
    const c = new AppyPayClient(cfg, vi.fn() as any);
    await expect(
      c.createCharge({
        merchantTransactionId: 'PEDIDO_12345',
        amountMinor: 100,
        currency: 'AOA',
        method: 'GPO',
        description: 'x',
        phoneNumber: '923000000',
      }),
    ).rejects.toThrow(/merchantTransactionId/);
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

  it('timeout, 5xx e 409 (merchantTransactionId já existe) = estado desconhecido (nunca repetir sem reconciliar)', async () => {
    for (const behaviour of ['throw', 500, 409] as const) {
      const fetchMock = vi.fn(async (url: string) => {
        if (url === cfg.tokenUrl) return json(200, { access_token: 't', expires_in: 3600 });
        if (behaviour === 'throw') throw new Error('aborted');
        return json(behaviour, {});
      });
      const c = new AppyPayClient(cfg, fetchMock as any);
      await expect(
        c.createCharge({
          merchantTransactionId: 'X',
          amountMinor: 100,
          currency: 'AOA',
          method: 'GPO',
          description: 'x',
          phoneNumber: '923000000',
        }),
      ).rejects.toMatchObject({ kind: 'TIMEOUT_UNKNOWN' });
    }
  });

  it('getCharge só por id da cobrança; payload oficial de pagamento (code 100) → SUCCEEDED; 404 → UNKNOWN', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === cfg.tokenUrl) return json(200, { access_token: 't', expires_in: 3600 });
      if (url.endsWith('/ch_404')) return json(404, {});
      expect(url).toBe('https://api.example.test/v2.0/charges/56985af8');
      return json(200, {
        id: '56985af8',
        merchantTransactionId: 'PM030000000301',
        amount: 100,
        reference: { referenceNumber: '123456789', dueDate: '2026-12-31T23:59:59', entity: '00348' },
        responseStatus: {
          successful: true,
          status: 'Success',
          code: 100,
          message: 'Obrigado! O seu pagamento foi registado com Sucesso.',
          source: 'REF',
        },
      });
    });
    const c = new AppyPayClient(cfg, fetchMock as any);
    const r = await c.getCharge({ providerChargeId: '56985af8', merchantTransactionId: 'PM030000000301' });
    expect(r.status).toBe('SUCCEEDED');
    expect(r.amountMinor).toBe(10000);
    expect(r.merchantTransactionId).toBe('PM030000000301');
    expect(r.reference?.entity).toBe('00348');
    expect((await c.getCharge({ providerChargeId: 'ch_404', merchantTransactionId: 'M' })).status).toBe(
      'UNKNOWN',
    );
    await expect(c.getCharge({ providerChargeId: '', merchantTransactionId: 'M' })).rejects.toThrow(
      /id da cobrança/,
    );
  });

  it('classificação oficial: 100 pago, 101 aceite (pendente), successful=false falha; "Success" sem código NÃO credita', () => {
    expect(appyPayOutcome({ successful: true, status: 'Success', code: 100 }).status).toBe('SUCCEEDED');
    expect(appyPayOutcome({ successful: true, status: 'Success', code: 101 }).status).toBe('PENDING');
    expect(appyPayOutcome({ successful: false, status: 'Failed', code: 907 }).status).toBe('FAILED');
    expect(appyPayOutcome({ successful: false, status: 'Expired' }).status).toBe('EXPIRED');
    expect(appyPayOutcome({ status: 'Success' }).status).toBe('UNKNOWN');
    expect(appyPayOutcome({ successful: true, status: 'Success', code: '100' }).status).toBe('SUCCEEDED');
    expect(appyPayOutcome(undefined).status).toBe('UNKNOWN');
    expect(normalizeProviderStatus('weird')).toBe('UNKNOWN');
  });

  it('UMM sem documentação oficial → nunca activado, mesmo com chave', () => {
    const c = new AppyPayClient({ ...cfg, methodKeys: { GPO: 'G', REF: 'R', UMM: 'U' } }, vi.fn() as any);
    expect(c.enabledMethods()).toEqual(['GPO', 'REF']);
  });

  it('referência REF de 9 dígitos, descrição sem especiais e data local de Luanda', () => {
    expect(generateReferenceNumber()).toMatch(/^[1-9]\d{8}$/);
    expect(sanitizeChargeDescription('Pagamento #12 — ação!')).toBe('Pagamento 12 acao');
    expect(luandaLocalDateTime(new Date('2026-12-31T22:59:59Z'))).toBe('2026-12-31T23:59:59');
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
