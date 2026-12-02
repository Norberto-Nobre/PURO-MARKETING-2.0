import { Global, Module } from '@nestjs/common';
import { loadConfig } from '@pm2/config';
import { buildAdapterFactory, buildPaymentProvider, buildStorage, keyRingFromEnv } from '@pm2/domain';
import { MailerService } from './mailer.service';
import { PrismaService } from './prisma.service';
import { ADAPTERS, APP_CONFIG, KEY_RING, PAYMENT_PROVIDER, STORAGE } from './tokens';

@Global()
@Module({
  providers: [
    { provide: APP_CONFIG, useFactory: () => loadConfig(process.env) },
    PrismaService,
    MailerService,
    {
      provide: PAYMENT_PROVIDER,
      inject: [APP_CONFIG, PrismaService],
      useFactory: (c, db) => buildPaymentProvider(c, db),
    },
    { provide: ADAPTERS, inject: [APP_CONFIG], useFactory: (c) => buildAdapterFactory(c) },
    { provide: STORAGE, inject: [APP_CONFIG], useFactory: (c) => buildStorage(c) },
    {
      provide: KEY_RING,
      inject: [APP_CONFIG],
      useFactory: (c) =>
        c.TOKEN_ENCRYPTION_KEY
          ? keyRingFromEnv(c.TOKEN_ENCRYPTION_KEY, c.TOKEN_ENCRYPTION_KEY_PREVIOUS)
          : null,
    },
  ],
  exports: [APP_CONFIG, PrismaService, MailerService, PAYMENT_PROVIDER, ADAPTERS, STORAGE, KEY_RING],
})
export class CoreModule {}
