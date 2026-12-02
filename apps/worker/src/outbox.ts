import { PrismaClient } from '@pm2/database';

/**
 * Relay do transactional outbox: eventos gravados na mesma transacção do domínio são entregues às filas BullMQ.
 * Garantia "pelo menos uma vez"; os consumidores são idempotentes (jobId = dedupeKey/ID persistente).
 */
export type Dispatch = (
  topic: string,
  payload: Record<string, unknown>,
  dedupeKey: string,
  delayMs: number,
) => Promise<void>;

export async function relayOutbox(
  db: PrismaClient,
  dispatch: Dispatch,
  workerId: string,
  limit = 50,
): Promise<number> {
  const now = new Date();
  const due = await db.outboxEvent.findMany({
    where: { status: 'PENDING', availableAt: { lte: new Date(now.getTime() + 5 * 60_000) } },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  let sent = 0;
  for (const e of due) {
    const claimed = await db.outboxEvent.updateMany({
      where: { id: e.id, status: 'PENDING' },
      data: { attempts: { increment: 1 }, lastError: `claimed:${workerId}` },
    });
    if (!claimed.count) continue;
    try {
      await dispatch(
        e.topic,
        e.payload as Record<string, unknown>,
        e.dedupeKey,
        Math.max(0, e.availableAt.getTime() - now.getTime()),
      );
      await db.outboxEvent.update({
        where: { id: e.id },
        data: { status: 'DISPATCHED', dispatchedAt: new Date(), lastError: null },
      });
      sent++;
    } catch (err) {
      await db.outboxEvent.update({
        where: { id: e.id },
        data: {
          status: e.attempts + 1 >= 10 ? 'FAILED' : 'PENDING',
          lastError: (err as Error).message.slice(0, 500),
          availableAt: new Date(Date.now() + 30_000 * (e.attempts + 1)),
        },
      });
    }
  }
  return sent;
}
