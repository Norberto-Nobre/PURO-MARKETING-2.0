import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, metaBusinessConfig, publicationAllowed } from './index';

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

  describe('variáveis Meta da Puro Marketing', () => {
    it('vazias: PAUSED por defeito e sem valores inventados', () => {
      const c = loadConfig({
        APP_ENV: 'development',
        META_EXCHANGE_RATE_AOA_PER_USD: '',
        META_CAMPAIGN_DEFAULT_STATUS: '',
        META_BUSINESS_MANAGER_ID: '',
        META_AD_ACCOUNT_ID: '',
        META_PAGE_ID: '',
      });
      expect(metaBusinessConfig(c)).toEqual({
        defaultStatus: 'PAUSED',
        exchangeRateFallback: null,
        businessManagerId: null,
        initialAdAccountId: null,
        officialPageId: null,
      });
    });
    it('aceita valores válidos e normaliza a conta para act_<id>', () => {
      const c = loadConfig({
        APP_ENV: 'development',
        META_EXCHANGE_RATE_AOA_PER_USD: '950.25',
        META_CAMPAIGN_DEFAULT_STATUS: 'paused',
        META_BUSINESS_MANAGER_ID: '123456789',
        META_AD_ACCOUNT_ID: '987654321',
        META_PAGE_ID: '111222333',
      });
      const m = metaBusinessConfig(c);
      expect(m.defaultStatus).toBe('PAUSED');
      expect(m.exchangeRateFallback).toBe('950.25');
      expect(m.initialAdAccountId).toBe('act_987654321');
      expect(m.officialPageId).toBe('111222333');
    });
    it('rejeita ACTIVE como estado inicial (nenhuma configuração contorna a aprovação)', () => {
      expect(() => loadConfig({ APP_ENV: 'development', META_CAMPAIGN_DEFAULT_STATUS: 'ACTIVE' })).toThrow(
        /PAUSED/,
      );
    });
    it('rejeita taxa de câmbio inválida e IDs mal formados', () => {
      expect(() => loadConfig({ APP_ENV: 'development', META_EXCHANGE_RATE_AOA_PER_USD: '0' })).toThrow();
      expect(() => loadConfig({ APP_ENV: 'development', META_EXCHANGE_RATE_AOA_PER_USD: '9,5' })).toThrow();
      expect(() => loadConfig({ APP_ENV: 'development', META_AD_ACCOUNT_ID: 'conta' })).toThrow();
      expect(() => loadConfig({ APP_ENV: 'development', META_PAGE_ID: 'abc' })).toThrow();
    });
  });
});
