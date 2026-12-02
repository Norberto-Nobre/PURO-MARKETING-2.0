import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, publicationAllowed } from './index';

describe('loadConfig', () => {
  it('development defaults to fake/mock providers and disabled publication', () => {
    const cfg = loadConfig({ APP_ENV: 'development' });
    expect(cfg.paymentProvider).toBe('fake');
    expect(cfg.metaProvider).toBe('mock');
    expect(cfg.AD_PUBLICATION_ENABLED).toBe(false);
    expect(cfg.REAL_PAYMENTS_ENABLED).toBe(false);
    expect(publicationAllowed(cfg, 'META')).toBe(false);
  });

  it('production refuses to boot with weak secrets and fake providers', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        APP_ENV: 'production',
        PAYMENT_PROVIDER_MODE: 'fake',
        AUTH_SECRET: 'x',
      }),
    ).toThrow(ConfigError);
  });

  it('never switches AppyPay to production implicitly', () => {
    expect(() => loadConfig({ APP_ENV: 'development', APPYPAY_ENV: 'production' })).toThrow(
      /REAL_PAYMENTS_ENABLED/,
    );
  });

  it('real payments require full AppyPay configuration', () => {
    try {
      loadConfig({
        APP_ENV: 'staging',
        REAL_PAYMENTS_ENABLED: 'true',
        APPYPAY_ENV: 'production',
        PAYMENT_PROVIDER_MODE: 'appypay',
      });
      expect.fail('should throw');
    } catch (e) {
      expect((e as ConfigError).problems.join()).toContain('APPYPAY_CLIENT_ID');
    }
  });

  it('publication flags with real Meta need Meta config', () => {
    expect(() =>
      loadConfig({ APP_ENV: 'staging', AD_PUBLICATION_ENABLED: 'true', META_PUBLICATION_ENABLED: 'true' }),
    ).toThrow(/Meta/);
  });

  it('validates graph api version format', () => {
    expect(() => loadConfig({ APP_ENV: 'development', META_GRAPH_API_VERSION: '24' })).toThrow(/vNN/);
  });
});
