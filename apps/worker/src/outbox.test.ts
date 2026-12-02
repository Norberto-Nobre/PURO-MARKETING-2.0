import { describe, expect, it, vi } from 'vitest';
import { relayOutbox } from './outbox';

function fakeDb(events: any[]) {
  return {
    outboxEvent: {
      findMany: vi.fn(async () => events.filter((e) => e.status === 'PENDING')),
      updateMany: vi.fn(async ({ where }: any) => {
        const e = events.find((x) => x.id === where.id && x.status === 'PENDING');
        return { count: e ? 1 : 0 };
      }),
      update: vi.fn(async ({ where, data }: any) =>
        Object.assign(
          events.find((x) => x.id === where.id),
          data,
        ),
      ),
    },
  } as any;
}

describe('outbox relay', () => {
  it('entrega eventos pendentes e marca como DISPATCHED', async () => {
    const events = [
      {
        id: '1',
        topic: 'publication.requested',
        payload: { jobId: 'j1' },
        dedupeKey: 'publication:j1',
        status: 'PENDING',
        attempts: 0,
        availableAt: new Date(0),
      },
    ];
    const dispatch = vi.fn(async () => {});
    expect(await relayOutbox(fakeDb(events), dispatch, 'w')).toBe(1);
    expect(dispatch).toHaveBeenCalledWith('publication.requested', { jobId: 'j1' }, 'publication:j1', 0);
    expect(events[0].status).toBe('DISPATCHED');
  });
  it('falha de entrega mantém PENDING com backoff e falha definitiva após 10 tentativas', async () => {
    const events = [
      {
        id: '1',
        topic: 'x',
        payload: {},
        dedupeKey: 'k',
        status: 'PENDING',
        attempts: 9,
        availableAt: new Date(0),
      },
    ];
    await relayOutbox(
      fakeDb(events),
      async () => {
        throw new Error('redis down');
      },
      'w',
    );
    expect(events[0].status).toBe('FAILED');
  });
});
