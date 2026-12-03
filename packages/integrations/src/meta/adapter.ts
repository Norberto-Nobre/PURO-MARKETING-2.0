import {
  META_CAPABILITIES,
  ProviderCapabilities,
  isMetaSupportedCurrency,
  platformDecimalToUnits,
} from '@pm2/contracts';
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
import { GraphClient } from './graph';
import { mapObjective, normalizeMetaStatus, specialAdCategories } from './mapping';

/**
 * Adapter real da Meta Marketing API.
 * ESTADO: CONFIGURADA MAS NÃO VERIFICADA (sem credenciais nem acesso à Graph API no ambiente de desenvolvimento).
 * Fluxo: campaign → ad set → (imagem/vídeo) → creative → ad, todos em PAUSED, com persistência por passo e
 * reconciliação por tag no nome para evitar duplicados após timeouts.
 */
export class MetaAdsAdapter implements AdPlatformAdapter {
  readonly provider = 'META' as const;
  readonly mode = 'real' as const;

  constructor(
    private readonly graph: GraphClient,
    /**
     * businessId: Business Manager da Puro Marketing (META_BUSINESS_MANAGER_ID) — descoberta das contas próprias e
     * partilhadas. initialStatus: estado dos objectos criados (META_CAMPAIGN_DEFAULT_STATUS) — só PAUSED.
     */
    private readonly opts: { businessId?: string; initialStatus?: 'PAUSED' } = {},
  ) {}

  private get initialStatus(): 'PAUSED' {
    return this.opts.initialStatus ?? 'PAUSED';
  }

  capabilities(): ProviderCapabilities {
    return META_CAPABILITIES;
  }

  private act(ctx: { adAccountExternalId: string }) {
    const id = ctx.adAccountExternalId;
    return id.startsWith('act_') ? id : `act_${id}`;
  }

  async validate(ctx: PublishContext): Promise<ValidationIssue[]> {
    const issues: ValidationIssue[] = [];
    if (!ctx.pageId)
      issues.push({ code: 'NO_PAGE', message: 'Página do Facebook autorizada em falta', blocking: true });
    if (ctx.placements.includes('INSTAGRAM') && !ctx.instagramAccountId)
      issues.push({
        code: 'NO_IG',
        message: 'Conta profissional de Instagram não autorizada',
        blocking: true,
      });
    if (ctx.destination === 'WHATSAPP' && !ctx.whatsappNumber)
      issues.push({ code: 'NO_WA', message: 'Número WhatsApp Business em falta', blocking: true });
    if (ctx.destination === 'WEBSITE' && !ctx.destinationUrl)
      issues.push({ code: 'NO_URL', message: 'URL de destino em falta', blocking: true });
    if (ctx.format !== 'EXISTING_POST' && !ctx.media)
      issues.push({ code: 'NO_MEDIA', message: 'Criativo em falta', blocking: true });
    // Leitura da conta: estado, moeda e capacidade de pagamento.
    try {
      const acc = await this.graph.request('GET', this.act(ctx), {
        fields: 'account_status,currency,disable_reason,funding_source',
      });
      if (!isMetaSupportedCurrency(String(acc.currency ?? '')))
        issues.push({
          code: 'CURRENCY_UNSUPPORTED',
          message: `Moeda ${acc.currency} não suportada pela Marketing API`,
          blocking: true,
        });
      if (acc.account_status !== 1)
        issues.push({
          code: 'ACCOUNT_STATUS',
          message: `Conta publicitária não activa (account_status=${acc.account_status})`,
          blocking: true,
        });
      if (acc.currency !== ctx.accountCurrency)
        issues.push({
          code: 'CURRENCY_MISMATCH',
          message: `Moeda da conta ${acc.currency} difere da registada ${ctx.accountCurrency}`,
          blocking: true,
        });
    } catch (e) {
      issues.push({
        code: 'ACCOUNT_READ_FAILED',
        message: e instanceof Error ? e.message : 'Falha ao ler conta',
        blocking: true,
      });
    }
    if (ctx.pageId) {
      try {
        await this.graph.request('GET', ctx.pageId, { fields: 'id,name' });
      } catch {
        issues.push({
          code: 'PAGE_ACCESS',
          message: 'Sem acesso à Página pelo System User (partilhe a Página com o Business Portfolio)',
          blocking: true,
        });
      }
    }
    return issues;
  }

  async estimate(): Promise<null> {
    // A estimativa de alcance (reachestimate/delivery_estimate) só é exposta quando validada para a conta. Até lá: indisponível.
    return null;
  }

  private async step<T extends ExternalObjectRecord['objectType']>(
    store: ExternalObjectStore,
    objectType: T,
    key: string,
    create: () => Promise<{ id: string; payload: unknown }>,
    reconcile?: () => Promise<string | null>,
  ): Promise<ExternalObjectRecord> {
    const existing = await store.find(key);
    if (existing) return existing;
    const found = reconcile ? await reconcile() : null;
    if (found) {
      const rec = { objectType, externalId: found, idempotencyKey: key };
      await store.save({ ...rec, configuredStatus: 'PAUSED', requestPayload: { reconciled: true } });
      return rec;
    }
    const { id, payload } = await create();
    const rec = { objectType, externalId: id, idempotencyKey: key };
    await store.save({ ...rec, configuredStatus: 'PAUSED', requestPayload: payload });
    return rec;
  }

  private async findByTag(edge: string, ctx: PublishContext, tag: string): Promise<string | null> {
    const r = await this.graph.request('GET', `${this.act(ctx)}/${edge}`, {
      fields: 'id,name',
      filtering: [{ field: 'name', operator: 'CONTAIN', value: tag }],
      limit: 5,
    });
    return r?.data?.[0]?.id ?? null;
  }

  private async resolveTargeting(ctx: PublishContext): Promise<Record<string, unknown>> {
    const publisher_platforms = ctx.placements.map((p) => p.toLowerCase());
    const base: Record<string, unknown> = { age_min: 18, publisher_platforms };
    if (ctx.geo.mode === 'NEARBY' && ctx.geo.latitude !== undefined && ctx.geo.longitude !== undefined) {
      return {
        ...base,
        geo_locations: {
          custom_locations: [
            {
              latitude: ctx.geo.latitude,
              longitude: ctx.geo.longitude,
              radius: ctx.geo.radiusKm ?? 5,
              distance_unit: 'kilometer',
            },
          ],
        },
      };
    }
    if (ctx.geo.mode === 'PROVINCE' && ctx.geo.province) {
      // A chave da região é resolvida pela Targeting Search API — nunca IDs inventados.
      const r = await this.graph.request('GET', 'search', {
        type: 'adgeolocation',
        location_types: ['region'],
        q: ctx.geo.province,
        country_code: 'AO',
      });
      const key = r?.data?.find((x: any) => x.country_code === 'AO')?.key;
      if (!key)
        throw new IntegrationError(
          `Meta: região "${ctx.geo.province}" não encontrada na Targeting Search API`,
          'VALIDATION',
          'META',
        );
      return { ...base, geo_locations: { regions: [{ key }] } };
    }
    return { ...base, geo_locations: { countries: ['AO'] } };
  }

  async publishPaused(ctx: PublishContext, store: ExternalObjectStore): Promise<PublishResult> {
    const spec = mapObjective(ctx.objective, ctx.destination);
    const act = this.act(ctx);
    const k = (t: string) => `META:${ctx.campaignVersionId}:${t}`;
    const nm = (t: string) => `${ctx.name.slice(0, 60)} · ${t} [${ctx.tag}]`;

    const campaign = await this.step(
      store,
      'CAMPAIGN',
      k('CAMPAIGN'),
      async () => {
        const payload = {
          name: nm('Campanha'),
          objective: spec.objective,
          status: this.initialStatus,
          buying_type: 'AUCTION',
          special_ad_categories: specialAdCategories(ctx.regulated),
          // País das categorias especiais (campo special_ad_category_country, doc. oficial da campanha).
          ...(specialAdCategories(ctx.regulated).length ? { special_ad_category_country: ['AO'] } : {}),
          is_adset_budget_sharing_enabled: false,
        };
        const r = await this.graph.request('POST', `${act}/campaigns`, payload);
        return { id: r.id, payload };
      },
      () => this.findByTag('campaigns', ctx, ctx.tag),
    );

    const targeting = await this.resolveTargeting(ctx);
    const adset = await this.step(
      store,
      'ADSET',
      k('ADSET'),
      async () => {
        const payload: Record<string, unknown> = {
          name: nm('Conjunto'),
          campaign_id: campaign.externalId,
          status: this.initialStatus,
          lifetime_budget: String(ctx.lifetimeBudgetMinor),
          start_time: ctx.startTime.toISOString(),
          end_time: ctx.endTime.toISOString(),
          billing_event: spec.billingEvent,
          optimization_goal: spec.optimizationGoal,
          bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
          targeting,
          promoted_object: ctx.pageId
            ? {
                page_id: ctx.pageId,
                // click-to-WhatsApp: page_id obrigatório; whatsapp_phone_number associado (doc. CTWA).
                ...(spec.destinationType === 'WHATSAPP' && ctx.whatsappNumber
                  ? { whatsapp_phone_number: ctx.whatsappNumber.replace(/\D/g, '') }
                  : {}),
              }
            : undefined,
        };
        if (spec.destinationType) payload.destination_type = spec.destinationType;
        const r = await this.graph.request('POST', `${act}/adsets`, payload);
        return { id: r.id, payload };
      },
      () => this.findByTag('adsets', ctx, ctx.tag),
    );

    let creativeSpec: Record<string, unknown>;
    let media: ExternalObjectRecord | undefined;
    if (ctx.format === 'EXISTING_POST' && ctx.existingPostId) {
      creativeSpec = { object_story_id: ctx.existingPostId };
    } else {
      if (!ctx.media) throw new IntegrationError('Meta: criativo em falta', 'VALIDATION', 'META');
      const m = ctx.media;
      if (m.type === 'IMAGE') {
        media = await this.step(store, 'IMAGE', k('IMAGE'), async () => {
          const r = await this.graph.upload(`${act}/adimages`, 'filename', {
            bytes: await m.bytes(),
            filename: m.filename,
            mime: m.mime,
          });
          const first = Object.values(r.images ?? {})[0] as any;
          if (!first?.hash)
            throw new IntegrationError('Meta: upload de imagem sem hash', 'PERMANENT', 'META');
          return { id: first.hash, payload: { filename: m.filename } };
        });
      } else {
        media = await this.step(store, 'VIDEO', k('VIDEO'), async () => {
          const r = await this.graph.upload(
            `${act}/advideos`,
            'source',
            { bytes: await m.bytes(), filename: m.filename, mime: m.mime },
            { name: nm('Vídeo') },
          );
          return { id: r.id, payload: { filename: m.filename } };
        });
      }
      const cta = spec.cta
        ? {
            type: spec.cta,
            value:
              ctx.destination === 'WHATSAPP'
                ? { app_destination: 'WHATSAPP' }
                : ctx.destinationUrl
                  ? { link: ctx.destinationUrl }
                  : undefined,
          }
        : undefined;
      // Link indicado no guia oficial click-to-WhatsApp; o número vem do promoted_object/Página.
      const link = ctx.destination === 'WHATSAPP' ? 'https://api.whatsapp.com/send' : ctx.destinationUrl;
      const story: Record<string, unknown> = { page_id: ctx.pageId };
      if (ctx.instagramAccountId) story.instagram_user_id = ctx.instagramAccountId;
      if (m.type === 'IMAGE')
        story.link_data = {
          image_hash: media.externalId,
          message: ctx.primaryText,
          name: ctx.headline,
          link,
          call_to_action: cta,
        };
      else {
        // O exemplo oficial de video_data inclui a miniatura (image_url) com o video_id. O campo "picture" do
        // vídeo é usado para a obter — A CONFIRMAR na homologação (docs/HOMOLOGACAO-META.md).
        const v = await this.graph.request('GET', media.externalId, { fields: 'picture' });
        if (!v?.picture)
          throw new IntegrationError(
            'Meta: miniatura do vídeo ainda indisponível (processamento em curso)',
            'RETRYABLE',
            'META',
          );
        story.video_data = {
          video_id: media.externalId,
          image_url: v.picture,
          message: ctx.primaryText,
          title: ctx.headline,
          call_to_action: cta,
        };
      }
      creativeSpec = { object_story_spec: story };
    }

    const creative = await this.step(
      store,
      'CREATIVE',
      k('CREATIVE'),
      async () => {
        const payload = { name: nm('Criativo'), ...creativeSpec };
        const r = await this.graph.request('POST', `${act}/adcreatives`, payload);
        return { id: r.id, payload };
      },
      () => this.findByTag('adcreatives', ctx, ctx.tag),
    );

    const ad = await this.step(
      store,
      'AD',
      k('AD'),
      async () => {
        const payload = {
          name: nm('Anúncio'),
          adset_id: adset.externalId,
          creative: { creative_id: creative.externalId },
          status: this.initialStatus,
        };
        const r = await this.graph.request('POST', `${act}/ads`, payload);
        return { id: r.id, payload };
      },
      () => this.findByTag('ads', ctx, ctx.tag),
    );

    return { objects: [campaign, adset, ...(media ? [media] : []), creative, ad], mock: false };
  }

  private activatable(objects: ExternalObjectRecord[]) {
    const order = ['CAMPAIGN', 'ADSET', 'AD'];
    return objects
      .filter((o) => order.includes(o.objectType))
      .sort((a, b) => order.indexOf(a.objectType) - order.indexOf(b.objectType));
  }

  async activate(objects: ExternalObjectRecord[]): Promise<void> {
    for (const o of this.activatable(objects).reverse())
      await this.graph.request('POST', o.externalId, { status: 'ACTIVE' }, { retryable: true });
  }

  async pause(objects: ExternalObjectRecord[]): Promise<void> {
    for (const o of this.activatable(objects))
      await this.graph.request('POST', o.externalId, { status: 'PAUSED' }, { retryable: true });
  }

  async getStatus(objects: ExternalObjectRecord[]): Promise<ExternalStatus> {
    const ad = objects.find((o) => o.objectType === 'AD');
    if (!ad) return { normalized: 'UNKNOWN' };
    const r = await this.graph.request('GET', ad.externalId, {
      fields: 'effective_status,configured_status,ad_review_feedback,issues_info',
    });
    return {
      normalized: normalizeMetaStatus(r.effective_status),
      effectiveStatus: r.effective_status,
      reviewFeedback: r.ad_review_feedback,
      issues: r.issues_info,
    };
  }

  /** Percorre todas as páginas (cursor `paging.cursors.after`) com limite de segurança. */
  private async paged(path: string, params: Record<string, unknown>, maxPages = 20): Promise<any[]> {
    const out: any[] = [];
    let after: string | undefined;
    for (let i = 0; i < maxPages; i++) {
      const r = await this.graph.request('GET', path, { ...params, ...(after ? { after } : {}) });
      out.push(...(r?.data ?? []));
      after = r?.paging?.next ? r?.paging?.cursors?.after : undefined;
      if (!after) break;
    }
    return out;
  }

  async fetchInsights(objects: ExternalObjectRecord[], since: string, until: string): Promise<InsightRow[]> {
    const camp = objects.find((o) => o.objectType === 'CAMPAIGN');
    if (!camp) return [];
    const rows = await this.paged(`${camp.externalId}/insights`, {
      fields: 'spend,impressions,reach,clicks,actions,account_currency,date_start',
      time_increment: 1,
      time_range: { since, until },
      limit: 100,
    });
    return rows.map((row: any) => {
      const act = (type: string) => Number(row.actions?.find((a: any) => a.action_type === type)?.value ?? 0);
      return {
        externalObjectId: camp.externalId,
        date: row.date_start,
        currency: row.account_currency,
        // spend vem em decimal na moeda da conta; guardado em unidades da API (offset oficial por moeda).
        spendMinor: platformDecimalToUnits(row.spend ?? 0, String(row.account_currency ?? 'USD')),
        impressions: Number(row.impressions ?? 0),
        reach: Number(row.reach ?? 0),
        clicks: Number(row.clicks ?? 0),
        leads: act('lead'),
        conversations: act('onsite_conversion.messaging_conversation_started_7d'),
        attributionWindow: 'default',
      };
    });
  }

  async discoverAccounts(): Promise<DiscoveredAdAccount[]> {
    const params = {
      fields:
        'id,account_id,name,currency,timezone_name,account_status,disable_reason,spend_cap,amount_spent',
      limit: 200,
    };
    // Com o Business Manager: contas próprias + contas partilhadas por clientes (sem duplicados).
    const edges = this.opts.businessId
      ? [`${this.opts.businessId}/owned_ad_accounts`, `${this.opts.businessId}/client_ad_accounts`]
      : ['me/adaccounts'];
    const seen = new Set<string>();
    const rows: any[] = [];
    for (const e of edges)
      for (const a of await this.paged(e, params))
        if (!seen.has(a.id)) {
          seen.add(a.id);
          rows.push(a);
        }
    return rows.map((a: any) => ({
      externalId: a.id,
      name: a.name,
      currency: a.currency,
      timezone: a.timezone_name,
      status: String(a.account_status),
      billing: {
        spendCap: a.spend_cap ?? null,
        amountSpent: a.amount_spent ?? null,
        disableReason: a.disable_reason ?? null,
      },
    }));
  }
}
