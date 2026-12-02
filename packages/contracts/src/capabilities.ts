import { AdFormat, Destination, Objective, Provider } from './enums';

export interface ObjectiveCapability {
  objective: Objective;
  destinations: Destination[];
  formats: AdFormat[];
  /** Requisitos adicionais (ex.: pixel, formulário) que o admin deve confirmar antes de publicar. */
  requires?: string[];
}

export interface ProviderCapabilities {
  provider: Provider;
  displayName: string;
  /** Se o fornecedor está ligado no produto (feature flag e homologação). */
  enabledForClients: boolean;
  placements: string[];
  objectives: ObjectiveCapability[];
  minDailyMinor: number;
  notes: string[];
}

/**
 * Capacidades declaradas da Meta para o MVP. Os valores mínimos aqui são limites do PRODUTO (configuráveis por
 * regra de taxa no admin); os mínimos reais da Meta dependem da moeda da conta e são validados antes de publicar.
 */
export const META_CAPABILITIES: ProviderCapabilities = {
  provider: 'META',
  displayName: 'Meta (Facebook, Instagram, WhatsApp como destino)',
  enabledForClients: true,
  placements: ['FACEBOOK', 'INSTAGRAM'],
  objectives: [
    {
      objective: 'MESSAGES',
      destinations: ['WHATSAPP', 'MESSENGER', 'INSTAGRAM_DIRECT'],
      formats: ['IMAGE', 'VIDEO', 'EXISTING_POST'],
    },
    { objective: 'TRAFFIC', destinations: ['WEBSITE'], formats: ['IMAGE', 'VIDEO', 'EXISTING_POST'] },
    { objective: 'AWARENESS', destinations: ['NONE'], formats: ['IMAGE', 'VIDEO', 'EXISTING_POST'] },
    {
      objective: 'LEADS',
      destinations: ['LEAD_FORM'],
      formats: ['IMAGE', 'VIDEO'],
      requires: ['Formulário instantâneo aprovado na Página'],
    },
    {
      objective: 'SALES',
      destinations: ['WEBSITE', 'WHATSAPP'],
      formats: ['IMAGE', 'VIDEO'],
      requires: ['Pixel/conjunto de dados e evento de conversão (para destino website)'],
    },
    { objective: 'VIDEO_VIEWS', destinations: ['NONE'], formats: ['VIDEO', 'EXISTING_POST'] },
    {
      objective: 'APP_PROMOTION',
      destinations: ['APP_STORE'],
      formats: ['IMAGE', 'VIDEO'],
      requires: ['App registada no Meta Developers e loja'],
    },
  ],
  minDailyMinor: 100_000, // 1.000 Kz — limite de produto, revisto contra o mínimo real da conta
  notes: [
    'WhatsApp é destino de conversas (click-to-WhatsApp); posicionamentos dentro do WhatsApp só se a conta/API o suportar.',
    'Criação sempre em PAUSED; activação apenas após aprovação, verificações e feature flag.',
  ],
};

const notAvailable = (provider: Provider, displayName: string, notes: string[]): ProviderCapabilities => ({
  provider,
  displayName,
  enabledForClients: false,
  placements: [],
  objectives: [],
  minDailyMinor: 0,
  notes,
});

export const PROVIDER_CAPABILITIES: Record<Provider, ProviderCapabilities> = {
  META: META_CAPABILITIES,
  GOOGLE: notAvailable('GOOGLE', 'Google Ads / YouTube', [
    'Requer conta Manager (MCC), developer token aprovado e conta distinta por anunciante.',
    'Search usa palavras-chave, não interesses Meta.',
  ]),
  TIKTOK: notAvailable('TIKTOK', 'TikTok', [
    'Requer Business Center, aprovação da app e validação de elegibilidade do mercado angolano.',
  ]),
  LINKEDIN: notAvailable('LINKEDIN', 'LinkedIn', [
    'Requer acesso Advertising API aprovado e autorização de página/conta.',
  ]),
};

export function objectivesFor(provider: Provider): ObjectiveCapability[] {
  return PROVIDER_CAPABILITIES[provider].objectives;
}

export function isCompatible(
  provider: Provider,
  objective: Objective,
  destination: Destination,
  format: AdFormat,
): boolean {
  const cap = PROVIDER_CAPABILITIES[provider];
  if (!cap.enabledForClients) return false;
  const oc = cap.objectives.find((o) => o.objective === objective);
  return !!oc && oc.destinations.includes(destination) && oc.formats.includes(format);
}

/** Limites de texto honestos para pré-visualização (valores recomendados de produto; a plataforma valida no envio). */
export const TEXT_LIMITS = {
  META: { primaryText: 2200, headline: 255, recommendedPrimary: 125, recommendedHeadline: 40 },
} as const;
