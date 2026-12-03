import { z } from 'zod';

/**
 * Configuração central da PM2.0.
 * Regras:
 *  - Fail closed: módulos que tocam em dinheiro ou publicidade real só ficam activos com configuração completa.
 *  - Produção nunca arranca com segredos vazios/inseguros nos módulos activos.
 *  - Nunca há alternância automática sandbox -> produção.
 */

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()),
    );

const optStr = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_ENV: z.enum(['development', 'test', 'demo', 'staging', 'production']).default('development'),
  APP_URL: optStr,
  FRONTEND_URL: optStr,
  DATABASE_URL: optStr,
  REDIS_URL: optStr,
  AUTH_SECRET: optStr,
  TOKEN_ENCRYPTION_KEY: optStr,
  TOKEN_ENCRYPTION_KEY_PREVIOUS: optStr,
  APP_TIMEZONE: z.string().default('Africa/Luanda'),
  APP_CURRENCY: z.string().default('AOA'),
  API_PORT: z.coerce.number().int().default(4000),
  WEB_PORT: z.coerce.number().int().default(3000),
  API_BIND_HOST: z.string().default('127.0.0.1'),

  META_GRAPH_API_VERSION: optStr,
  META_PUBLICATION_ENABLED: bool(false),
  AD_PUBLICATION_ENABLED: bool(false),
  REAL_PAYMENTS_ENABLED: bool(false),
  META_SYSTEM_USER_TOKEN: optStr,
  FB_APP_ID: optStr,
  FB_APP_SECRET: optStr,
  FB_REDIRECT_URI: optStr,
  FB_CONFIG_ID: optStr,
  META_PROVIDER_MODE: z.enum(['real', 'mock']).optional(),
  /** Taxa inicial AOA por 1 USD — recurso controlado quando não há cotação válida registada pelo Financeiro. */
  META_EXCHANGE_RATE_AOA_PER_USD: optStr.refine(
    (v) => v === undefined || (/^\d{1,7}(\.\d{1,6})?$/.test(v) && Number(v) > 0),
    'deve ser um número positivo com ponto decimal (ex.: 950.25)',
  ),
  /** Estado inicial dos objectos criados na Meta. Só PAUSED é aceite: nenhuma configuração activa anúncios. */
  META_CAMPAIGN_DEFAULT_STATUS: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? 'PAUSED' : v.trim().toUpperCase()))
    .pipe(
      z.literal('PAUSED', { error: 'só PAUSED é permitido (a activação exige aprovação e verificações)' }),
    ),
  /** Business Manager da Puro Marketing (informativo/diagnóstico; não limita contas adicionais). */
  META_BUSINESS_MANAGER_ID: optStr.refine((v) => v === undefined || /^\d{5,25}$/.test(v), 'ID numérico'),
  /** Conta de anúncios inicial (act_<id> ou <id>) — sugerida na importação; a arquitectura continua multi-conta. */
  META_AD_ACCOUNT_ID: optStr.refine(
    (v) => v === undefined || /^(act_)?\d{5,25}$/.test(v),
    'formato act_<número> ou <número>',
  ),
  /** Página oficial da Puro Marketing — nunca substitui automaticamente a Página de um cliente. */
  META_PAGE_ID: optStr.refine((v) => v === undefined || /^\d{5,25}$/.test(v), 'ID numérico'),

  APPYPAY_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
  APPYPAY_CLIENT_ID: optStr,
  APPYPAY_CLIENT_SECRET: optStr,
  APPYPAY_RESOURCE_PRODUCTION: optStr,
  APPYPAY_RESOURCE_SANDBOX: optStr,
  APPYPAY_BASE_URL: optStr,
  APPYPAY_SANDBOX_BASE_URL: optStr,
  APPYPAY_TOKEN_URL: optStr,
  APPYPAY_GPO_KEY: optStr,
  APPYPAY_REF_KEY: optStr,
  APPYPAY_UMM_KEY: optStr,
  APPYPAY_WEBHOOK_SECRET: optStr,
  PAYMENT_PROVIDER_MODE: z.enum(['appypay', 'fake']).optional(),

  STORAGE_DRIVER: z
    .string()
    .optional()
    .transform((v) => (v === 's3' ? 's3' : 'local')),
  STORAGE_LOCAL_PATH: optStr,
  STORAGE_MAX_UPLOAD_MB: z.coerce.number().int().positive().default(100),
  S3_ENDPOINT: optStr,
  S3_REGION: optStr,
  S3_BUCKET: optStr,
  S3_ACCESS_KEY_ID: optStr,
  S3_SECRET_ACCESS_KEY: optStr,

  SMTP_HOST: optStr,
  SMTP_PORT: z.coerce.number().int().optional(),
  SMTP_USER: optStr,
  SMTP_PASSWORD: optStr,
  SMTP_FROM: optStr,
  EMAIL_DELIVERY_ENABLED: bool(false),

  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(2),
  TRUST_PROXY: bool(false),
});

export type RawEnv = z.infer<typeof envSchema>;

export interface AppConfig extends RawEnv {
  isProduction: boolean;
  isTestLike: boolean;
  paymentProvider: 'appypay' | 'fake';
  metaProvider: 'real' | 'mock';
  appypay: {
    configured: boolean;
    missing: string[];
    baseUrl?: string;
    resource?: string;
  };
  meta: { oauthConfigured: boolean; systemUserConfigured: boolean; missing: string[] };
}

/** Resumo seguro (sem segredos) da configuração Meta da Puro Marketing para o painel de integrações. */
export function metaBusinessConfig(cfg: AppConfig) {
  const acct = cfg.META_AD_ACCOUNT_ID;
  return {
    defaultStatus: cfg.META_CAMPAIGN_DEFAULT_STATUS,
    exchangeRateFallback: cfg.META_EXCHANGE_RATE_AOA_PER_USD ?? null,
    businessManagerId: cfg.META_BUSINESS_MANAGER_ID ?? null,
    initialAdAccountId: acct ? (acct.startsWith('act_') ? acct : `act_${acct}`) : null,
    officialPageId: cfg.META_PAGE_ID ?? null,
  };
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Configuração inválida:\n - ${problems.join('\n - ')}`);
    this.name = 'ConfigError';
  }
}

const INSECURE_SECRETS = new Set(['changeme', 'secret', 'password', 'admin', 'test', 'dev', '123456']);

function isWeakSecret(v: string | undefined, minLen = 32): boolean {
  if (!v) return true;
  if (v.length < minLen) return true;
  return INSECURE_SECRETS.has(v.toLowerCase());
}

export function appypayMissing(env: RawEnv): string[] {
  const base = ['APPYPAY_CLIENT_ID', 'APPYPAY_CLIENT_SECRET', 'APPYPAY_TOKEN_URL'] as const;
  const missing: string[] = base.filter((k) => !env[k]);
  if (env.APPYPAY_ENV === 'production') {
    if (!env.APPYPAY_BASE_URL) missing.push('APPYPAY_BASE_URL');
    if (!env.APPYPAY_RESOURCE_PRODUCTION) missing.push('APPYPAY_RESOURCE_PRODUCTION');
  } else {
    if (!env.APPYPAY_SANDBOX_BASE_URL) missing.push('APPYPAY_SANDBOX_BASE_URL');
    if (!env.APPYPAY_RESOURCE_SANDBOX) missing.push('APPYPAY_RESOURCE_SANDBOX');
  }
  if (!env.APPYPAY_GPO_KEY && !env.APPYPAY_REF_KEY && !env.APPYPAY_UMM_KEY) {
    missing.push('APPYPAY_GPO_KEY|APPYPAY_REF_KEY|APPYPAY_UMM_KEY (pelo menos um método)');
  }
  return missing;
}

export function loadConfig(source: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  const env = parsed.data;
  const problems: string[] = [];
  const isProduction = env.NODE_ENV === 'production' || env.APP_ENV === 'production';
  const isTestLike = ['test', 'demo', 'development'].includes(env.APP_ENV) && !isProduction;

  const paymentProvider = env.PAYMENT_PROVIDER_MODE ?? (isTestLike ? 'fake' : 'appypay');
  const metaProvider = env.META_PROVIDER_MODE ?? (isTestLike ? 'mock' : 'real');

  if (isProduction) {
    if (paymentProvider === 'fake') problems.push('PAYMENT_PROVIDER_MODE=fake é proibido em produção');
    if (metaProvider === 'mock') problems.push('META_PROVIDER_MODE=mock é proibido em produção');
    if (!env.DATABASE_URL) problems.push('DATABASE_URL é obrigatório em produção');
    if (source.THROTTLE_DISABLED === 'true') problems.push('THROTTLE_DISABLED é proibido em produção');
    if (!env.REDIS_URL) problems.push('REDIS_URL é obrigatório em produção');
    if (!env.APP_URL) problems.push('APP_URL é obrigatório em produção');
    if (!env.FRONTEND_URL) problems.push('FRONTEND_URL é obrigatório em produção');
    if (isWeakSecret(env.AUTH_SECRET))
      problems.push('AUTH_SECRET ausente ou fraco (mínimo 32 caracteres aleatórios)');
    if (!env.TOKEN_ENCRYPTION_KEY || Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64').length !== 32)
      problems.push('TOKEN_ENCRYPTION_KEY deve ser 32 bytes em base64');
    if (env.STORAGE_DRIVER === 'local' && !env.STORAGE_LOCAL_PATH)
      problems.push('STORAGE_LOCAL_PATH é obrigatório com STORAGE_DRIVER=local em produção');
  }
  if (env.STORAGE_DRIVER === 's3') {
    for (const k of ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const)
      if (!env[k]) problems.push(`${k} é obrigatório com STORAGE_DRIVER=s3`);
  }

  const apMissing = appypayMissing(env);
  if (env.REAL_PAYMENTS_ENABLED) {
    if (paymentProvider !== 'appypay')
      problems.push('REAL_PAYMENTS_ENABLED=true exige PAYMENT_PROVIDER_MODE=appypay');
    if (apMissing.length) problems.push(`REAL_PAYMENTS_ENABLED=true mas falta: ${apMissing.join(', ')}`);
    if (env.APPYPAY_ENV !== 'production')
      problems.push('REAL_PAYMENTS_ENABLED=true exige APPYPAY_ENV=production explícito');
  }
  if (env.APPYPAY_ENV === 'production' && !env.REAL_PAYMENTS_ENABLED) {
    problems.push('APPYPAY_ENV=production exige REAL_PAYMENTS_ENABLED=true (sem alternância implícita)');
  }

  const metaMissing: string[] = [];
  for (const k of ['FB_APP_ID', 'FB_APP_SECRET', 'FB_REDIRECT_URI', 'FB_CONFIG_ID', 'FRONTEND_URL'] as const)
    if (!env[k]) metaMissing.push(k);
  if (!env.META_SYSTEM_USER_TOKEN) metaMissing.push('META_SYSTEM_USER_TOKEN');
  if (!env.META_GRAPH_API_VERSION) metaMissing.push('META_GRAPH_API_VERSION');
  else if (!/^v\d+\.\d+$/.test(env.META_GRAPH_API_VERSION))
    problems.push('META_GRAPH_API_VERSION deve ter o formato vNN.N');

  if (env.META_PUBLICATION_ENABLED || env.AD_PUBLICATION_ENABLED) {
    if (metaProvider === 'real' && metaMissing.length)
      problems.push(`Publicação activada mas falta configuração Meta: ${metaMissing.join(', ')}`);
  }
  if (env.EMAIL_DELIVERY_ENABLED) {
    for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_FROM'] as const)
      if (!env[k]) problems.push(`EMAIL_DELIVERY_ENABLED=true mas falta ${k}`);
  }

  if (problems.length) throw new ConfigError(problems);

  return {
    ...env,
    isProduction,
    isTestLike,
    paymentProvider,
    metaProvider,
    appypay: {
      configured: apMissing.length === 0,
      missing: apMissing,
      baseUrl: env.APPYPAY_ENV === 'production' ? env.APPYPAY_BASE_URL : env.APPYPAY_SANDBOX_BASE_URL,
      resource:
        env.APPYPAY_ENV === 'production' ? env.APPYPAY_RESOURCE_PRODUCTION : env.APPYPAY_RESOURCE_SANDBOX,
    },
    meta: {
      oauthConfigured: ['FB_APP_ID', 'FB_APP_SECRET', 'FB_REDIRECT_URI', 'FB_CONFIG_ID'].every(
        (k) => !metaMissing.includes(k),
      ),
      systemUserConfigured: !!env.META_SYSTEM_USER_TOKEN,
      missing: metaMissing,
    },
  };
}

/** Publicação real de anúncios só quando AMBAS as flags estão activas e o fornecedor é real. */
export function publicationAllowed(cfg: AppConfig, provider: string): boolean {
  if (!cfg.AD_PUBLICATION_ENABLED) return false;
  if (provider === 'META') return cfg.META_PUBLICATION_ENABLED;
  return false; // outros fornecedores: desligados até homologação
}

/** Redige valores sensíveis para logs/diagnóstico. */
export function redact(value: string | undefined): string {
  if (!value) return 'não configurado';
  return 'configurado';
}
