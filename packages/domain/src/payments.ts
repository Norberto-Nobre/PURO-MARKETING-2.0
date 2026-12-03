import { PaymentMethod, PaymentStatus } from '@pm2/contracts';
import { PrismaClient, Tx, n } from '@pm2/database';
import {
  ChargeResult,
  IntegrationError,
  PaymentProvider,
  generateMerchantTransactionId,
  generateReferenceNumber,
  luandaLocalDateTime,
  maskPhone,
  sanitize,
} from '@pm2/integrations';
import { audit, notify } from './audit';
import { onCampaignPaymentConfirmed } from './campaigns';
import { DomainError, notFound } from './errors';
import { creditTopup } from './ledger';

const TERMINAL_FAIL: PaymentStatus[] = ['FAILED', 'EXPIRED', 'CANCELLED'];
/** Validade das referências REF que criamos (dueDate enviado à AppyPay). Política PM2.0, configurável aqui. */
export const REF_VALIDITY_HOURS = 72;
/** Janela de espera para GPO (confirmação no telemóvel). Política PM2.0; limite real a confirmar na homologação. */
export const GPO_VALIDITY_MINUTES = 15;
/** Alerta a equipa quando uma intenção fica sem id de cobrança (timeout na criação) por mais do que isto. */
const UNKNOWN_ALERT_AFTER_MS = 2 * 3600_000;

export async function createPaymentIntentTx(
  tx: Tx,
  provider: PaymentProvider,
  p: {
    organizationId: string;
    userId: string;
    purpose: 'TOPUP' | 'CAMPAIGN';
    amountMinor: number;
    method: PaymentMethod;
    phoneNumber?: string;
    idempotencyKey: string;
    campaignId?: string;
    campaignVersionId?: string;
  },
): Promise<string> {
  if (!provider.enabledMethods().includes(p.method))
    throw new DomainError('METHOD_DISABLED', `Método ${p.method} não está activado`, 422);
  if (p.method === 'GPO' && !p.phoneNumber)
    throw new DomainError('PHONE_REQUIRED', 'Indique o número de telefone', 422);
  const existing = await tx.paymentIntent.findUnique({
    where: {
      organizationId_idempotencyKey: { organizationId: p.organizationId, idempotencyKey: p.idempotencyKey },
    },
  });
  if (existing) return existing.id;
  // REF: o número de referência é gerado pelo comerciante (doc. oficial AppyPay) e tem validade definida por nós.
  const ref =
    p.method === 'REF'
      ? {
          referenceNumber: generateReferenceNumber(),
          expiresAt: new Date(Date.now() + REF_VALIDITY_HOURS * 3600_000),
        }
      : {};
  const intent = await tx.paymentIntent.create({
    data: {
      organizationId: p.organizationId,
      purpose: p.purpose,
      campaignId: p.campaignId,
      campaignVersionId: p.campaignVersionId,
      amountMinor: BigInt(p.amountMinor),
      method: p.method,
      provider: provider.name,
      environment: provider.environment,
      merchantTransactionId: generateMerchantTransactionId(),
      phoneMasked: p.phoneNumber ? maskPhone(p.phoneNumber) : null,
      ...ref,
      idempotencyKey: p.idempotencyKey,
      createdById: p.userId,
    },
  });
  await audit(tx, {
    actorType: 'USER',
    actorUserId: p.userId,
    organizationId: p.organizationId,
    action: 'payment.intent_created',
    targetType: 'payment_intent',
    targetId: intent.id,
    data: { amount: p.amountMinor, method: p.method, purpose: p.purpose },
  });
  return intent.id;
}

/**
 * Cria a cobrança no fornecedor (fora de transacção). Em timeout/5xx/409 o estado fica UNKNOWN e NUNCA se cria
 * outra cobrança: a confirmação chega pelo webhook (que traz o id da cobrança) seguido de consulta oficial, ou
 * por reconciliação manual no portal AppyPay. A consulta por merchantTransactionId não está documentada.
 */
export async function dispatchCharge(
  db: PrismaClient,
  provider: PaymentProvider,
  intentId: string,
  phoneNumber?: string,
) {
  const intent = await db.paymentIntent.findUniqueOrThrow({ where: { id: intentId } });
  if (intent.status !== 'CREATED') return intent;
  const claimed = await db.paymentIntent.updateMany({
    where: { id: intentId, status: 'CREATED' },
    data: { status: 'PENDING', attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return db.paymentIntent.findUniqueOrThrow({ where: { id: intentId } });
  let result: ChargeResult | undefined;
  let error: IntegrationError | undefined;
  try {
    result = await provider.createCharge({
      merchantTransactionId: intent.merchantTransactionId,
      amountMinor: n(intent.amountMinor),
      currency: 'AOA',
      method: intent.method as PaymentMethod,
      description: intent.purpose === 'TOPUP' ? 'PM2 carregamento de saldo' : 'PM2 campanha publicitaria',
      phoneNumber: intent.method === 'GPO' ? phoneNumber : undefined,
      reference:
        intent.method === 'REF' && intent.referenceNumber && intent.expiresAt
          ? { number: intent.referenceNumber, dueDate: luandaLocalDateTime(intent.expiresAt) }
          : undefined,
    });
  } catch (e) {
    error =
      e instanceof IntegrationError
        ? e
        : new IntegrationError('Erro inesperado', 'TIMEOUT_UNKNOWN', provider.name);
  }
  await db.paymentTransaction.create({
    data: {
      paymentIntentId: intentId,
      kind: 'CREATE',
      httpStatus: result?.httpStatus,
      providerStatus: result?.providerStatus,
      responseSanitized: (result?.raw as any) ?? undefined,
      requestSanitized: sanitize({
        merchantTransactionId: intent.merchantTransactionId,
        amountMinor: n(intent.amountMinor),
        method: intent.method,
        phoneNumber,
        referenceNumber: intent.referenceNumber,
      }) as any,
      error: error?.message,
    },
  });
  const now = Date.now();
  if (error) {
    return db.paymentIntent.update({
      where: { id: intentId },
      data: {
        status:
          error.kind === 'VALIDATION' || error.kind === 'AUTH' || error.kind === 'PERMANENT'
            ? 'FAILED'
            : 'UNKNOWN',
        lastError: error.message,
        nextPollAt: new Date(now + 30_000),
      },
    });
  }
  const status = result!.status === 'SUCCEEDED' ? 'PENDING' : result!.status; // sucesso só após verificação dedicada
  return db.paymentIntent.update({
    where: { id: intentId },
    data: {
      status: TERMINAL_FAIL.includes(status) ? status : status === 'UNKNOWN' ? 'UNKNOWN' : 'PENDING',
      providerChargeId: result!.providerChargeId,
      referenceEntity: result!.reference?.entity,
      referenceNumber: result!.reference?.number ?? intent.referenceNumber,
      expiresAt:
        intent.expiresAt ?? result!.reference?.expiresAt ?? new Date(now + GPO_VALIDITY_MINUTES * 60_000),
      nextPollAt: new Date(now + (result!.status === 'SUCCEEDED' ? 1_000 : 20_000)),
    },
  });
}

export type ConfirmOutcome =
  'CONFIRMED' | 'ALREADY_CONFIRMED' | 'PENDING' | 'FAILED' | 'MISMATCH' | 'UNKNOWN';

/**
 * Verificação servidor-servidor e crédito idempotente. Valida ID, merchantTransactionId, moeda, valor e estado
 * terminal. Concorrência: lock da linha da intenção + chave idempotente no ledger.
 */
export async function verifyAndSettle(
  db: PrismaClient,
  provider: PaymentProvider,
  intentId: string,
  source: 'WEBHOOK' | 'POLL' | 'RECONCILE' | 'MANUAL',
  actorId?: string,
  opts: { candidateChargeId?: string } = {},
): Promise<ConfirmOutcome> {
  const intent = await db.paymentIntent.findUnique({ where: { id: intentId } });
  if (!intent) throw notFound('Pagamento');
  if (intent.status === 'SUCCEEDED') return 'ALREADY_CONFIRMED';
  if (intent.provider !== provider.name)
    throw new DomainError('PROVIDER_MISMATCH', 'Fornecedor diferente do configurado', 409);
  // Id a consultar: o guardado na criação; ou, se a criação ficou sem resposta, o id trazido pelo webhook
  // (não confiável — só serve para a consulta oficial, cujo merchantTransactionId tem de coincidir).
  const chargeId = intent.providerChargeId ?? opts.candidateChargeId;
  if (!chargeId) {
    const stale = Date.now() - intent.createdAt.getTime() > UNKNOWN_ALERT_AFTER_MS;
    await db.paymentIntent.update({
      where: { id: intentId },
      data: {
        nextPollAt: new Date(Date.now() + 15 * 60_000),
        ...(stale ? { lastError: 'Sem id da cobrança: aguarda webhook ou reconciliação manual' } : {}),
      },
    });
    if (stale && !intent.lastError?.startsWith('Sem id'))
      await db.$transaction((tx) =>
        notify(tx, {
          audience: 'ADMIN',
          type: 'admin.payment.no_charge_id',
          title: 'Pagamento sem confirmação do fornecedor',
          body: `${intent.merchantTransactionId}: confirmar no portal AppyPay`,
          link: '/admin/financeiro',
        }),
      );
    return 'UNKNOWN';
  }
  const usingCandidate = !intent.providerChargeId;
  let r: ChargeResult;
  try {
    r = await provider.getCharge({
      providerChargeId: chargeId,
      merchantTransactionId: intent.merchantTransactionId,
    });
  } catch (e) {
    await db.paymentTransaction.create({
      data: {
        paymentIntentId: intentId,
        kind: source === 'WEBHOOK' ? 'WEBHOOK' : 'STATUS_QUERY',
        error: (e as Error).message.slice(0, 500),
      },
    });
    await db.paymentIntent.update({
      where: { id: intentId },
      data: { lastError: (e as Error).message.slice(0, 500), nextPollAt: new Date(Date.now() + 60_000) },
    });
    return 'UNKNOWN';
  }
  await db.paymentTransaction.create({
    data: {
      paymentIntentId: intentId,
      kind: source === 'WEBHOOK' ? 'WEBHOOK' : 'STATUS_QUERY',
      httpStatus: r.httpStatus,
      providerStatus: r.providerStatus,
      responseSanitized: r.raw as any,
    },
  });

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payment_intents WHERE id = ${intentId} FOR UPDATE`;
    const cur = await tx.paymentIntent.findUniqueOrThrow({ where: { id: intentId } });
    if (cur.status === 'SUCCEEDED') return 'ALREADY_CONFIRMED' as const;
    const problems: string[] = [];
    if (usingCandidate && r.httpStatus === 404) return 'UNKNOWN' as const;
    if (
      usingCandidate
        ? r.merchantTransactionId !== cur.merchantTransactionId
        : r.merchantTransactionId && r.merchantTransactionId !== cur.merchantTransactionId
    )
      problems.push('merchantTransactionId diverge');
    if (cur.providerChargeId && r.providerChargeId && r.providerChargeId !== cur.providerChargeId)
      problems.push('ID da cobrança diverge');
    if (r.currency && r.currency !== 'AOA') problems.push(`moeda ${r.currency}`);
    if (r.status === 'SUCCEEDED') {
      if (r.amountMinor === undefined) problems.push('valor não reportado pelo fornecedor');
      else if (r.amountMinor !== n(cur.amountMinor))
        problems.push(`valor ${r.amountMinor} ≠ ${n(cur.amountMinor)}`);
    }
    if (problems.length) {
      await tx.paymentIntent.update({
        where: { id: intentId },
        data: { status: 'MISMATCH', lastError: problems.join('; ').slice(0, 500) },
      });
      await notify(tx, {
        audience: 'ADMIN',
        type: 'admin.payment.mismatch',
        title: 'Pagamento com divergência',
        body: `${cur.merchantTransactionId}: ${problems.join('; ')}`,
        link: `/admin/financeiro`,
      });
      await audit(tx, {
        actorType: source === 'WEBHOOK' ? 'WEBHOOK' : 'SYSTEM',
        organizationId: cur.organizationId,
        action: 'payment.mismatch',
        targetType: 'payment_intent',
        targetId: intentId,
        data: { problems },
      });
      return 'MISMATCH' as const;
    }
    if (r.status === 'SUCCEEDED') {
      const entry = await creditTopup(tx, {
        organizationId: cur.organizationId,
        amountMinor: n(cur.amountMinor),
        paymentIntentId: cur.id,
        createdById: actorId,
      });
      await tx.paymentIntent.update({
        where: { id: intentId },
        data: {
          status: 'SUCCEEDED',
          confirmedAt: new Date(),
          ledgerEntryId: entry.id,
          providerChargeId: cur.providerChargeId ?? chargeId,
          lastError: null,
          nextPollAt: null,
        },
      });
      await tx.receipt.create({
        data: {
          organizationId: cur.organizationId,
          paymentIntentId: cur.id,
          // Determinístico e único (1 recibo por intenção): sem corridas entre confirmações concorrentes.
          number: `PM2-R-${new Date().getUTCFullYear()}-${cur.id.slice(-12).toUpperCase()}`,
          amountMinor: cur.amountMinor,
          data: {
            method: cur.method,
            merchantTransactionId: cur.merchantTransactionId,
            environment: cur.environment,
            note: 'Recibo interno não fiscal',
          },
        },
      });
      await notify(tx, {
        organizationId: cur.organizationId,
        type: 'payment.confirmed',
        title: 'Pagamento confirmado',
        body: 'O seu pagamento foi confirmado e creditado.',
        link: '/app/carteira',
      });
      await audit(tx, {
        actorType: source === 'WEBHOOK' ? 'WEBHOOK' : source === 'MANUAL' ? 'ADMIN' : 'SYSTEM',
        actorUserId: actorId,
        organizationId: cur.organizationId,
        action: 'payment.confirmed',
        targetType: 'payment_intent',
        targetId: intentId,
        data: { amount: n(cur.amountMinor), source },
      });
      if (cur.purpose === 'CAMPAIGN' && cur.campaignId && cur.campaignVersionId) {
        await onCampaignPaymentConfirmed(tx, {
          organizationId: cur.organizationId,
          campaignId: cur.campaignId,
          campaignVersionId: cur.campaignVersionId,
        });
      }
      return 'CONFIRMED' as const;
    }
    if (TERMINAL_FAIL.includes(r.status)) {
      await tx.paymentIntent.update({
        where: { id: intentId },
        data: { status: r.status, nextPollAt: null },
      });
      await notify(tx, {
        organizationId: cur.organizationId,
        type: 'payment.failed',
        title: 'Pagamento não concluído',
        body: `Estado: ${r.status}. Pode tentar novamente.`,
        link: '/app/carteira',
      });
      if (cur.purpose === 'CAMPAIGN' && cur.campaignId) {
        const c = await tx.campaign.findUnique({ where: { id: cur.campaignId } });
        if (c?.status === 'AGUARDANDO_PAGAMENTO') {
          await tx.campaign.update({ where: { id: c.id }, data: { status: 'RASCUNHO' } });
          await tx.campaignStatusHistory.create({
            data: {
              campaignId: c.id,
              fromStatus: 'AGUARDANDO_PAGAMENTO',
              toStatus: 'RASCUNHO',
              actorType: 'SYSTEM',
              reason: `Pagamento ${r.status}`,
            },
          });
        }
      }
      return 'FAILED' as const;
    }
    const expired = cur.expiresAt && cur.expiresAt.getTime() < Date.now() - 3600_000;
    await tx.paymentIntent.update({
      where: { id: intentId },
      data: {
        status: r.status === 'UNKNOWN' ? 'UNKNOWN' : 'PENDING',
        attempts: { increment: 1 },
        nextPollAt: new Date(Date.now() + Math.min(3600_000, 15_000 * 2 ** Math.min(cur.attempts, 8))),
      },
    });
    if (expired)
      await notify(tx, {
        audience: 'ADMIN',
        type: 'admin.payment.stale',
        title: 'Pagamento pendente após expiração',
        body: cur.merchantTransactionId,
        link: '/admin/financeiro',
      });
    return r.status === 'UNKNOWN' ? ('UNKNOWN' as const) : ('PENDING' as const);
  });
}

/** Webhook: persiste o evento (deduplicado), localiza a intenção e confirma por consulta oficial. */
export async function handleAppyPayWebhook(
  db: PrismaClient,
  provider: PaymentProvider,
  ids: {
    providerChargeId?: string;
    merchantTransactionId?: string;
    reportedStatus?: string;
    dedupeKey: string;
  },
  payloadSanitized: unknown,
): Promise<{ status: string; outcome?: ConfirmOutcome }> {
  let event;
  try {
    event = await db.webhookEvent.create({
      data: {
        provider: 'APPYPAY',
        dedupeKey: ids.dedupeKey,
        payloadSanitized: (payloadSanitized ?? {}) as any,
      },
    });
  } catch {
    const prior = await db.webhookEvent.findUnique({
      where: { provider_dedupeKey: { provider: 'APPYPAY', dedupeKey: ids.dedupeKey } },
    });
    if (prior && prior.status !== 'FAILED') return { status: 'DUPLICATE' };
    event = prior!;
  }
  const or = [] as any[];
  if (ids.merchantTransactionId) or.push({ merchantTransactionId: ids.merchantTransactionId });
  if (ids.providerChargeId) or.push({ providerChargeId: ids.providerChargeId });
  const intent = or.length ? await db.paymentIntent.findFirst({ where: { OR: or } }) : null;
  if (!intent) {
    await db.webhookEvent.update({
      where: { id: event.id },
      data: { status: 'IGNORED', error: 'Intenção não encontrada', processedAt: new Date() },
    });
    return { status: 'IGNORED' };
  }
  try {
    const outcome = await verifyAndSettle(db, provider, intent.id, 'WEBHOOK', undefined, {
      candidateChargeId: ids.providerChargeId,
    });
    await db.webhookEvent.update({
      where: { id: event.id },
      data: {
        status: outcome === 'MISMATCH' ? 'MISMATCH' : 'PROCESSED',
        paymentIntentId: intent.id,
        processedAt: new Date(),
      },
    });
    return { status: 'PROCESSED', outcome };
  } catch (e) {
    await db.webhookEvent.update({
      where: { id: event.id },
      data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) },
    });
    throw e;
  }
}

/** Polling com backoff de intenções pendentes/desconhecidas (worker). */
export async function pollPendingPayments(db: PrismaClient, provider: PaymentProvider, limit = 20) {
  const due = await db.paymentIntent.findMany({
    where: {
      status: { in: ['PENDING', 'UNKNOWN'] },
      provider: provider.name,
      nextPollAt: { lte: new Date() },
    },
    orderBy: { nextPollAt: 'asc' },
    take: limit,
  });
  const results: Record<string, ConfirmOutcome> = {};
  for (const i of due) results[i.id] = await verifyAndSettle(db, provider, i.id, 'POLL');
  return results;
}
