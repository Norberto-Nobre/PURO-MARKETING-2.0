import path from 'path';
import { AppConfig } from '@pm2/config';
import { META_CAPABILITIES, PaymentMethod, PaymentStatus, Provider } from '@pm2/contracts';
import { PrismaClient } from '@pm2/database';
import {
  AdPlatformAdapter,
  AppyPayClient,
  FakeChargeStore,
  FakePaymentProvider,
  GraphClient,
  MetaAdsAdapter,
  MockMetaAdapter,
  PaymentProvider,
  UnavailableAdapter,
  AdapterUnavailableError,
  IntegrationError,
} from '@pm2/integrations';
import { LocalStorage, S3Storage, StorageDriver } from './storage';
import { AdapterFactory } from './publication';

/** Store do provedor FAKE persistido em platform_settings (apenas development/test/demo). */
export class PrismaFakeChargeStore implements FakeChargeStore {
  constructor(private readonly db: PrismaClient) {}
  async get(id: string) {
    const r = await this.db.platformSetting.findUnique({ where: { key: `fake_charge:${id}` } });
    return (r?.value as any) ?? null;
  }
  async set(
    id: string,
    v: { status: PaymentStatus; amountMinor: number; merchantTransactionId: string; method: PaymentMethod },
  ) {
    await this.db.platformSetting.upsert({
      where: { key: `fake_charge:${id}` },
      update: { value: v as any },
      create: { key: `fake_charge:${id}`, value: v as any },
    });
  }
}

export class UnconfiguredPaymentProvider implements PaymentProvider {
  readonly name = 'APPYPAY' as const;
  constructor(
    readonly environment: 'sandbox' | 'production',
    private readonly missing: string[],
  ) {}
  enabledMethods(): PaymentMethod[] {
    return [];
  }
  async createCharge(): Promise<never> {
    throw new IntegrationError(`AppyPay não configurada: ${this.missing.join(', ')}`, 'PERMANENT', 'APPYPAY');
  }
  async getCharge(): Promise<never> {
    throw new IntegrationError('AppyPay não configurada', 'PERMANENT', 'APPYPAY');
  }
}

export function buildPaymentProvider(cfg: AppConfig, db: PrismaClient): PaymentProvider {
  if (cfg.paymentProvider === 'fake')
    return new FakePaymentProvider(new PrismaFakeChargeStore(db), {
      appEnv: cfg.APP_ENV,
      nodeEnv: cfg.NODE_ENV,
    });
  if (!cfg.appypay.configured) return new UnconfiguredPaymentProvider(cfg.APPYPAY_ENV, cfg.appypay.missing);
  return new AppyPayClient({
    environment: cfg.APPYPAY_ENV,
    clientId: cfg.APPYPAY_CLIENT_ID!,
    clientSecret: cfg.APPYPAY_CLIENT_SECRET!,
    tokenUrl: cfg.APPYPAY_TOKEN_URL!,
    resource: cfg.appypay.resource!,
    baseUrl: cfg.appypay.baseUrl!,
    methodKeys: { GPO: cfg.APPYPAY_GPO_KEY, REF: cfg.APPYPAY_REF_KEY, UMM: cfg.APPYPAY_UMM_KEY },
  });
}

class MetaUnconfiguredAdapter implements AdPlatformAdapter {
  readonly provider = 'META' as const;
  readonly mode = 'unavailable' as const;
  constructor(private readonly missing: string[]) {}
  capabilities() {
    return META_CAPABILITIES;
  }
  private fail(): never {
    throw new AdapterUnavailableError(
      'META',
      `CONFIGURADA MAS INCOMPLETA — falta: ${this.missing.join(', ')}`,
    );
  }
  async validate() {
    return [
      {
        code: 'META_NOT_CONFIGURED',
        message: `Meta não configurada: ${this.missing.join(', ')}`,
        blocking: true,
      },
    ];
  }
  async estimate() {
    return null;
  }
  async publishPaused(): Promise<never> {
    this.fail();
  }
  async activate(): Promise<never> {
    this.fail();
  }
  async pause(): Promise<never> {
    this.fail();
  }
  async getStatus(): Promise<never> {
    this.fail();
  }
  async fetchInsights(): Promise<never> {
    this.fail();
  }
  async discoverAccounts(): Promise<never> {
    this.fail();
  }
}

export function buildAdapterFactory(cfg: AppConfig): AdapterFactory {
  let meta: AdPlatformAdapter;
  if (cfg.metaProvider === 'mock') meta = new MockMetaAdapter();
  else if (cfg.META_SYSTEM_USER_TOKEN && cfg.META_GRAPH_API_VERSION) {
    meta = new MetaAdsAdapter(
      new GraphClient({
        version: cfg.META_GRAPH_API_VERSION,
        accessToken: cfg.META_SYSTEM_USER_TOKEN,
        appSecret: cfg.FB_APP_SECRET,
      }),
      { businessId: cfg.META_BUSINESS_MANAGER_ID, initialStatus: cfg.META_CAMPAIGN_DEFAULT_STATUS },
    );
  } else meta = new MetaUnconfiguredAdapter(cfg.meta.missing);
  const others: Record<string, AdPlatformAdapter> = {
    GOOGLE: new UnavailableAdapter('GOOGLE'),
    TIKTOK: new UnavailableAdapter('TIKTOK'),
    LINKEDIN: new UnavailableAdapter('LINKEDIN'),
  };
  return (provider: string) =>
    provider === 'META'
      ? meta
      : (others[provider as Exclude<Provider, 'META'>] ?? new UnavailableAdapter('GOOGLE'));
}

export function buildStorage(cfg: AppConfig): StorageDriver {
  if (cfg.STORAGE_DRIVER === 's3') {
    return new S3Storage({
      endpoint: cfg.S3_ENDPOINT,
      region: cfg.S3_REGION,
      bucket: cfg.S3_BUCKET!,
      accessKeyId: cfg.S3_ACCESS_KEY_ID!,
      secretAccessKey: cfg.S3_SECRET_ACCESS_KEY!,
    });
  }
  return new LocalStorage(cfg.STORAGE_LOCAL_PATH ?? path.resolve(process.cwd(), '../../storage'));
}
