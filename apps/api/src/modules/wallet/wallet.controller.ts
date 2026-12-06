import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { topupSchema } from '@pm2/contracts';
import { n } from '@pm2/database';
import {
  DomainError,
  createPaymentIntentTx,
  dispatchCharge,
  ledgerBalances,
  verifyAndSettle,
} from '@pm2/domain';
import { PaymentProvider } from '@pm2/integrations';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, RequireOrg } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { PAYMENT_PROVIDER } from '../../common/tokens';
import { Z } from '../../common/zod.pipe';
import { serializeIntent } from '../../common/serializers';

const TYPE_LABEL: Record<string, string> = {
  TOPUP: 'Carregamento',
  RESERVE: 'Reserva para campanha',
  CONSUME: 'Consumo',
  RELEASE: 'Libertação',
  ADJUSTMENT: 'Ajuste',
};

@ApiTags('wallet')
@RequireOrg()
@Controller()
export class WalletController {
  constructor(
    private readonly db: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
  ) {}

  @Get('wallet')
  async wallet(@CurrentOrg() org: OrgContext) {
    const b = await ledgerBalances(this.db, org.id);
    const pending = await this.db.paymentIntent.aggregate({
      where: { organizationId: org.id, status: { in: ['PENDING', 'UNKNOWN', 'CREATED'] } },
      _sum: { amountMinor: true },
      _count: true,
    });
    // Montantes consumidos e liquidados (só leitura das reservas; o saldo continua a vir do ledger).
    const res = await this.db.reservation.aggregate({
      where: { organizationId: org.id },
      _sum: { consumedMinor: true, refundedMinor: true },
    });
    const settled = await this.db.campaignSettlement.findMany({
      where: { organizationId: org.id, status: 'SETTLED' },
      select: { reservationId: true },
    });
    const settledRes = await this.db.reservation.aggregate({
      where: { organizationId: org.id, id: { in: settled.map((x) => x.reservationId) } },
      _sum: { consumedMinor: true, refundedMinor: true },
    });
    return {
      currency: 'AOA',
      availableMinor: b.available,
      reservedMinor: b.reserved,
      consumedMinor: n(res._sum.consumedMinor) - n(res._sum.refundedMinor),
      settledMinor: n(settledRes._sum.consumedMinor) - n(settledRes._sum.refundedMinor),
      pendingMinor: n(pending._sum.amountMinor),
      pendingCount: pending._count,
      paymentMethods: this.payments.enabledMethods(),
      paymentEnvironment: this.payments.environment,
      disclaimer:
        'Crédito pré-pago para serviços publicitários da PM2.0. Não é conta bancária nem permite transferências.',
    };
  }

  @Get('wallet/transactions')
  async transactions(@CurrentOrg() org: OrgContext, @Query('page') page = '1') {
    const p = Math.max(1, Math.min(1000, Number(page) || 1));
    const rows = await this.db.$queryRaw<
      {
        id: string;
        type: string;
        description: string;
        created_at: Date;
        reference_type: string | null;
        reference_id: string | null;
        avail: bigint | null;
        res: bigint | null;
      }[]
    >`
      SELECT e.id, e.type, e.description, e.created_at, e.reference_type, e.reference_id,
        SUM(CASE WHEN a.code = 'CLIENT_AVAILABLE' THEN l.amount_minor ELSE 0 END) AS avail,
        SUM(CASE WHEN a.code = 'CLIENT_RESERVED' THEN l.amount_minor ELSE 0 END) AS res
      FROM ledger_entries e JOIN ledger_lines l ON l.entry_id = e.id JOIN ledger_accounts a ON a.id = l.account_id
      WHERE e.organization_id = ${org.id} AND a.scope_key = ${org.id}
      GROUP BY e.id, e.type, e.description, e.created_at, e.reference_type, e.reference_id
      ORDER BY e.created_at DESC LIMIT 50 OFFSET ${(p - 1) * 50}`;
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      typeLabel: TYPE_LABEL[r.type] ?? r.type,
      description: r.description,
      at: r.created_at,
      availableDeltaMinor: 0 - Number(r.avail ?? 0) || 0,
      reservedDeltaMinor: 0 - Number(r.res ?? 0) || 0,
    }));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('wallet/topup')
  async topup(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Body(Z(topupSchema)) body: any) {
    if (org.role === 'COLLABORATOR')
      throw new DomainError('ROLE', 'Apenas proprietário ou administrador podem carregar saldo', 403);
    const id = await this.db.$transaction((tx) =>
      createPaymentIntentTx(tx, this.payments, {
        organizationId: org.id,
        userId: u.id,
        purpose: 'TOPUP',
        amountMinor: body.amountMinor,
        method: body.method,
        phoneNumber: body.phoneNumber,
        idempotencyKey: body.idempotencyKey,
      }),
    );
    return serializeIntent(await dispatchCharge(this.db, this.payments, id, body.phoneNumber));
  }

  @Get('payments')
  async list(@CurrentOrg() org: OrgContext) {
    const rows = await this.db.paymentIntent.findMany({
      where: { organizationId: org.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map(serializeIntent);
  }

  @Get('payments/:id')
  async get(@CurrentOrg() org: OrgContext, @Param('id') id: string) {
    const i = await this.db.paymentIntent.findFirst({ where: { id, organizationId: org.id } });
    if (!i) throw new DomainError('NOT_FOUND', 'Pagamento não encontrado', 404);
    return serializeIntent(i);
  }

  /** Consulta o estado oficial no fornecedor (nunca confia no redirect do navegador). */
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @HttpCode(200)
  @Post('payments/:id/refresh')
  async refresh(@CurrentOrg() org: OrgContext, @Param('id') id: string) {
    const i = await this.db.paymentIntent.findFirst({ where: { id, organizationId: org.id } });
    if (!i) throw new DomainError('NOT_FOUND', 'Pagamento não encontrado', 404);
    if (['PENDING', 'UNKNOWN'].includes(i.status)) await verifyAndSettle(this.db, this.payments, id, 'POLL');
    return serializeIntent(await this.db.paymentIntent.findUniqueOrThrow({ where: { id } }));
  }

  @Get('receipts')
  async receipts(@CurrentOrg() org: OrgContext) {
    const rows = await this.db.receipt.findMany({
      where: { organizationId: org.id },
      orderBy: { issuedAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      type: r.type,
      amountMinor: n(r.amountMinor),
      issuedAt: r.issuedAt,
      note: 'Recibo interno não fiscal. Documentos fiscais dependem de integração certificada.',
    }));
  }
}
