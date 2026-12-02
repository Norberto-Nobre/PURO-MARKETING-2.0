import { PrismaClient, Tx } from '@pm2/database';
import { DEFAULT_REFUND_POLICY, RefundPolicy, refundPolicySchema } from '@pm2/contracts';

export type KillSwitch = Record<'GLOBAL' | 'META' | 'GOOGLE' | 'TIKTOK' | 'LINKEDIN', boolean>;
const DEFAULT: KillSwitch = { GLOBAL: false, META: false, GOOGLE: false, TIKTOK: false, LINKEDIN: false };

export async function getKillSwitch(db: PrismaClient | Tx): Promise<KillSwitch> {
  const s = await db.platformSetting.findUnique({ where: { key: 'kill_switch' } });
  return { ...DEFAULT, ...((s?.value as Partial<KillSwitch>) ?? {}) };
}

export async function publicationBlocked(db: PrismaClient | Tx, provider: string): Promise<boolean> {
  const k = await getKillSwitch(db);
  return k.GLOBAL || !!k[provider as keyof KillSwitch];
}

/** Política de devoluções em vigor (FIN-3). Valores inválidos/ausentes caem para a política proposta. */
export async function getRefundPolicy(db: PrismaClient | Tx): Promise<RefundPolicy> {
  const s = await db.platformSetting.findUnique({ where: { key: 'refund_policy' } });
  const parsed = refundPolicySchema.safeParse({
    ...DEFAULT_REFUND_POLICY,
    ...((s?.value as Partial<RefundPolicy>) ?? {}),
  });
  return parsed.success ? parsed.data : { ...DEFAULT_REFUND_POLICY };
}
