import { Tx } from '@pm2/database';
import { sanitize } from '@pm2/integrations';

export interface AuditInput {
  actorType: 'USER' | 'ADMIN' | 'SYSTEM' | 'WORKER' | 'WEBHOOK';
  actorUserId?: string | null;
  organizationId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  data?: unknown;
  ip?: string | null;
}

/** Auditoria imutável (UPDATE/DELETE bloqueados por trigger). Dados sanitizados. */
export async function audit(tx: Tx, a: AuditInput): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorType: a.actorType,
      actorUserId: a.actorUserId ?? null,
      organizationId: a.organizationId ?? null,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      data: a.data === undefined ? undefined : (sanitize(a.data) as any),
      ip: a.ip ?? null,
    },
  });
}

export async function notify(
  tx: Tx,
  n: {
    organizationId?: string | null;
    userId?: string | null;
    audience?: 'CLIENT' | 'ADMIN';
    type: string;
    title: string;
    body: string;
    link?: string;
  },
): Promise<void> {
  await tx.notification.create({
    data: {
      organizationId: n.organizationId ?? null,
      userId: n.userId ?? null,
      audience: n.audience ?? 'CLIENT',
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link,
      emailStatus: 'NOT_SENT',
    },
  });
}

export async function enqueueOutbox(
  tx: Tx,
  topic: string,
  dedupeKey: string,
  payload: Record<string, unknown>,
  availableAt?: Date,
): Promise<void> {
  const exists = await tx.outboxEvent.findUnique({ where: { dedupeKey } });
  if (exists) return;
  await tx.outboxEvent.create({
    data: { topic, dedupeKey, payload: payload as any, availableAt: availableAt ?? new Date() },
  });
}
