import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { CoreModule } from './common/core.module';
import { CsrfGuard, OrgGuard, PermissionGuard, SessionGuard } from './common/guards';
import { AdminController } from './modules/admin/admin.controller';
import { AuthController } from './modules/auth/auth.controller';
import { AuthService } from './modules/auth/auth.service';
import { CampaignsController } from './modules/campaigns/campaigns.controller';
import { CreativesController } from './modules/creatives/creatives.controller';
import { IntegrationsController } from './modules/integrations/integrations.controller';
import {
  DevController,
  HealthController,
  LeadsSupportController,
  NotificationsController,
  ReportsController,
} from './modules/misc/misc.controller';
import { OnboardingController } from './modules/onboarding/onboarding.controller';
import { OrgsController } from './modules/orgs/orgs.controller';
import { ProfileController } from './modules/profile/profile.controller';
import { WalletController } from './modules/wallet/wallet.controller';
import { WebhooksController } from './modules/webhooks/webhooks.controller';

@Module({
  imports: [
    CoreModule,
    ThrottlerModule.forRoot({
      throttlers: [
        { name: 'default', ttl: 60_000, limit: Number(process.env.API_RATE_LIMIT_PER_MIN ?? 300) },
      ],
      // Só em testes automatizados (proibido em produção pelo loadConfig).
      skipIf: () => process.env.THROTTLE_DISABLED === 'true',
    }),
  ],
  controllers: [
    AuthController,
    OrgsController,
    ProfileController,
    OnboardingController,
    CreativesController,
    CampaignsController,
    WalletController,
    WebhooksController,
    IntegrationsController,
    NotificationsController,
    ReportsController,
    LeadsSupportController,
    AdminController,
    HealthController,
    DevController,
  ],
  providers: [
    AuthService,
    // Ordem: rate limit → sessão → CSRF → organização → RBAC interno.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: OrgGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class AppModule {}
