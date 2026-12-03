import { Objective } from '@pm2/contracts';
import { PrismaClient, n } from '@pm2/database';

/**
 * Métrica de resultado por objectivo. Só se comparam públicos dentro do MESMO objectivo, plataforma e moeda —
 * custos por resultado de objectivos diferentes não são comparáveis.
 * SALES: conversões ainda não são recolhidas → resultado indisponível (nunca estimado).
 */
export const RESULT_METRIC: Record<Objective, 'conversations' | 'leads' | 'clicks' | 'impressions' | null> = {
  MESSAGES: 'conversations',
  LEADS: 'leads',
  TRAFFIC: 'clicks',
  AWARENESS: 'impressions',
  VIDEO_VIEWS: 'impressions',
  SALES: null,
  APP_PROMOTION: null,
};

export interface AudiencePerformanceRow {
  templateSlug: string;
  templateName: string | null;
  niche: string | null;
  templateVersionId: string | null;
  modelVersion: number | null;
  engineVersion: number | null;
  objective: string;
  provider: string;
  currency: string;
  campaigns: number;
  investedAoaMinor: number;
  spendMinor: number;
  impressions: number;
  reach: number;
  clicks: number;
  conversations: number;
  leads: number;
  conversions: null;
  resultMetric: string | null;
  results: number | null;
  /** Custo por resultado na moeda da plataforma (unidades mínimas); AWARENESS/VIDEO_VIEWS → custo por 1000 impressões. */
  costPerResultMinor: number | null;
  timeline: { week: string; spendMinor: number; results: number | null }[];
  isTestData: boolean;
}

function weekStart(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (x.getUTCDay() + 6) % 7; // segunda-feira = 0
  x.setUTCDate(x.getUTCDate() - dow);
  return x.toISOString().slice(0, 10);
}

/**
 * Desempenho por público (modelo + versão), objectivo, plataforma e moeda, a partir de métricas reais
 * (metrics_daily). Dados de teste/mock só entram com includeTestData e ficam assinalados.
 * Apenas leitura: nunca altera segmentação de campanhas (as versões submetidas mantêm o público congelado).
 */
export async function audiencePerformance(
  db: PrismaClient,
  f: {
    from?: string;
    to?: string;
    objective?: string;
    provider?: string;
    templateSlug?: string;
    includeTestData?: boolean;
  },
): Promise<{ rows: AudiencePerformanceRow[]; excludedTestRows: number }> {
  const dateFilter = {
    ...(f.from ? { gte: new Date(f.from + 'T00:00:00Z') } : {}),
    ...(f.to ? { lte: new Date(f.to + 'T00:00:00Z') } : {}),
  };
  const where = {
    ...(Object.keys(dateFilter).length ? { date: dateFilter } : {}),
    ...(f.provider ? { provider: f.provider } : {}),
  };
  const [metrics, excludedTestRows] = await Promise.all([
    db.metricsDaily.findMany({ where: { ...where, ...(f.includeTestData ? {} : { isMock: false }) } }),
    f.includeTestData ? Promise.resolve(0) : db.metricsDaily.count({ where: { ...where, isMock: true } }),
  ]);
  const campaignIds = [...new Set(metrics.map((m) => m.campaignId))];
  const campaigns = await db.campaign.findMany({
    where: { id: { in: campaignIds } },
    select: { id: true, provider: true, approvedVersionId: true, submittedVersionId: true },
  });
  const versionIds = campaigns
    .map((c) => c.approvedVersionId ?? c.submittedVersionId)
    .filter(Boolean) as string[];
  const versions = await db.campaignVersion.findMany({
    where: { id: { in: versionIds } },
    select: { id: true, audiencePayload: true, mediaMinor: true, data: true },
  });
  const tplVersionIds = [
    ...new Set(versions.map((v) => (v.audiencePayload as any)?.templateVersionId).filter(Boolean)),
  ] as string[];
  const [tplVersions, templates] = await Promise.all([
    db.audienceTemplateVersion.findMany({
      where: { id: { in: tplVersionIds } },
      select: { id: true, version: true },
    }),
    db.audienceTemplate.findMany({ select: { slug: true, name: true, category: true } }),
  ]);

  const byCampaign = new Map(
    campaigns.map((c) => {
      const v = versions.find((x) => x.id === (c.approvedVersionId ?? c.submittedVersionId));
      return [c.id, { c, v, a: (v?.audiencePayload ?? null) as any }];
    }),
  );
  const groups = new Map<
    string,
    AudiencePerformanceRow & { _campaigns: Set<string>; _weeks: Map<string, any> }
  >();
  for (const m of metrics) {
    const info = byCampaign.get(m.campaignId);
    if (!info?.a) continue; // sem público congelado → não atribuível
    const objective = String(info.a.objective ?? (info.v?.data as any)?.objective ?? '');
    if (f.objective && objective !== f.objective) continue;
    const slug = String(info.a.templateSlug ?? 'outro');
    if (f.templateSlug && slug !== f.templateSlug) continue;
    const key = [slug, info.a.templateVersionId ?? '-', objective, m.provider, m.currency, m.isMock].join(
      '|',
    );
    let g = groups.get(key);
    if (!g) {
      const t = templates.find((x) => x.slug === slug);
      const metric = RESULT_METRIC[objective as Objective] ?? null;
      g = {
        templateSlug: slug,
        templateName: t?.name ?? null,
        niche: t?.category ?? null,
        templateVersionId: info.a.templateVersionId ?? null,
        modelVersion: tplVersions.find((x) => x.id === info.a.templateVersionId)?.version ?? null,
        engineVersion: info.a.engineVersion ?? null,
        objective,
        provider: m.provider,
        currency: m.currency,
        campaigns: 0,
        investedAoaMinor: 0,
        spendMinor: 0,
        impressions: 0,
        reach: 0,
        clicks: 0,
        conversations: 0,
        leads: 0,
        conversions: null,
        resultMetric: metric,
        results: metric ? 0 : null,
        costPerResultMinor: null,
        timeline: [],
        isTestData: m.isMock,
        _campaigns: new Set(),
        _weeks: new Map(),
      };
      groups.set(key, g);
    }
    if (!g._campaigns.has(m.campaignId)) {
      g._campaigns.add(m.campaignId);
      g.investedAoaMinor += info.v?.mediaMinor ? n(info.v.mediaMinor) : 0;
    }
    const row = {
      spendMinor: n(m.spendMinor),
      impressions: n(m.impressions),
      reach: n(m.reach),
      clicks: n(m.clicks),
      conversations: m.conversations,
      leads: m.leads,
    };
    g.spendMinor += row.spendMinor;
    g.impressions += row.impressions;
    g.reach += row.reach;
    g.clicks += row.clicks;
    g.conversations += row.conversations;
    g.leads += row.leads;
    const r = g.resultMetric ? (row as any)[g.resultMetric] : null;
    if (r != null) g.results = (g.results ?? 0) + r;
    const wk = weekStart(m.date);
    const w = g._weeks.get(wk) ?? { week: wk, spendMinor: 0, results: g.resultMetric ? 0 : null };
    w.spendMinor += row.spendMinor;
    if (r != null) w.results += r;
    g._weeks.set(wk, w);
  }
  const rows = [...groups.values()].map(({ _campaigns, _weeks, ...g }) => {
    const per1000 = g.resultMetric === 'impressions';
    const cpr =
      g.results && g.results > 0
        ? Math.round(per1000 ? (g.spendMinor * 1000) / g.results : g.spendMinor / g.results)
        : null;
    return {
      ...g,
      campaigns: _campaigns.size,
      costPerResultMinor: cpr,
      timeline: [..._weeks.values()].sort((a, b) => a.week.localeCompare(b.week)),
    };
  });
  rows.sort(
    (a, b) =>
      a.objective.localeCompare(b.objective) ||
      a.provider.localeCompare(b.provider) ||
      (a.costPerResultMinor ?? Infinity) - (b.costPerResultMinor ?? Infinity),
  );
  return { rows, excludedTestRows };
}
