import { PrismaClient, Tx } from '@pm2/database';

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
