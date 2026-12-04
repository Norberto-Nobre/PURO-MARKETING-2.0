import { z } from 'zod';
import { isValidDateString } from './dates';
import {
  AdFormats,
  CreativeSources,
  Destinations,
  GeoModes,
  Objectives,
  PaymentMethods,
  Provinces,
  Providers,
  ScheduleModes,
  StartModes,
  ApprovalDelayPolicies,
  OrgRoles,
  InternalRoles,
} from './enums';

const password = z
  .string()
  .min(10, 'A palavra-passe deve ter pelo menos 10 caracteres')
  .max(200)
  .regex(/[A-Za-z]/, 'Inclua letras')
  .regex(/\d/, 'Inclua números');

/** Tipos de conta no registo: Individual (a organização usa o nome da pessoa) ou Empresa. */
export const AccountTypes = ['INDIVIDUAL', 'COMPANY'] as const;
export type AccountType = (typeof AccountTypes)[number];

/**
 * Normaliza um telemóvel angolano para E.164 (+2449XXXXXXXX). Aceita 923000000, 923 000 000,
 * +244 923 000 000, 00244…, com espaços, hífenes ou parênteses. Devolve null se não for válido.
 */
export function normalizeAoPhone(v: string | null | undefined): string | null {
  if (!v) return null;
  const d = v.replace(/[\s\-().]/g, '');
  const m = d.match(/^(?:\+244|00244|244)?(9\d{8})$/);
  return m ? `+244${m[1]}` : null;
}

const AO_PHONE_MSG = 'Número angolano inválido (ex.: 923 000 000)';
export const aoPhoneE164 = z
  .string()
  .trim()
  .max(30)
  .refine((v) => normalizeAoPhone(v) !== null, AO_PHONE_MSG)
  .transform((v) => normalizeAoPhone(v)!);

const personName = (msg: string) => z.string().trim().min(2, msg).max(60);

export const registerSchema = z
  .object({
    accountType: z.enum(AccountTypes).default('COMPANY'),
    firstName: personName('Indique o primeiro nome').optional(),
    lastName: personName('Indique o último nome').optional(),
    /** Compatibilidade: nome completo num só campo. */
    name: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().toLowerCase().email('E-mail inválido').max(190),
    phone: aoPhoneE164.optional(),
    password,
    organizationName: z.string().trim().min(2, 'Indique o nome da empresa').max(160).optional(),
    acceptTerms: z.literal(true, {
      error: 'É necessário aceitar os Termos de Serviço e a Política de Privacidade',
    }),
  })
  .superRefine((v, ctx) => {
    if (!v.name && !(v.firstName && v.lastName)) {
      if (!v.firstName)
        ctx.addIssue({ code: 'custom', path: ['firstName'], message: 'Indique o primeiro nome' });
      if (!v.lastName) ctx.addIssue({ code: 'custom', path: ['lastName'], message: 'Indique o último nome' });
    }
    if (v.accountType === 'COMPANY' && !v.organizationName)
      ctx.addIssue({ code: 'custom', path: ['organizationName'], message: 'Indique o nome da empresa' });
  })
  .transform((v) => {
    const name = (v.name ?? `${v.firstName} ${v.lastName}`).slice(0, 120);
    // Conta individual: a primeira organização usa o nome da pessoa (pode criar outras empresas depois).
    return { ...v, name, organizationName: (v.organizationName ?? name).slice(0, 160) };
  });
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(190),
  password: z.string().min(1).max(200),
  mfaCode: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  /** "Manter sessão iniciada". Omisso = sessão de 30 dias (comportamento anterior). */
  remember: z.boolean().optional(),
});

export const forgotPasswordSchema = z.object({ email: z.string().trim().toLowerCase().email().max(190) });
export const resetPasswordSchema = z.object({ token: z.string().min(20).max(200), password });
export const verifyEmailSchema = z.object({ token: z.string().min(20).max(200) });
export const mfaVerifySchema = z.object({ code: z.string().regex(/^\d{6}$/) });

const phoneAo = z
  .string()
  .trim()
  .regex(/^(\+?244[\s-]?)?9\d{2}[\s-]?\d{3}[\s-]?\d{3}$/, 'Número angolano inválido (ex.: 923 000 000)');

export const businessProfileSchema = z.object({
  tradeName: z.string().trim().min(2).max(160),
  legalName: z.string().trim().max(200).optional().or(z.literal('')),
  nif: z
    .string()
    .trim()
    .regex(/^[0-9A-Z]{9,14}$/i, 'NIF inválido')
    .optional()
    .or(z.literal('')),
  email: z.string().trim().email().max(190).optional().or(z.literal('')),
  phone: phoneAo.optional().or(z.literal('')),
  businessTypeSlug: z.string().trim().min(2).max(80),
  businessTypeOther: z.string().trim().max(160).optional().or(z.literal('')),
  province: z.enum(Provinces),
  municipality: z.string().trim().max(120).optional().or(z.literal('')),
  address: z.string().trim().max(300).optional().or(z.literal('')),
  latitude: z.number().min(-19).max(-4).optional().nullable(),
  longitude: z.number().min(11).max(25).optional().nullable(),
  website: z.string().trim().url('URL inválido').max(300).optional().or(z.literal('')),
  whatsappNumber: phoneAo.optional().or(z.literal('')),
  language: z.enum(['pt-AO']).default('pt-AO'),
  openingHours: z.string().trim().max(500).optional().or(z.literal('')),
  brandPrimaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .or(z.literal('')),
});
export type BusinessProfileInput = z.infer<typeof businessProfileSchema>;

export const organizationCreateSchema = z.object({ name: z.string().trim().min(2).max(160) });
export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(190),
  role: z.enum(OrgRoles).refine((r) => r !== 'OWNER', 'Não é possível convidar como proprietário'),
});
export const internalRoleAssignSchema = z.object({
  userId: z.string().min(1),
  roles: z.array(z.enum(InternalRoles)),
});

/** Passo 1 — O teu anúncio. Campos opcionais para permitir autosave parcial do rascunho. */
export const campaignStep1Schema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  provider: z.enum(Providers).default('META'),
  /**
   * Ecrã preparatório: identidade comercial (Página) autorizada usada no anúncio. O posicionamento (Facebook/Instagram)
   * e a localização deixaram de ser escolhidos pelo cliente — são automáticos (reunião 00:00–03:51).
   */
  pageAssetId: z.string().max(64).optional().nullable(),
  objective: z.enum(Objectives).optional(),
  format: z.enum(AdFormats).optional(),
  creativeSource: z.enum(CreativeSources).optional(),
  creativeId: z.string().max(64).optional().nullable(),
  existingPostId: z.string().max(128).optional().nullable(),
  primaryText: z.string().max(2200).optional(),
  headline: z.string().max(255).optional(),
  callToAction: z.string().max(40).optional(),
  destination: z.enum(Destinations).optional(),
  destinationUrl: z.string().url().max(500).optional().or(z.literal('')),
  whatsappNumber: z.string().max(20).optional().or(z.literal('')),
});
export type CampaignStep1 = z.infer<typeof campaignStep1Schema>;

export const dateString = z.string().refine(isValidDateString, 'Data inválida (AAAA-MM-DD)');

export const campaignStep2Schema = z.object({
  startMode: z.enum(StartModes).optional(),
  startDate: dateString.optional(),
  endDate: dateString.optional(),
  scheduleMode: z.enum(ScheduleModes).optional(),
  approvalDelayPolicy: z.enum(ApprovalDelayPolicies).optional(),
  dailyMinor: z.number().int().positive().optional(),
});
export type CampaignStep2 = z.infer<typeof campaignStep2Schema>;

export const campaignDraftSchema = campaignStep1Schema.extend(campaignStep2Schema.shape);
export type CampaignDraft = z.infer<typeof campaignDraftSchema>;

export const quoteRequestSchema = z.object({
  dailyMinor: z.number().int().positive(),
  startDate: dateString,
  endDate: dateString,
  provider: z.enum(Providers).default('META'),
});

export const submitCampaignSchema = z.object({
  acceptTerms: z.literal(true, { error: 'Confirme os termos e o resumo' }),
  /** Versão do orçamento apresentada ao cliente — o servidor recalcula e rejeita divergências. */
  expectedTotalMinor: z.number().int().positive(),
  paymentMethod: z.enum(PaymentMethods).optional(),
  phoneNumber: z.string().max(20).optional(),
  idempotencyKey: z.string().min(8).max(80),
});

export const topupSchema = z.object({
  amountMinor: z.number().int().min(100_00).max(500_000_000_00),
  method: z.enum(PaymentMethods),
  phoneNumber: z.string().max(20).optional(),
  idempotencyKey: z.string().min(8).max(80),
});

export const adminDecisionSchema = z.object({
  versionId: z.string().min(1),
  reason: z.string().trim().max(2000).optional(),
  internalNote: z.string().trim().max(2000).optional(),
});

export const adjustmentSchema = z.object({
  organizationId: z.string().min(1),
  amountMinor: z
    .number()
    .int()
    .refine((v) => v !== 0, 'Montante não pode ser zero'),
  reason: z.string().trim().min(5).max(500),
  idempotencyKey: z.string().min(8).max(80),
});

export const fxQuoteSchema = z.object({
  currency: z.string().length(3),
  rate: z.string().regex(/^\d+(\.\d{1,6})?$/, 'Taxa: até 6 casas decimais'),
  source: z.string().trim().min(2).max(120),
  validHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 31),
});

export const feeRuleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  feeBps: z.number().int().min(0).max(10_000),
  fixedFeeMinor: z.number().int().min(0),
  taxBps: z.number().int().min(0).max(10_000),
  taxBase: z.enum(['FEE', 'TOTAL']),
  minDailyMinor: z.number().int().positive(),
  maxDailyMinor: z.number().int().positive(),
  maxDays: z.number().int().min(1).max(365),
  illustrative: z.boolean().default(false),
});

export const adAccountMapSchema = z.object({
  organizationId: z.string().min(1),
  adAccountId: z.string().min(1),
});

export const audienceTemplateUpsertSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(2).max(80),
  aliases: z.array(z.string().max(80)).max(30),
  objectives: z.array(z.enum(Objectives)).min(1),
  recommendedObjective: z.enum(Objectives),
  intent: z.string().max(300),
  /** Por defeito Angola (todo o país). Só administradores com audience.manage podem alterar. */
  geoMode: z.enum(GeoModes).default('COUNTRY'),
  geoRadiusKm: z.number().int().min(1).max(80).optional().nullable(),
  regulated: z.string().max(40),
  /** Parâmetros técnicos por fornecedor (validados por API antes de publicar; nunca IDs inventados). */
  providerRules: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Aplica a localização Angola (todo o país) a públicos já existentes criando NOVAS versões publicadas.
 * As versões antigas e os payloads congelados nas campanhas já submetidas não são alterados.
 */
export const audienceApplyAngolaSchema = z.object({
  confirm: z.literal(true),
  reason: z.string().trim().min(5).max(500),
  /** Opcional: limitar a estes públicos; por defeito todos os publicados que ainda não usam COUNTRY. */
  slugs: z
    .array(
      z
        .string()
        .trim()
        .max(80)
        .regex(/^[a-z0-9-]+$/),
    )
    .max(200)
    .optional(),
});

/** Revisão humana de um negócio associado automaticamente (reunião 03:53–05:57). */
export const businessAssociationReviewSchema = z
  .object({
    action: z.enum(['CONFIRM', 'REASSIGN', 'REJECT']),
    templateSlug: z
      .string()
      .trim()
      .max(80)
      .regex(/^[a-z0-9-]+$/)
      .optional(),
    reason: z.string().trim().min(3).max(500),
  })
  .refine((v) => v.action !== 'REASSIGN' || !!v.templateSlug, {
    message: 'Indique o público de destino',
    path: ['templateSlug'],
  });

export const OnboardingSteps = ['profile', 'business', 'social', 'wallet', 'campaign', 'results'] as const;
export type OnboardingStep = (typeof OnboardingSteps)[number];
export const onboardingUpdateSchema = z.object({
  currentStep: z.enum(OnboardingSteps).optional(),
  completedSteps: z.array(z.enum(OnboardingSteps)).max(OnboardingSteps.length).optional(),
  dismissed: z.boolean().optional(),
  completed: z.boolean().optional(),
});

export const audiencePerformanceQuerySchema = z.object({
  from: z.string().refine(isValidDateString, 'Data inválida').optional(),
  to: z.string().refine(isValidDateString, 'Data inválida').optional(),
  objective: z.enum(Objectives).optional(),
  provider: z.enum(Providers).optional(),
  templateSlug: z.string().max(80).optional(),
});

export const killSwitchSchema = z.object({
  scope: z.enum(['GLOBAL', 'META', 'GOOGLE', 'TIKTOK', 'LINKEDIN']),
  blockNewPublications: z.boolean(),
  confirm: z.literal(true),
  reason: z.string().trim().min(5).max(500),
});
