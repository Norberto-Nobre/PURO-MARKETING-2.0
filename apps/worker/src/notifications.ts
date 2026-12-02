import { PrismaClient } from '@pm2/database';

/**
 * Entrega por e-mail das notificações in-app de clientes (pagamento confirmado, alterações solicitadas, aprovação,
 * rejeição, início, pausa, fim, falhas). Destinatários: proprietários e administradores activos da organização.
 * Com EMAIL_DELIVERY_ENABLED=false nada é enviado: as notificações são marcadas DISABLED (nunca envia em testes).
 */
export type SendMail = (m: { to: string[]; subject: string; text: string }) => Promise<void>;

export async function deliverNotificationEmails(
  db: PrismaClient,
  opts: { enabled: boolean; send?: SendMail; frontendUrl?: string; batch?: number },
): Promise<{ sent: number; failed: number; disabled: number }> {
  const pending = await db.notification.findMany({
    where: {
      emailStatus: 'NOT_SENT',
      audience: 'CLIENT',
      organizationId: { not: null },
      createdAt: { gt: new Date(Date.now() - 3 * 86400_000) },
    },
    orderBy: { createdAt: 'asc' },
    take: opts.batch ?? 50,
  });
  const result = { sent: 0, failed: 0, disabled: 0 };
  if (!pending.length) return result;
  if (!opts.enabled || !opts.send) {
    const r = await db.notification.updateMany({
      where: { id: { in: pending.map((p) => p.id) }, emailStatus: 'NOT_SENT' },
      data: { emailStatus: 'DISABLED' },
    });
    result.disabled = r.count;
    return result;
  }
  for (const n of pending) {
    // Claim atómico: evita envios duplicados com mais de um worker.
    const claimed = await db.notification.updateMany({
      where: { id: n.id, emailStatus: 'NOT_SENT' },
      data: { emailStatus: 'QUEUED' },
    });
    if (!claimed.count) continue;
    const members = await db.membership.findMany({
      where: {
        organizationId: n.organizationId!,
        status: 'ACTIVE',
        role: { in: ['OWNER', 'ADMIN'] },
        user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
      },
      include: { user: { select: { email: true } } },
    });
    const to = members.map((m) => m.user.email);
    if (!to.length) {
      await db.notification.update({ where: { id: n.id }, data: { emailStatus: 'DISABLED' } });
      result.disabled++;
      continue;
    }
    try {
      const link = n.link && opts.frontendUrl ? `\n\n${opts.frontendUrl}${n.link}` : '';
      await opts.send({
        to,
        subject: `PM2.0 — ${n.title}`,
        text: `${n.body}${link}\n\n— Puro Marketing · PM2.0`,
      });
      await db.notification.update({ where: { id: n.id }, data: { emailStatus: 'SENT' } });
      result.sent++;
    } catch {
      await db.notification.update({ where: { id: n.id }, data: { emailStatus: 'FAILED' } });
      result.failed++;
    }
  }
  return result;
}
