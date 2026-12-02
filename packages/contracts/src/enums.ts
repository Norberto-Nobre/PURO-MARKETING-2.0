export const Providers = ['META', 'GOOGLE', 'TIKTOK', 'LINKEDIN'] as const;
export type Provider = (typeof Providers)[number];

export const CampaignStatuses = [
  'RASCUNHO',
  'AGUARDANDO_PAGAMENTO',
  'AGUARDANDO_APROVACAO',
  'ALTERACOES_SOLICITADAS',
  'APROVADA',
  'EM_PUBLICACAO',
  'EM_ANALISE_EXTERNA',
  'AGENDADA',
  'ACTIVA',
  'PAUSADA',
  'CONCLUIDA',
  'REJEITADA_INTERNA',
  'REJEITADA_EXTERNA',
  'CANCELADA',
  'ERRO_PUBLICACAO',
  'EM_RECONCILIACAO',
] as const;
export type CampaignStatus = (typeof CampaignStatuses)[number];

export const CampaignStatusLabels: Record<CampaignStatus, string> = {
  RASCUNHO: 'Rascunho',
  AGUARDANDO_PAGAMENTO: 'A aguardar pagamento',
  AGUARDANDO_APROVACAO: 'A aguardar aprovação da Puro Marketing',
  ALTERACOES_SOLICITADAS: 'Alterações solicitadas',
  APROVADA: 'Aprovada pela Puro Marketing',
  EM_PUBLICACAO: 'Em publicação',
  EM_ANALISE_EXTERNA: 'Em análise pela plataforma',
  AGENDADA: 'Agendada',
  ACTIVA: 'Activa',
  PAUSADA: 'Pausada',
  CONCLUIDA: 'Concluída',
  REJEITADA_INTERNA: 'Rejeitada pela Puro Marketing',
  REJEITADA_EXTERNA: 'Rejeitada pela plataforma',
  CANCELADA: 'Cancelada',
  ERRO_PUBLICACAO: 'Erro de publicação',
  EM_RECONCILIACAO: 'Em reconciliação',
};

export const Objectives = [
  'MESSAGES',
  'SALES',
  'AWARENESS',
  'TRAFFIC',
  'LEADS',
  'VIDEO_VIEWS',
  'APP_PROMOTION',
] as const;
export type Objective = (typeof Objectives)[number];
export const ObjectiveLabels: Record<Objective, string> = {
  MESSAGES: 'Receber mensagens',
  SALES: 'Vender mais',
  AWARENESS: 'Tornar o negócio conhecido',
  TRAFFIC: 'Receber visitas',
  LEADS: 'Conseguir clientes',
  VIDEO_VIEWS: 'Promover vídeo',
  APP_PROMOTION: 'Promover aplicação',
};

export const Destinations = [
  'WHATSAPP',
  'WEBSITE',
  'LEAD_FORM',
  'MESSENGER',
  'INSTAGRAM_DIRECT',
  'NONE',
  'APP_STORE',
] as const;
export type Destination = (typeof Destinations)[number];

export const CreativeSources = ['NEW', 'EXISTING_POST'] as const;
export type CreativeSource = (typeof CreativeSources)[number];

export const AdFormats = ['IMAGE', 'VIDEO', 'CAROUSEL', 'EXISTING_POST'] as const;
export type AdFormat = (typeof AdFormats)[number];

export const MetaPlacements = ['FACEBOOK', 'INSTAGRAM'] as const;

export const GeoModes = ['NEARBY', 'PROVINCE', 'COUNTRY', 'OTHER'] as const;
export type GeoMode = (typeof GeoModes)[number];

export const ScheduleModes = ['AUTO', 'BUSINESS_HOURS', 'CUSTOM'] as const;
export type ScheduleMode = (typeof ScheduleModes)[number];

export const StartModes = ['AFTER_APPROVAL', 'SCHEDULED'] as const;
export type StartMode = (typeof StartModes)[number];

export const ApprovalDelayPolicies = ['KEEP_DURATION_WITH_CONFIRMATION', 'REQUEST_RESCHEDULE'] as const;

export const PaymentMethods = ['GPO', 'REF', 'UMM'] as const;
export type PaymentMethod = (typeof PaymentMethods)[number];

export const PaymentStatuses = [
  'CREATED',
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
  'UNKNOWN',
  'MISMATCH',
] as const;
export type PaymentStatus = (typeof PaymentStatuses)[number];

export const PaymentPurposes = ['TOPUP', 'CAMPAIGN'] as const;

export const OrgRoles = ['OWNER', 'ADMIN', 'COLLABORATOR'] as const;
export type OrgRole = (typeof OrgRoles)[number];

export const InternalRoles = [
  'SUPER_ADMIN',
  'TRAFFIC_MANAGER',
  'FINANCE',
  'DESIGNER',
  'SUPPORT',
  'EXECUTIVE',
] as const;
export type InternalRole = (typeof InternalRoles)[number];

export const InternalRoleLabels: Record<InternalRole, string> = {
  SUPER_ADMIN: 'Super Administrador',
  TRAFFIC_MANAGER: 'Gestor de Tráfego',
  FINANCE: 'Financeiro',
  DESIGNER: 'Designer',
  SUPPORT: 'Suporte',
  EXECUTIVE: 'Direcção (leitura executiva)',
};

export const Permissions = [
  'admin.dashboard.read',
  'campaign.review.read',
  'campaign.approve',
  'campaign.reject',
  'campaign.request_changes',
  'campaign.pause',
  'campaign.cancel',
  'campaign.reprocess',
  'accounts.read',
  'accounts.manage',
  'finance.read',
  'finance.adjust',
  'finance.approve_adjustment',
  'finance.fx.manage',
  'finance.fees.manage',
  'audience.read',
  'audience.manage',
  'users.read',
  'users.manage',
  'settings.read',
  'settings.kill_switch',
  'audit.read',
  'creatives.manage',
  'support.manage',
  'organizations.read',
  'organizations.manage',
] as const;
export type Permission = (typeof Permissions)[number];

const ALL = [...Permissions];
export const RolePermissions: Record<InternalRole, Permission[]> = {
  SUPER_ADMIN: ALL,
  TRAFFIC_MANAGER: [
    'admin.dashboard.read',
    'campaign.review.read',
    'campaign.approve',
    'campaign.reject',
    'campaign.request_changes',
    'campaign.pause',
    'campaign.reprocess',
    'accounts.read',
    'accounts.manage',
    'audience.read',
    'audience.manage',
    'organizations.read',
    'creatives.manage',
  ],
  FINANCE: [
    'admin.dashboard.read',
    'campaign.review.read',
    'finance.read',
    'finance.adjust',
    'finance.approve_adjustment',
    'finance.fx.manage',
    'finance.fees.manage',
    'organizations.read',
    'audit.read',
  ],
  DESIGNER: ['admin.dashboard.read', 'campaign.review.read', 'creatives.manage', 'organizations.read'],
  SUPPORT: [
    'admin.dashboard.read',
    'campaign.review.read',
    'organizations.read',
    'support.manage',
    'users.read',
  ],
  EXECUTIVE: [
    'admin.dashboard.read',
    'campaign.review.read',
    'finance.read',
    'accounts.read',
    'organizations.read',
    'audit.read',
  ],
};

export const RegulatedCategories = [
  'NONE',
  'HOUSING',
  'EMPLOYMENT',
  'CREDIT',
  'HEALTH',
  'POLITICAL',
  'ALCOHOL',
  'FINANCIAL_PRODUCTS',
] as const;
export type RegulatedCategory = (typeof RegulatedCategories)[number];

export const IntegrationStatuses = [
  'IMPLEMENTADA_E_TESTADA_EM_SANDBOX',
  'TESTADA_EM_MOCK',
  'CONFIGURADA_MAS_NAO_VERIFICADA',
  'BLOQUEADA',
  'NAO_DISPONIVEL',
] as const;
export type IntegrationStatus = (typeof IntegrationStatuses)[number];

export const Provinces = [
  'Bengo',
  'Benguela',
  'Bié',
  'Cabinda',
  'Cuando',
  'Cubango',
  'Cuanza Norte',
  'Cuanza Sul',
  'Cunene',
  'Huambo',
  'Huíla',
  'Icolo e Bengo',
  'Luanda',
  'Lunda Norte',
  'Lunda Sul',
  'Malanje',
  'Moxico',
  'Moxico Leste',
  'Namibe',
  'Uíge',
  'Zaire',
] as const;
