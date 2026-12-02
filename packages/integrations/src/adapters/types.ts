import {
  Destination,
  GeoMode,
  Objective,
  Provider,
  ProviderCapabilities,
  RegulatedCategory,
  AdFormat,
} from '@pm2/contracts';

export type AdapterMode = 'real' | 'mock' | 'unavailable';

export interface PublishContext {
  campaignId: string;
  campaignVersionId: string;
  /** Tag única incluída nos nomes dos objectos externos para reconciliação após falhas parciais. */
  tag: string;
  adAccountExternalId: string;
  accountCurrency: string;
  objective: Objective;
  destination: Destination;
  format: AdFormat;
  placements: string[];
  name: string;
  primaryText: string;
  headline?: string;
  callToAction?: string;
  destinationUrl?: string;
  whatsappNumber?: string;
  pageId?: string;
  instagramAccountId?: string;
  existingPostId?: string;
  media?: { type: 'IMAGE' | 'VIDEO'; bytes: () => Promise<Buffer>; filename: string; mime: string };
  /** Orçamento total na moeda da conta, em unidades mínimas. */
  lifetimeBudgetMinor: number;
  startTime: Date;
  endTime: Date;
  geo: {
    mode: GeoMode;
    country: 'AO';
    province?: string | null;
    latitude?: number;
    longitude?: number;
    radiusKm?: number | null;
  };
  regulated: RegulatedCategory;
  scheduleMode: 'AUTO' | 'BUSINESS_HOURS' | 'CUSTOM';
}

export interface ExternalObjectRecord {
  objectType: 'CAMPAIGN' | 'ADSET' | 'IMAGE' | 'VIDEO' | 'CREATIVE' | 'AD';
  externalId: string;
  idempotencyKey: string;
}

/** Persistência dos objectos criados — cada passo é gravado antes do seguinte (sem duplicação em retries). */
export interface ExternalObjectStore {
  find(idempotencyKey: string): Promise<ExternalObjectRecord | null>;
  save(rec: ExternalObjectRecord & { requestPayload?: unknown; configuredStatus?: string }): Promise<void>;
}

export interface ValidationIssue {
  code: string;
  message: string;
  blocking: boolean;
}

export interface PublishResult {
  objects: ExternalObjectRecord[];
  mock: boolean;
}

export interface ExternalStatus {
  /** Estado normalizado para a máquina interna. */
  normalized:
    'IN_REVIEW' | 'ACTIVE' | 'PAUSED' | 'REJECTED' | 'COMPLETED' | 'ERROR' | 'SCHEDULED' | 'UNKNOWN';
  effectiveStatus?: string;
  reviewFeedback?: unknown;
  issues?: unknown;
}

export interface InsightRow {
  externalObjectId: string;
  date: string;
  currency: string;
  spendMinor: number;
  impressions: number;
  reach: number;
  clicks: number;
  leads: number;
  conversations: number;
  attributionWindow: string;
}

export interface DiscoveredAdAccount {
  externalId: string;
  name: string;
  currency: string;
  timezone?: string;
  status: string;
  capabilities?: unknown;
  billing?: unknown;
}

export interface DiscoveredAsset {
  type: 'FB_PAGE' | 'IG_ACCOUNT' | 'WA_NUMBER';
  externalId: string;
  name: string;
  permissions?: string[];
}

export interface AdPlatformAdapter {
  readonly provider: Provider;
  readonly mode: AdapterMode;
  capabilities(): ProviderCapabilities;
  validate(ctx: PublishContext): Promise<ValidationIssue[]>;
  /** Estimativa real da plataforma, ou null quando indisponível (nunca fabricada). */
  estimate(ctx: PublishContext): Promise<{ min: number; max: number; source: string } | null>;
  publishPaused(ctx: PublishContext, store: ExternalObjectStore): Promise<PublishResult>;
  activate(objects: ExternalObjectRecord[]): Promise<void>;
  pause(objects: ExternalObjectRecord[]): Promise<void>;
  getStatus(objects: ExternalObjectRecord[]): Promise<ExternalStatus>;
  fetchInsights(objects: ExternalObjectRecord[], since: string, until: string): Promise<InsightRow[]>;
  discoverAccounts(): Promise<DiscoveredAdAccount[]>;
}

export class AdapterUnavailableError extends Error {
  constructor(
    public readonly provider: Provider,
    reason: string,
  ) {
    super(`${provider}: ${reason}`);
    this.name = 'AdapterUnavailableError';
  }
}
