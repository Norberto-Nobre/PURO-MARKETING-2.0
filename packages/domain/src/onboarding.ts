import { OnboardingStep, OnboardingSteps } from '@pm2/contracts';
import { PrismaClient } from '@pm2/database';

export interface OnboardingState {
  /** Passos do tutorial já vistos/concluídos pelo utilizador (progresso guardado no servidor). */
  tutorial: {
    currentStep: OnboardingStep | null;
    completedSteps: OnboardingStep[];
    dismissed: boolean;
    completed: boolean;
    restartCount: number;
  };
  /** Lista de configuração calculada a partir de dados reais da organização (nunca marcada manualmente). */
  checklist: { key: OnboardingStep; done: boolean }[];
  /** Mostrar o tutorial automaticamente na primeira utilização. */
  autoStart: boolean;
}

/** Estado do tutorial + lista de configuração. Sempre limitado ao utilizador e à organização activa. */
export async function onboardingState(
  db: PrismaClient,
  userId: string,
  organizationId: string,
): Promise<OnboardingState> {
  const [p, user, profile, page, topup, wallet, campaign, metrics] = await Promise.all([
    db.onboardingProgress.findUnique({ where: { userId_organizationId: { userId, organizationId } } }),
    db.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } }),
    db.businessProfile.findUnique({ where: { organizationId }, select: { id: true } }),
    db.platformAsset.findFirst({
      where: { organizationId, type: 'FB_PAGE', status: 'AUTHORIZED' },
      select: { id: true },
    }),
    db.paymentIntent.findFirst({
      where: { organizationId, purpose: 'TOPUP', status: 'SUCCEEDED' },
      select: { id: true },
    }),
    db.wallet.findUnique({ where: { organizationId }, select: { cachedAvailableMinor: true } }),
    db.campaign.findFirst({
      where: { organizationId, deletedAt: null, status: { not: 'RASCUNHO' } },
      select: { id: true },
    }),
    db.metricsDaily.findFirst({ where: { organizationId }, select: { id: true } }),
  ]);
  const done: Record<OnboardingStep, boolean> = {
    profile: !!user?.emailVerifiedAt,
    business: !!profile,
    social: !!page,
    wallet: !!topup || (wallet?.cachedAvailableMinor ?? 0n) > 0n,
    campaign: !!campaign,
    results: !!metrics,
  };
  const completedSteps = ((p?.completedSteps as string[] | null) ?? []).filter((s): s is OnboardingStep =>
    (OnboardingSteps as readonly string[]).includes(s),
  );
  return {
    tutorial: {
      currentStep: (p?.currentStep as OnboardingStep | null) ?? null,
      completedSteps,
      dismissed: !!p?.dismissedAt,
      completed: !!p?.completedAt,
      restartCount: p?.restartCount ?? 0,
    },
    checklist: OnboardingSteps.map((key) => ({ key, done: done[key] })),
    autoStart: !p || (!p.dismissedAt && !p.completedAt),
  };
}

export async function saveOnboarding(
  db: PrismaClient,
  userId: string,
  organizationId: string,
  b: {
    currentStep?: OnboardingStep;
    completedSteps?: OnboardingStep[];
    dismissed?: boolean;
    completed?: boolean;
  },
) {
  const data = {
    ...(b.currentStep !== undefined ? { currentStep: b.currentStep } : {}),
    ...(b.completedSteps ? { completedSteps: [...new Set(b.completedSteps)] } : {}),
    ...(b.dismissed !== undefined ? { dismissedAt: b.dismissed ? new Date() : null } : {}),
    ...(b.completed !== undefined ? { completedAt: b.completed ? new Date() : null } : {}),
  };
  await db.onboardingProgress.upsert({
    where: { userId_organizationId: { userId, organizationId } },
    update: data,
    create: { userId, organizationId, completedSteps: [], ...data },
  });
  return onboardingState(db, userId, organizationId);
}

/** Recomeçar a partir do menu Ajuda: limpa o progresso do tutorial (a lista de configuração mantém-se real). */
export async function restartOnboarding(db: PrismaClient, userId: string, organizationId: string) {
  await db.onboardingProgress.upsert({
    where: { userId_organizationId: { userId, organizationId } },
    update: {
      currentStep: 'profile',
      completedSteps: [],
      dismissedAt: null,
      completedAt: null,
      restartCount: { increment: 1 },
    },
    create: { userId, organizationId, currentStep: 'profile', completedSteps: [], restartCount: 1 },
  });
  return onboardingState(db, userId, organizationId);
}
