import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deliverNotificationEmails } from '../../apps/worker/src/notifications';
import { makeOrg, prisma, resetDb } from './helpers';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

describe('notificações por e-mail (worker)', () => {
  it('desligado: nada é enviado e as notificações ficam DISABLED', async () => {
    const { org } = await makeOrg();
    await prisma.notification.create({
      data: { organizationId: org.id, type: 'payment.confirmed', title: 'Pagamento confirmado', body: 'ok' },
    });
    const sent: unknown[] = [];
    const r = await deliverNotificationEmails(prisma, {
      enabled: false,
      send: async (m) => void sent.push(m),
    });
    expect(r.disabled).toBe(1);
    expect(sent).toHaveLength(0);
    expect((await prisma.notification.findFirstOrThrow()).emailStatus).toBe('DISABLED');
  });

  it('ligado: envia aos proprietários/administradores verificados, uma única vez, e regista falhas', async () => {
    const { org, user } = await makeOrg();
    await prisma.notification.create({
      data: {
        organizationId: org.id,
        type: 'campaign.approved',
        title: 'Campanha aprovada',
        body: 'Vai ser enviada',
        link: '/app/campanhas/x',
      },
    });
    await prisma.notification.create({
      data: { audience: 'ADMIN', type: 'admin.x', title: 'interno', body: 'não vai por e-mail' },
    });
    const sent: { to: string[]; subject: string; text: string }[] = [];
    const r = await deliverNotificationEmails(prisma, {
      enabled: true,
      send: async (m) => void sent.push(m),
      frontendUrl: 'https://pm2.exemplo.ao',
    });
    expect(r.sent).toBe(1);
    expect(sent[0].to).toEqual([user.email]);
    expect(sent[0].subject).toBe('PM2.0 — Campanha aprovada');
    expect(sent[0].text).toContain('https://pm2.exemplo.ao/app/campanhas/x');
    expect(
      (await deliverNotificationEmails(prisma, { enabled: true, send: async (m) => void sent.push(m) })).sent,
    ).toBe(0);
    await prisma.notification.create({
      data: { organizationId: org.id, type: 'x', title: 'Falha', body: 'smtp em baixo' },
    });
    const f = await deliverNotificationEmails(prisma, {
      enabled: true,
      send: async () => {
        throw new Error('smtp');
      },
    });
    expect(f.failed).toBe(1);
  });
});
