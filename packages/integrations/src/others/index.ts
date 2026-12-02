import { PROVIDER_CAPABILITIES, Provider, Objective } from '@pm2/contracts';
import { AdPlatformAdapter, AdapterUnavailableError } from '../adapters/types';

/**
 * Adapters Google Ads/YouTube, TikTok e LinkedIn: interface normalizada pronta, desligados por feature flag até
 * existirem credenciais, aprovações e homologação. Nenhuma chamada é simulada como sucesso.
 */
export const OTHER_PROVIDER_CONFIG: Record<
  Exclude<Provider, 'META'>,
  { env: string[]; docs: string; requirements: string[]; objectiveMap: Partial<Record<Objective, string>> }
> = {
  GOOGLE: {
    env: [
      'GOOGLE_ADS_DEVELOPER_TOKEN',
      'GOOGLE_ADS_CLIENT_ID',
      'GOOGLE_ADS_CLIENT_SECRET',
      'GOOGLE_ADS_REFRESH_TOKEN',
      'GOOGLE_ADS_LOGIN_CUSTOMER_ID',
    ],
    docs: 'https://developers.google.com/google-ads/api/docs/start',
    requirements: [
      'Conta Manager (MCC) da Puro Marketing',
      'Developer token com Basic/Standard access',
      'Uma conta Google Ads por anunciante (obrigatório)',
      'OAuth com âmbito adwords',
    ],
    objectiveMap: {
      TRAFFIC: 'SEARCH (palavras-chave) / PERFORMANCE_MAX',
      AWARENESS: 'VIDEO / DISPLAY',
      VIDEO_VIEWS: 'VIDEO (YouTube)',
      LEADS: 'SEARCH + lead form asset',
    },
  },
  TIKTOK: {
    env: ['TIKTOK_APP_ID', 'TIKTOK_APP_SECRET', 'TIKTOK_BUSINESS_CENTER_ID'],
    docs: 'https://business-api.tiktok.com/',
    requirements: [
      'App aprovada na TikTok API for Business',
      'Business Center',
      'Confirmar elegibilidade de anunciantes e segmentação em Angola',
    ],
    objectiveMap: {
      AWARENESS: 'REACH',
      TRAFFIC: 'TRAFFIC',
      VIDEO_VIEWS: 'VIDEO_VIEWS',
      LEADS: 'LEAD_GENERATION',
    },
  },
  LINKEDIN: {
    env: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
    docs: 'https://learn.microsoft.com/linkedin/marketing/',
    requirements: [
      'Acesso à Advertising API aprovado',
      'Scopes rw_ads/r_ads_reporting',
      'Autorização de página e conta de anúncios',
    ],
    objectiveMap: {
      AWARENESS: 'BRAND_AWARENESS',
      TRAFFIC: 'WEBSITE_VISITS',
      LEADS: 'LEAD_GENERATION',
      VIDEO_VIEWS: 'VIDEO_VIEWS',
    },
  },
};

export class UnavailableAdapter implements AdPlatformAdapter {
  readonly mode = 'unavailable' as const;
  constructor(readonly provider: Exclude<Provider, 'META'>) {}
  capabilities() {
    return PROVIDER_CAPABILITIES[this.provider];
  }
  private fail(): never {
    throw new AdapterUnavailableError(
      this.provider,
      'NÃO DISPONÍVEL — credenciais/aprovação/homologação em falta',
    );
  }
  async validate() {
    return [{ code: 'NOT_AVAILABLE', message: `${this.provider} ainda não está disponível`, blocking: true }];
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
