import { createHash } from 'crypto';
import { META_CAPABILITIES, ProviderCapabilities } from '@pm2/contracts';
import {
  AdPlatformAdapter,
  DiscoveredAdAccount,
  ExternalObjectRecord,
  ExternalObjectStore,
  ExternalStatus,
  InsightRow,
  PublishContext,
  PublishResult,
  ValidationIssue,
} from '../adapters/types';
import { IntegrationError } from '../http';

/**
 * ADAPTER MOCK da Meta — testes/demonstração. Nunca contacta a Meta, nunca activa anúncios reais.
 * IDs determinísticos prefixados "mock_"; métricas marcadas como mock.
 */
export interface MockFailurePlan {
  failAt?: ExternalObjectRecord['objectType'];
  kind?: 'RETRYABLE' | 'PERMANENT' | 'TIMEOUT_UNKNOWN';
  times?: number;
}

export class MockMetaAdapter implements AdPlatformAdapter {
  readonly provider = 'META' as const;
  readonly mode = 'mock' as const;
  public calls: string[] = [];
  /** Simula objectos criados no "lado remoto" (para testar reconciliação após timeout). */
  public remote = new Map<string, string>();
  public status: ExternalStatus['normalized'] = 'IN_REVIEW';
  /** false = nunca houve veiculação (ex.: rejeitado em análise): sem métricas. */
  public delivered = true;
  /** Último dia (AAAA-MM-DD) com veiculação simulada (ex.: data do cancelamento). */
  public deliveryUntil: string | null = null;
  /** Simula falha da leitura de métricas (ex.: API indisponível). */
  public failInsights = false;

  constructor(public failure: MockFailurePlan = {}) {}

  capabilities(): ProviderCapabilities {
    return META_CAPABILITIES;
  }

  async validate(ctx: PublishContext): Promise<ValidationIssue[]> {
    const issues: ValidationIssue[] = [];
    if (ctx.destination === 'WHATSAPP' && !ctx.whatsappNumber)
      issues.push({ code: 'NO_WA', message: 'Número WhatsApp Business em falta', blocking: true });
    if (ctx.destination === 'WEBSITE' && !ctx.destinationUrl)
      issues.push({ code: 'NO_URL', message: 'URL de destino em falta', blocking: true });
    return issues;
  }

  async estimate() {
    return null;
  }

  private id(type: string, key: string) {
    return `mock_${type.toLowerCase()}_${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
  }

  async publishPaused(ctx: PublishContext, store: ExternalObjectStore): Promise<PublishResult> {
    const types: ExternalObjectRecord['objectType'][] = ['CAMPAIGN', 'ADSET'];
    if (ctx.format !== 'EXISTING_POST') types.push(ctx.media?.type === 'VIDEO' ? 'VIDEO' : 'IMAGE');
    types.push('CREATIVE', 'AD');
    const out: ExternalObjectRecord[] = [];
    for (const t of types) {
      const key = `META:${ctx.campaignVersionId}:${t}`;
      const existing = await store.find(key);
      if (existing) {
        out.push(existing);
        continue;
      }
      const remoteId = this.remote.get(key);
      if (remoteId) {
        const rec = { objectType: t, externalId: remoteId, idempotencyKey: key };
        await store.save({
          ...rec,
          configuredStatus: 'PAUSED',
          requestPayload: { reconciled: true, mock: true },
        });
        this.calls.push(`reconcile:${t}`);
        out.push(rec);
        continue;
      }
      if (this.failure.failAt === t && (this.failure.times ?? 1) > 0) {
        this.failure.times = (this.failure.times ?? 1) - 1;
        if (this.failure.kind === 'TIMEOUT_UNKNOWN') {
          // O objecto foi criado remotamente mas a resposta perdeu-se.
          this.remote.set(key, this.id(t, key));
        }
        throw new IntegrationError(`Mock: falha simulada em ${t}`, this.failure.kind ?? 'RETRYABLE', 'META');
      }
      const externalId = this.id(t, key);
      this.remote.set(key, externalId);
      this.calls.push(`create:${t}`);
      const rec = { objectType: t, externalId, idempotencyKey: key };
      await store.save({
        ...rec,
        configuredStatus: 'PAUSED',
        requestPayload: { mock: true, status: 'PAUSED' },
      });
      out.push(rec);
    }
    return { objects: out, mock: true };
  }

  async activate(objects: ExternalObjectRecord[]) {
    this.calls.push(`activate:${objects.length}`);
  }
  async pause(objects: ExternalObjectRecord[]) {
    this.calls.push(`pause:${objects.length}`);
  }
  async getStatus(): Promise<ExternalStatus> {
    return { normalized: this.status, effectiveStatus: `MOCK_${this.status}` };
  }
  async fetchInsights(objects: ExternalObjectRecord[], since: string, until: string): Promise<InsightRow[]> {
    if (this.failInsights) throw new IntegrationError('Mock: insights indisponíveis', 'RETRYABLE', 'META');
    const camp = objects.find((o) => o.objectType === 'CAMPAIGN');
    if (!camp || !this.delivered) return [];
    if (this.deliveryUntil && this.deliveryUntil < until) until = this.deliveryUntil;
    const rows: InsightRow[] = [];
    for (
      let d = new Date(since + 'T00:00:00Z');
      d.toISOString().slice(0, 10) <= until;
      d = new Date(d.getTime() + 86400000)
    ) {
      const seed = parseInt(
        createHash('sha256')
          .update(camp.externalId + d.toISOString())
          .digest('hex')
          .slice(0, 6),
        16,
      );
      rows.push({
        externalObjectId: camp.externalId,
        date: d.toISOString().slice(0, 10),
        currency: 'USD',
        spendMinor: 300 + (seed % 300), // cêntimos de USD (a moeda Kz não é suportada pela Meta)
        impressions: 1000 + (seed % 4000),
        reach: 800 + (seed % 3000),
        clicks: 10 + (seed % 90),
        leads: 0,
        conversations: seed % 12,
        attributionWindow: 'default',
      });
    }
    return rows;
  }
  async discoverAccounts(): Promise<DiscoveredAdAccount[]> {
    return [
      {
        externalId: 'act_mock_000001',
        name: 'Conta MOCK (sem veiculação)',
        currency: 'USD', // como na realidade: a Meta não suporta contas em AOA
        timezone: 'Africa/Luanda',
        status: '1',
      },
    ];
  }
}
