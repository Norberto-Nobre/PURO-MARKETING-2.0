import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '@pm2/config';
import nodemailer from 'nodemailer';
import { APP_CONFIG } from './tokens';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
}

/**
 * E-mail transaccional. Desligado por defeito (EMAIL_DELIVERY_ENABLED=false): nenhum e-mail é enviado em testes.
 * Em development/test as mensagens ficam numa caixa de saída em memória, acessível só pelo endpoint /api/dev.
 */
@Injectable()
export class MailerService {
  private readonly log = new Logger('Mailer');
  readonly outbox: (OutgoingMail & { at: Date })[] = [];
  private transport?: ReturnType<typeof nodemailer.createTransport>;

  constructor(@Inject(APP_CONFIG) private readonly cfg: AppConfig) {
    if (cfg.EMAIL_DELIVERY_ENABLED) {
      this.transport = nodemailer.createTransport({
        host: cfg.SMTP_HOST,
        port: cfg.SMTP_PORT,
        secure: cfg.SMTP_PORT === 465,
        auth: cfg.SMTP_USER ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASSWORD } : undefined,
      });
    }
  }

  async send(m: OutgoingMail): Promise<'SENT' | 'DISABLED' | 'FAILED'> {
    if (!this.transport) {
      if (this.cfg.isTestLike) {
        this.outbox.push({ ...m, at: new Date() });
        if (this.outbox.length > 200) this.outbox.shift();
      }
      return 'DISABLED';
    }
    try {
      await this.transport.sendMail({ from: this.cfg.SMTP_FROM, to: m.to, subject: m.subject, text: m.text });
      return 'SENT';
    } catch (e) {
      this.log.warn(`Falha SMTP: ${(e as Error).message}`);
      return 'FAILED';
    }
  }
}
