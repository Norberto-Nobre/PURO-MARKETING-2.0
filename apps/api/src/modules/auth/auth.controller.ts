import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AppConfig } from '@pm2/config';
import {
  forgotPasswordSchema,
  loginSchema,
  mfaVerifySchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from '@pm2/contracts';
import { randomToken } from '@pm2/domain';
import {
  AppRequest,
  AuthSession,
  AuthUser,
  ClientIp,
  CurrentSession,
  CurrentUser,
  Public,
} from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { APP_CONFIG, CSRF_COOKIE, SESSION_COOKIE } from '../../common/tokens';
import { Z } from '../../common/zod.pipe';
import { AuthService } from './auth.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  private cookieOpts(maxAgeMs?: number) {
    return {
      httpOnly: true,
      secure: this.cfg.isProduction,
      sameSite: 'lax' as const,
      path: '/',
      maxAge: maxAgeMs,
    };
  }

  /** Emite o cookie CSRF (double-submit). Chamado pelo frontend no arranque. */
  @Public()
  @Get('csrf')
  csrf(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    let token = req.cookies?.[CSRF_COOKIE];
    if (typeof token !== 'string' || token.length < 16) {
      token = randomToken(24);
      res.cookie(CSRF_COOKIE, token, {
        httpOnly: false,
        secure: this.cfg.isProduction,
        sameSite: 'lax',
        path: '/',
      });
    }
    return { csrfToken: token };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  async register(@Body(Z(registerSchema)) body: any, @ClientIp() ip: string | null) {
    await this.auth.register(body, ip);
    return {
      ok: true,
      message: 'Se o e-mail for válido, receberá uma ligação de confirmação. Já pode entrar.',
    };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  async login(
    @Body(Z(loginSchema)) body: any,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.auth.login(body.email, body.password, body.mfaCode, {
      ip: req.ip ?? null,
      ua: req.headers['user-agent'],
      remember: body.remember,
    });
    // Sem "Manter sessão iniciada": cookie de sessão (apagado ao fechar o navegador); o servidor expira em 12 h.
    res.cookie(
      SESSION_COOKIE,
      r.token,
      this.cookieOpts(r.persistent ? r.expiresAt.getTime() - Date.now() : undefined),
    );
    return { ok: true, isInternal: r.isInternal, mfaEnabled: r.mfaEnabled };
  }

  @HttpCode(200)
  @Post('logout')
  async logout(@CurrentSession() s: AuthSession, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(s.id);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  async me(@CurrentUser() u: AuthUser, @CurrentSession() s: AuthSession) {
    const memberships = await this.db.membership.findMany({
      where: { userId: u.id, status: 'ACTIVE' },
      include: { organization: { select: { id: true, name: true, status: true } } },
    });
    return {
      user: {
        id: u.id,
        email: u.email,
        name: u.name,
        emailVerified: u.emailVerified,
        mfaEnabled: u.mfaEnabled,
        internalRoles: u.internalRoles,
        permissions: u.permissions,
      },
      session: { mfaVerified: s.mfaVerified, activeOrganizationId: s.activeOrganizationId },
      organizations: memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        status: m.organization.status,
        role: m.role,
      })),
    };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('verify-email')
  async verify(@Body(Z(verifyEmailSchema)) body: { token: string }) {
    await this.auth.verifyEmail(body.token);
    return { ok: true };
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @HttpCode(200)
  @Post('resend-verification')
  async resend(@CurrentUser() u: AuthUser) {
    if (!u.emailVerified) await this.auth.sendVerification(u.id, u.email);
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Post('forgot-password')
  async forgot(@Body(Z(forgotPasswordSchema)) body: { email: string }) {
    await this.auth.forgot(body.email);
    return { ok: true, message: 'Se existir uma conta, enviámos instruções para o e-mail.' };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Post('reset-password')
  async reset(@Body(Z(resetPasswordSchema)) body: { token: string; password: string }) {
    await this.auth.reset(body.token, body.password);
    return { ok: true };
  }

  @Post('mfa/setup')
  mfaSetup(@CurrentUser() u: AuthUser) {
    return this.auth.mfaSetup(u.id, u.email);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('mfa/enable')
  async mfaEnable(
    @CurrentUser() u: AuthUser,
    @CurrentSession() s: AuthSession,
    @Body(Z(mfaVerifySchema)) body: { code: string },
  ) {
    await this.auth.mfaEnable(u.id, s.id, body.code);
    return { ok: true };
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('mfa/verify')
  async mfaVerify(
    @CurrentUser() u: AuthUser,
    @CurrentSession() s: AuthSession,
    @Body(Z(mfaVerifySchema)) body: { code: string },
  ) {
    await this.auth.mfaVerify(u.id, s.id, body.code);
    return { ok: true };
  }

  @Get('sessions')
  async sessions(@CurrentUser() u: AuthUser, @CurrentSession() s: AuthSession) {
    const list = await this.db.session.findMany({
      where: { userId: u.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
    });
    return list.map((x) => ({
      id: x.id,
      current: x.id === s.id,
      ip: x.ip,
      userAgent: x.userAgent,
      createdAt: x.createdAt,
      lastSeenAt: x.lastSeenAt,
    }));
  }

  @Delete('sessions/:id')
  async revoke(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.db.session.updateMany({ where: { id, userId: u.id }, data: { revokedAt: new Date() } });
    return { ok: true };
  }
}
