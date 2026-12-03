import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { onboardingUpdateSchema } from '@pm2/contracts';
import { onboardingState, restartOnboarding, saveOnboarding } from '@pm2/domain';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, RequireOrg } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { Z } from '../../common/zod.pipe';

/** Tutorial interactivo de primeira utilização: progresso por utilizador e organização activa. */
@ApiTags('onboarding')
@RequireOrg()
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly db: PrismaService) {}

  @Get()
  get(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext) {
    return onboardingState(this.db, u.id, org.id);
  }

  @Put()
  save(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Body(Z(onboardingUpdateSchema)) b: any) {
    return saveOnboarding(this.db, u.id, org.id, b);
  }

  @HttpCode(200)
  @Post('restart')
  restart(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext) {
    return restartOnboarding(this.db, u.id, org.id);
  }
}
