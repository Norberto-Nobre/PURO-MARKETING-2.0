import { GeoMode, Objective, RegulatedCategory } from '@pm2/contracts';

/**
 * PM Audience Engine — regras determinísticas e versionadas.
 * O cliente não define segmentação (reunião 00:00–03:51): localização, idade e posicionamentos vêm do modelo de
 * público publicado pelos administradores (Angola, todo o país, por defeito) e do perfil comercial quando o modelo o
 * exigir. O motor traduz para um payload normalizado por fornecedor.
 * Interesses/localidades externas são resolvidos por API oficial na publicação — nunca IDs inventados aqui.
 */
export interface TemplateData {
  slug: string;
  name: string;
  objectives: Objective[];
  recommendedObjective: Objective;
  geoMode: GeoMode;
  geoRadiusKm?: number | null;
  regulated: RegulatedCategory | string;
  providerRules?: Record<string, unknown>;
}

export interface AudiencePayload {
  engineVersion: 2;
  templateSlug: string;
  templateVersionId: string | null;
  objective: Objective;
  geo: {
    mode: GeoMode;
    country: 'AO';
    province?: string | null;
    radiusKm?: number | null;
    latitude?: number;
    longitude?: number;
  };
  ageMin: 18;
  strategy: 'BROAD_GEO' | 'BROAD_COUNTRY';
  regulated: RegulatedCategory;
  requiresSpecialReview: boolean;
  warnings: string[];
  providerRules: Record<string, unknown>;
}

export const ANGOLA_DEFAULT_GEO_MODE: GeoMode = 'COUNTRY';

const REVIEW: RegulatedCategory[] = [
  'HOUSING',
  'EMPLOYMENT',
  'CREDIT',
  'HEALTH',
  'POLITICAL',
  'ALCOHOL',
  'FINANCIAL_PRODUCTS',
];

export function buildAudiencePayload(input: {
  template: TemplateData | null;
  templateVersionId: string | null;
  objective: Objective;
  profile: { province: string; latitude?: number | null; longitude?: number | null };
  businessNeedsReview?: boolean;
}): AudiencePayload {
  const warnings: string[] = [];
  const t = input.template;
  const regulated = ((t?.regulated as RegulatedCategory) ?? 'NONE') as RegulatedCategory;
  // Sem modelo (ou modelo sem modo): Angola inteira. Nenhum valor do cliente entra aqui.
  let mode: GeoMode = t?.geoMode ?? ANGOLA_DEFAULT_GEO_MODE;
  let radiusKm = t?.geoRadiusKm ?? null;
  const hasCoords = input.profile.latitude != null && input.profile.longitude != null;
  if (mode === 'NEARBY' && !hasCoords) {
    warnings.push('Sem coordenadas do negócio: divulgação alargada à província.');
    mode = 'PROVINCE';
    radiusKm = null;
  }
  if (
    regulated === 'HOUSING' ||
    regulated === 'EMPLOYMENT' ||
    regulated === 'CREDIT' ||
    regulated === 'FINANCIAL_PRODUCTS'
  ) {
    // Categorias especiais: raio mínimo e sem segmentação detalhada (políticas de anúncios das plataformas).
    if (mode === 'NEARBY') radiusKm = Math.max(radiusKm ?? 25, 25);
    warnings.push(
      'Categoria especial: segmentação limitada pelas políticas da plataforma; revisão especial obrigatória.',
    );
  }
  if (t && !t.objectives.includes(input.objective))
    warnings.push('Objectivo fora dos recomendados para este tipo de negócio.');
  const geo: AudiencePayload['geo'] = { mode, country: 'AO' };
  if (mode === 'PROVINCE') geo.province = input.profile.province;
  if (mode === 'NEARBY') {
    geo.radiusKm = radiusKm ?? 5;
    geo.latitude = Number(input.profile.latitude);
    geo.longitude = Number(input.profile.longitude);
  }
  return {
    engineVersion: 2,
    templateSlug: t?.slug ?? 'outro',
    templateVersionId: input.templateVersionId,
    objective: input.objective,
    geo,
    ageMin: 18,
    strategy: mode === 'COUNTRY' ? 'BROAD_COUNTRY' : 'BROAD_GEO',
    regulated,
    requiresSpecialReview: REVIEW.includes(regulated) || !!input.businessNeedsReview || !t,
    warnings,
    providerRules: t?.providerRules ?? {},
  };
}
