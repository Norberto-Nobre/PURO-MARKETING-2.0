import { Controller, HttpCode, Inject, Logger, Post, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AppConfig } from '@pm2/config';
import { handleAppyPayWebhook } from '@pm2/domain';
import { PaymentProvider, extractWebhookIdentifiers, sanitize, verifyCallbackToken } from '@pm2/integrations';
import { AppRequest, Public, SkipCsrf } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { APP_CONFIG, PAYMENT_PROVIDER } from '../../common/tokens';

/**
 * Webhooks públicos isolados das sessões (sem cookies, sem CSRF), com rate limit e corpo bruto preservado.
 * Resposta 200 rápida e neutra; o crédito depende SEMPRE da consulta servidor-servidor.
 */
@ApiTags('webhooks')
@Public()
@SkipCsrf()
@Controller('webhooks')
export class WebhooksController {
  private readonly log = new Logger('Webhook');
  constructor(
    private readonly db: PrismaService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @HttpCode(200)
  @Post('appypay')
  async appypay(@Req() req: AppRequest, @Query('token') token?: string) {
    if (
      !verifyCallbackToken(this.cfg.APPYPAY_WEBHOOK_SECRET, typeof token === 'string' ? token : undefined)
    ) {
      this.log.warn('Webhook AppyPay com token de callback inválido');
      return { received: false };
    }
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    if (raw.length > 64 * 1024) return { received: false };
    const ids = extractWebhookIdentifiers(req.body, raw);
    try {
      const r = await handleAppyPayWebhook(this.db, this.payments, ids, sanitize(req.body));
      return { received: true, status: r.status };
    } catch (e) {
      this.log.error(`Falha a processar webhook: ${(e as Error).message}`);
      return { received: true, status: 'QUEUED_FOR_RETRY' };
    }
  }
}
