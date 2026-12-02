import { Destination, Objective, RegulatedCategory } from '@pm2/contracts';

/**
 * Valores confirmados em developers.facebook.com/docs/marketing-api/reference/ad-campaign-group (2026-12-02):
 * objective ∈ OUTCOME_*; special_ad_categories ∈ {NONE, EMPLOYMENT, HOUSING, CREDIT, ISSUES_ELECTIONS_POLITICS,
 * ONLINE_GAMBLING_AND_GAMING, FINANCIAL_PRODUCTS_SERVICES}.
 *
 * Mapeamento de objectivos humanos → objectivos ODAX da Meta (Outcome-Driven Ad Experiences).
 * Confirmar contra a versão fixada em META_GRAPH_API_VERSION antes da homologação (ver docs/INTEGRATIONS-META.md).
 */
export interface MetaObjectiveSpec {
  objective: string;
  optimizationGoal: string;
  billingEvent: string;
  destinationType?: string;
  cta?: string;
}

export function mapObjective(objective: Objective, destination: Destination): MetaObjectiveSpec {
  switch (objective) {
    case 'MESSAGES':
      return {
        objective: 'OUTCOME_ENGAGEMENT',
        optimizationGoal: 'CONVERSATIONS',
        billingEvent: 'IMPRESSIONS',
        destinationType:
          destination === 'WHATSAPP'
            ? 'WHATSAPP'
            : destination === 'INSTAGRAM_DIRECT'
              ? 'INSTAGRAM_DIRECT'
              : 'MESSENGER',
        cta: destination === 'WHATSAPP' ? 'WHATSAPP_MESSAGE' : 'MESSAGE_PAGE',
      };
    case 'TRAFFIC':
      return {
        objective: 'OUTCOME_TRAFFIC',
        optimizationGoal: 'LINK_CLICKS',
        billingEvent: 'IMPRESSIONS',
        destinationType: 'WEBSITE',
        cta: 'LEARN_MORE',
      };
    case 'AWARENESS':
      return { objective: 'OUTCOME_AWARENESS', optimizationGoal: 'REACH', billingEvent: 'IMPRESSIONS' };
    case 'LEADS':
      return {
        objective: 'OUTCOME_LEADS',
        optimizationGoal: 'LEAD_GENERATION',
        billingEvent: 'IMPRESSIONS',
        destinationType: 'ON_AD',
        cta: 'SIGN_UP',
      };
    case 'SALES':
      return destination === 'WHATSAPP'
        ? {
            objective: 'OUTCOME_SALES',
            optimizationGoal: 'CONVERSATIONS',
            billingEvent: 'IMPRESSIONS',
            destinationType: 'WHATSAPP',
            cta: 'WHATSAPP_MESSAGE',
          }
        : {
            objective: 'OUTCOME_SALES',
            optimizationGoal: 'OFFSITE_CONVERSIONS',
            billingEvent: 'IMPRESSIONS',
            destinationType: 'WEBSITE',
            cta: 'SHOP_NOW',
          };
    case 'VIDEO_VIEWS':
      return { objective: 'OUTCOME_ENGAGEMENT', optimizationGoal: 'THRUPLAY', billingEvent: 'IMPRESSIONS' };
    case 'APP_PROMOTION':
      return {
        objective: 'OUTCOME_APP_PROMOTION',
        optimizationGoal: 'APP_INSTALLS',
        billingEvent: 'IMPRESSIONS',
        cta: 'INSTALL_MOBILE_APP',
      };
  }
}

export function specialAdCategories(r: RegulatedCategory): string[] {
  switch (r) {
    case 'HOUSING':
      return ['HOUSING'];
    case 'EMPLOYMENT':
      return ['EMPLOYMENT'];
    case 'CREDIT':
      return ['CREDIT'];
    case 'FINANCIAL_PRODUCTS':
      return ['FINANCIAL_PRODUCTS_SERVICES'];
    case 'POLITICAL':
      return ['ISSUES_ELECTIONS_POLITICS'];
    default:
      return [];
  }
}

/** Normaliza effective_status da Meta para o modelo interno. */
export function normalizeMetaStatus(
  effective?: string,
): 'IN_REVIEW' | 'ACTIVE' | 'PAUSED' | 'REJECTED' | 'COMPLETED' | 'ERROR' | 'SCHEDULED' | 'UNKNOWN' {
  switch (effective) {
    case 'PENDING_REVIEW':
    case 'IN_PROCESS':
    case 'PREAPPROVED':
      return 'IN_REVIEW';
    case 'ACTIVE':
      return 'ACTIVE';
    case 'PAUSED':
    case 'CAMPAIGN_PAUSED':
    case 'ADSET_PAUSED':
      return 'PAUSED';
    case 'DISAPPROVED':
      return 'REJECTED';
    case 'WITH_ISSUES':
    case 'PENDING_BILLING_INFO':
      return 'ERROR';
    case 'ARCHIVED':
    case 'DELETED':
      return 'COMPLETED';
    default:
      return 'UNKNOWN';
  }
}
