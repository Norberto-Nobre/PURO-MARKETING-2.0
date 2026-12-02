import { Queue, Worker, JobsOptions } from 'bullmq';
import IORedis from 'ioredis';
import { hostname } from 'os';
import { loadConfig } from '@pm2/config';
import { PrismaClient } from '@pm2/database';
import {
  buildAdapterFactory,
  buildPaymentProvider,
  buildStorage,
  pollPendingPayments,
  processPublicationJob,
  syncCampaign,
  settleDue,
  reconcileWallet,
  notify,
} from '@pm2/domain';
import { relayOutbox } from './outbox';
import { deliverNotificationEmails, SendMail } from './notifications';
import nodemailer from 'nodemailer';

/**
 * Processo worker separado (PM2: pm2-worker). Filas:
 *  - publication: publicação segura (gate → PAUSED → revalidação → activação condicionada)
 *  - sync: estado externo, métricas e guarda de orçamento
 *  - payments: polling/reconciliação de cobranças pendentes
 *  - maintenance: outbox relay, reconciliação de carteiras, liquidação final de campanhas (devoluções)
 * Redis NÃO é fonte de verdade: o estado vive no MySQL (publication_jobs, outbox_events, ledger).
 */
async function main() {
  const cfg = loadConfig(process.env);
  if (!cfg.REDIS_URL) throw new Error('REDIS_URL é obrigatório para o worker');
  const db = new PrismaClient();
  const connection = new IORedis(cfg.REDIS_URL, { maxRetriesPerRequest: null });
  const workerId = `${hostname()}:${process.pid}`;
  const deps = { db, config: cfg, adapters: buildAdapterFactory(cfg), storage: buildStorage(cfg), workerId };
  const payments = buildPaymentProvider(cfg, db);
  const prefix = `pm2:${cfg.APP_ENV}`;
  let sendMail: SendMail | undefined;
  if (cfg.EMAIL_DELIVERY_ENABLED) {
    const transport = nodemailer.createTransport({
      host: cfg.SMTP_HOST,
      port: cfg.SMTP_PORT,
      secure: cfg.SMTP_PORT === 465,
      auth: cfg.SMTP_USER ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASSWORD } : undefined,
    });
    sendMail = async (m) => {
      await transport.sendMail({ from: cfg.SMTP_FROM, to: m.to, subject: m.subject, text: m.text });
    };
  }
  const workers: Worker[] = [];
  const defaults: JobsOptions = {
    attempts: 5,
    backoff: { type: 'exponential', delay: 15_000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  };
  const queues = {
    publication: new Queue('publication', { connection, prefix, defaultJobOptions: defaults }),
    sync: new Queue('sync', { connection, prefix, defaultJobOptions: defaults }),
    payments: new Queue('payments', { connection, prefix, defaultJobOptions: { ...defaults, attempts: 1 } }),
    maintenance: new Queue('maintenance', {
      connection,
      prefix,
      defaultJobOptions: { ...defaults, attempts: 1 },
    }),
  };

  const dispatch = async (
    topic: string,
    payload: Record<string, unknown>,
    dedupeKey: string,
    delay: number,
  ) => {
    const jobId = dedupeKey.replace(/:/g, '_');
    if (topic === 'publication.requested') await queues.publication.add('publish', payload, { jobId, delay });
    else if (topic === 'campaign.sync') await queues.sync.add('sync', payload, { jobId, delay });
    else throw new Error(`Tópico desconhecido: ${topic}`);
  };

  const log = (msg: string) => console.log(`[worker ${new Date().toISOString()}] ${msg}`);
  const concurrency = cfg.WORKER_CONCURRENCY;

  workers.push(
    new Worker(
      'publication',
      async (job) => {
        const r = await processPublicationJob(deps, String(job.data.jobId));
        log(`publicação ${job.data.jobId}: ${r.status}${r.reason ? ' — ' + r.reason : ''}`);
        return r;
      },
      { connection, prefix, concurrency: 1 }, // publicação serializada: menos risco em contas externas
    ),
  );

  workers.push(
    new Worker(
      'sync',
      async (job) => {
        if (job.name === 'sync-all') {
          const list = await db.campaign.findMany({
            where: { status: { in: ['EM_ANALISE_EXTERNA', 'AGENDADA', 'ACTIVA', 'PAUSADA'] } },
            select: { id: true },
          });
          for (const c of list)
            await queues.sync.add(
              'sync',
              { campaignId: c.id },
              { jobId: `sync_${c.id}_${Math.floor(Date.now() / 600_000)}` },
            );
          return { queued: list.length };
        }
        const r = await syncCampaign(deps, String(job.data.campaignId));
        return r;
      },
      { connection, prefix, concurrency },
    ),
  );

  workers.push(
    new Worker(
      'payments',
      async () => {
        if (payments.enabledMethods().length === 0) return { skipped: 'provider not configured' };
        return pollPendingPayments(db, payments, 20);
      },
      { connection, prefix, concurrency: 1 },
    ),
  );

  workers.push(
    new Worker(
      'maintenance',
      async (job) => {
        if (job.name === 'outbox') return { sent: await relayOutbox(db, dispatch, workerId) };
        if (job.name === 'wallet-reconcile') {
          const wallets = await db.wallet.findMany({ select: { organizationId: true } });
          let drift = 0;
          for (const w of wallets) {
            const r = await reconcileWallet(db, w.organizationId);
            if (r.drift) {
              drift++;
              await db.$transaction((tx) =>
                notify(tx, {
                  audience: 'ADMIN',
                  type: 'admin.wallet.drift',
                  title: 'Divergência de saldo',
                  body: `Organização ${w.organizationId}: cache difere do ledger`,
                  link: '/admin/financeiro',
                }),
              );
            }
          }
          return { checked: wallets.length, drift };
        }
        if (job.name === 'publication-recover') {
          // Recupera jobs persistidos cujo evento se perdeu (ex.: Redis reiniciado) ou ficaram presos em RUNNING.
          const stuck = await db.publicationJob.updateMany({
            where: { status: 'RUNNING', lockedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
            data: {
              status: 'FAILED_RETRYABLE',
              lockedBy: null,
              lastError: 'Recuperado após bloqueio expirado',
            },
          });
          const due = await db.publicationJob.findMany({
            where: { status: { in: ['PENDING', 'FAILED_RETRYABLE'] }, nextRunAt: { lte: new Date() } },
            take: 20,
          });
          for (const j of due)
            await queues.publication.add(
              'publish',
              { jobId: j.id },
              { jobId: `recover_${j.id}_${j.attempts}` },
            );
          return { stuck: stuck.count, requeued: due.length };
        }
        if (job.name === 'settlement') {
          // Liquidações cujo prazo de reporte passou: leitura final do gasto externo e devolução pelo ledger.
          const r = await settleDue(deps, 50);
          for (const x of r)
            if (x.status !== 'SETTLED') log(`liquidação ${x.id}: ${x.status} ${x.reason ?? ''}`);
          return { processed: r.length, settled: r.filter((x) => x.status === 'SETTLED').length };
        }
        if (job.name === 'notification-email')
          return deliverNotificationEmails(db, {
            enabled: cfg.EMAIL_DELIVERY_ENABLED,
            send: sendMail,
            frontendUrl: cfg.FRONTEND_URL,
          });
        return null;
      },
      { connection, prefix, concurrency: 1 },
    ),
  );

  // Agendamentos repetitivos (idempotentes por chave).
  await queues.maintenance.upsertJobScheduler('outbox', { every: 5_000 }, { name: 'outbox' });
  await queues.maintenance.upsertJobScheduler(
    'publication-recover',
    { every: 60_000 },
    { name: 'publication-recover' },
  );
  await queues.maintenance.upsertJobScheduler(
    'wallet-reconcile',
    { every: 6 * 3600_000 },
    { name: 'wallet-reconcile' },
  );
  await queues.maintenance.upsertJobScheduler(
    'notification-email',
    { every: 60_000 },
    { name: 'notification-email' },
  );
  await queues.maintenance.upsertJobScheduler('settlement', { every: 15 * 60_000 }, { name: 'settlement' });
  await queues.payments.upsertJobScheduler('payments-poll', { every: 30_000 }, { name: 'poll' });
  await queues.sync.upsertJobScheduler('sync-all', { every: 15 * 60_000 }, { name: 'sync-all' });

  log(
    `iniciado (APP_ENV=${cfg.APP_ENV}, pagamentos=${cfg.paymentProvider}, meta=${cfg.metaProvider}, publicação=${cfg.AD_PUBLICATION_ENABLED}/${cfg.META_PUBLICATION_ENABLED})`,
  );
  const shutdown = async () => {
    log('a terminar…');
    // Primeiro os workers (terminam o job em curso), depois as filas e as ligações.
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all(Object.values(queues).map((q) => q.close()));
    await connection.quit();
    await db.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
