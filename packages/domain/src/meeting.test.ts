import { describe, expect, it } from 'vitest';
import { ANGOLA_DEFAULT_GEO_MODE, buildAudiencePayload, TemplateData } from './audience';
import { RESULT_METRIC } from './audience-performance';
import { associationNeedsReview, effectiveTemplateSlug } from './business-association';
import { parseRateScaled } from './fx';
import { autoPlacements, pickPage } from './publication';

const tpl = (over: Partial<TemplateData> = {}): TemplateData => ({
  slug: 'pastelaria',
  name: 'Pastelaria',
  objectives: ['MESSAGES'],
  recommendedObjective: 'MESSAGES',
  geoMode: 'COUNTRY',
  regulated: 'NONE',
  ...over,
});
const profile = { province: 'Huíla', latitude: null, longitude: null };

describe('motor de públicos — localização automática', () => {
  it('Angola (todo o país) por defeito, motor v2', () => {
    const a = buildAudiencePayload({
      template: tpl(),
      templateVersionId: 'v1',
      objective: 'MESSAGES',
      profile,
    });
    expect(ANGOLA_DEFAULT_GEO_MODE).toBe('COUNTRY');
    expect(a.geo).toEqual({ mode: 'COUNTRY', country: 'AO' });
    expect(a.strategy).toBe('BROAD_COUNTRY');
    expect(a.engineVersion).toBe(2);
    expect(a.requiresSpecialReview).toBe(false);
  });
  it('sem modelo: Angola e revisão humana obrigatória', () => {
    const a = buildAudiencePayload({
      template: null,
      templateVersionId: null,
      objective: 'MESSAGES',
      profile,
    });
    expect(a.geo.mode).toBe('COUNTRY');
    expect(a.templateSlug).toBe('outro');
    expect(a.requiresSpecialReview).toBe(true);
  });
  it('ignora qualquer segmentação enviada pelo cliente', () => {
    const a = buildAudiencePayload({
      template: tpl(),
      templateVersionId: 'v1',
      objective: 'MESSAGES',
      profile,
      geoMode: 'NEARBY',
      geoProvince: 'Luanda',
      geoRadiusKm: 2,
    } as any);
    expect(a.geo).toEqual({ mode: 'COUNTRY', country: 'AO' });
  });
  it('modo provincial definido pelo admin usa a localização comercial do perfil', () => {
    const a = buildAudiencePayload({
      template: tpl({ geoMode: 'PROVINCE' }),
      templateVersionId: 'v2',
      objective: 'MESSAGES',
      profile,
    });
    expect(a.geo).toEqual({ mode: 'PROVINCE', country: 'AO', province: 'Huíla' });
  });
  it('mantém as regras das categorias especiais', () => {
    const a = buildAudiencePayload({
      template: tpl({ geoMode: 'NEARBY', geoRadiusKm: 5, regulated: 'HOUSING' }),
      templateVersionId: 'v1',
      objective: 'MESSAGES',
      profile: { province: 'Luanda', latitude: -8.8, longitude: 13.2 },
    });
    expect(a.geo.radiusKm).toBe(25);
    expect(a.requiresSpecialReview).toBe(true);
  });
  it('negócio a rever exige revisão especial', () => {
    const a = buildAudiencePayload({
      template: tpl(),
      templateVersionId: 'v1',
      objective: 'MESSAGES',
      profile,
      businessNeedsReview: true,
    });
    expect(a.requiresSpecialReview).toBe(true);
  });
});

describe('negócios associados', () => {
  it('público efectivo: tipo escolhido, ou o associado em "Outro"', () => {
    expect(effectiveTemplateSlug({ businessTypeSlug: 'barbearia' })).toBe('barbearia');
    expect(effectiveTemplateSlug({ businessTypeSlug: 'outro', suggestedTypeSlug: 'supermercado' })).toBe(
      'supermercado',
    );
    expect(effectiveTemplateSlug({ businessTypeSlug: 'outro', suggestedTypeSlug: null })).toBeNull();
  });
  it('revisão humana só quando incerta, rejeitada ou sem público', () => {
    expect(associationNeedsReview('AUTO_ASSOCIATED', 'x')).toBe(false);
    expect(associationNeedsReview('CONFIRMED', 'x')).toBe(false);
    expect(associationNeedsReview('PENDING_REVIEW', 'x')).toBe(true);
    expect(associationNeedsReview('REJECTED', 'x')).toBe(true);
    expect(associationNeedsReview('CONFIRMED', null)).toBe(true);
  });
});

describe('posicionamento e identidade automáticos', () => {
  const assets = [
    { id: 'p1', type: 'FB_PAGE', externalId: '111' },
    { id: 'p2', type: 'FB_PAGE', externalId: '222' },
  ];
  it('Instagram só com conta IG autorizada', () => {
    expect(autoPlacements(assets)).toEqual(['FACEBOOK']);
    expect(autoPlacements([...assets, { id: 'i', type: 'IG_ACCOUNT', externalId: '9' }])).toEqual([
      'FACEBOOK',
      'INSTAGRAM',
    ]);
  });
  it('usa a Página escolhida pelo cliente', () => {
    expect(pickPage(assets, 'p2')?.externalId).toBe('222');
    expect(pickPage(assets, null)?.externalId).toBe('111');
  });
});

describe('taxa de câmbio de recurso', () => {
  it('converte sem vírgula flutuante (AOA por USD × 1e6)', () => {
    expect(parseRateScaled('950')).toBe(950_000_000n);
    expect(parseRateScaled('950.25')).toBe(950_250_000n);
    expect(parseRateScaled('0.000001')).toBe(1n);
  });
  it('rejeita valores inválidos', () => {
    for (const v of ['0', '-1', '9,5', 'abc', '1.1234567']) expect(() => parseRateScaled(v)).toThrow();
  });
});

describe('desempenho dos públicos', () => {
  it('métrica de resultado por objectivo; conversões não inventadas', () => {
    expect(RESULT_METRIC.MESSAGES).toBe('conversations');
    expect(RESULT_METRIC.LEADS).toBe('leads');
    expect(RESULT_METRIC.SALES).toBeNull();
  });
});
