import { describe, expect, it } from 'vitest';
import {
  businessProfileSchema,
  BUSINESS_CATALOG,
  searchBusinessTypes,
  suggestForOther,
  isCompatible,
  canTransition,
  assertTransition,
  CampaignStatuses,
  CampaignTransitions,
} from './index';

describe('catálogo de negócios', () => {
  it('tem pelo menos 50 tipos com slugs únicos', () => {
    expect(BUSINESS_CATALOG.length).toBeGreaterThanOrEqual(50);
    expect(new Set(BUSINESS_CATALOG.map((t) => t.slug)).size).toBe(BUSINESS_CATALOG.length);
  });
  it('objectivo recomendado está entre os compatíveis', () => {
    for (const t of BUSINESS_CATALOG) expect(t.objectives).toContain(t.recommendedObjective);
  });
  it('pesquisa sem acentos e por alias', () => {
    expect(searchBusinessTypes('optica')[0].slug).toBe('optica');
    expect(searchBusinessTypes('cabeleireiro')[0].slug).toBe('salao-beleza');
    expect(searchBusinessTypes('xyzxyz')).toHaveLength(0);
  });
  it('categorias reguladas marcadas', () => {
    expect(BUSINESS_CATALOG.find((t) => t.slug === 'imobiliaria')!.regulated).toBe('HOUSING');
    expect(BUSINESS_CATALOG.find((t) => t.slug === 'clinica')!.regulated).toBe('HEALTH');
  });
  it('sugestão para Outro', () => {
    expect(suggestForOther('vendemos sapatos de couro')?.slug).toBe('calcado');
    expect(suggestForOther('zzzz qqqq')).toBeUndefined();
  });
});

describe('capacidades', () => {
  it('Meta: mensagens via WhatsApp compatível; Google não disponível', () => {
    expect(isCompatible('META', 'MESSAGES', 'WHATSAPP', 'IMAGE')).toBe(true);
    expect(isCompatible('META', 'AWARENESS', 'WHATSAPP', 'IMAGE')).toBe(false);
    expect(isCompatible('GOOGLE', 'TRAFFIC', 'WEBSITE', 'IMAGE')).toBe(false);
  });
});

describe('máquina de estados', () => {
  it('pagamento não leva directamente a publicação', () => {
    expect(canTransition('AGUARDANDO_PAGAMENTO', 'APROVADA', 'SYSTEM')).toBe(false);
    expect(canTransition('AGUARDANDO_APROVACAO', 'EM_PUBLICACAO', 'WORKER')).toBe(false);
  });
  it('só admin aprova', () => {
    expect(canTransition('AGUARDANDO_APROVACAO', 'APROVADA', 'ADMIN')).toBe(true);
    expect(canTransition('AGUARDANDO_APROVACAO', 'APROVADA', 'CLIENT')).toBe(false);
    expect(() => assertTransition('RASCUNHO', 'ACTIVA', 'CLIENT')).toThrow();
  });
  it('todos os estados estão mapeados', () => {
    for (const s of CampaignStatuses) expect(CampaignTransitions[s]).toBeDefined();
  });
});

describe('validação de telefone angolano', () => {
  const base = { tradeName: 'X Lda', businessTypeSlug: 'cafe', province: 'Luanda' as const };
  it.each(['923 000 000', '923000000', '+244 923 000 000', '244923000000', '+244-923-000-000'])(
    'aceita %s',
    (p) => {
      expect(businessProfileSchema.safeParse({ ...base, whatsappNumber: p }).success).toBe(true);
    },
  );
  it.each(['823000000', '92300000', '+351 912 345 678', 'abc'])('rejeita %s', (p) => {
    expect(businessProfileSchema.safeParse({ ...base, whatsappNumber: p }).success).toBe(false);
  });
});
