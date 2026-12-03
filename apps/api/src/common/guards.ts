import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'crypto';
import { Permission } from '@pm2/contracts';
import { sha256 } from '@pm2/domain';
import { AppRequest, IS_PUBLIC, ORG_ROLES, PERMISSIONS, SKIP_CSRF } from './context';
import { PrismaService } from './prisma.service';
import { CSRF_COOKIE, CSRF_HEADER, ORG_HEADER, SESSION_COOKIE } from './tokens';

const SESSION_IDLE_MS = 7 * 24 * 3600_000;
/** A administração exige nova confirmação MFA após este período (sessões de 30 dias não mantêm o MFA indefinidamente). */
export const ADMIN_MFA_MAX_AGE_MS = 12 * 3600_000;

/** Autenticação por sessão (cookie httpOnly). Carrega utilizador, papéis internos e permissões. */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: PrismaService,
  ) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    const token = req.cookies?.[SESSION_COOKIE];
    if (token && typeof token === 'string' && token.length < 200) {
      const s = await this.db.session.findUnique({
        where: { tokenHash: sha256(token) },
        include: {
          user: {
            include: {
              roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
            },
          },
        },
      });
      const now = Date.now();
      if (
        s &&
        !s.revokedAt &&
        s.expiresAt.getTime() > now &&
        now - s.lastSeenAt.getTime() < SESSION_IDLE_MS &&
        s.user.status === 'ACTIVE' &&
        !s.user.deletedAt
      ) {
        const perms = new Set<Permission>();
        for (const ur of s.user.roles)
          for (const rp of ur.role.permissions) perms.add(rp.permission.key as Permission);
        req.user = {
          id: s.user.id,
          email: s.user.email,
          name: s.user.name,
          emailVerified: !!s.user.emailVerifiedAt,
          mfaEnabled: !!s.user.mfaEnabledAt,
          internalRoles: s.user.roles.map((r) => r.role.key),
          permissions: [...perms],
        };
        const mfaFresh = !!s.mfaVerifiedAt && now - s.mfaVerifiedAt.getTime() < ADMIN_MFA_MAX_AGE_MS;
        req.session = {
          id: s.id,
          mfaVerified: s.mfaVerified && mfaFresh,
          activeOrganizationId: s.activeOrganizationId,
        };
        if (now - s.lastSeenAt.getTime() > 5 * 60_000)
          await this.db.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
      }
    }
    if (isPublic) return true;
    if (!req.user)
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Sessão inválida ou expirada' });
    return true;
  }
}

/** CSRF double-submit: cookie não-httpOnly + cabeçalho igual em métodos que alteram estado. */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    if (this.reflector.getAllAndOverride<boolean>(SKIP_CSRF, [ctx.getHandler(), ctx.getClass()])) return true;
    const c = req.cookies?.[CSRF_COOKIE];
    const h = req.headers[CSRF_HEADER];
    if (
      typeof c !== 'string' ||
      typeof h !== 'string' ||
      c.length < 16 ||
      c.length !== h.length ||
      !timingSafeEqual(Buffer.from(c), Buffer.from(h))
    ) {
      throw new ForbiddenException({ code: 'CSRF', message: 'Token CSRF inválido. Recarregue a página.' });
    }
    return true;
  }
}

/** Contexto de organização: nunca aceita organization_id sem membership activa verificada no servidor. */
@Injectable()
export class OrgGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: PrismaService,
  ) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.getAllAndOverride<string[]>(ORG_ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (!roles) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (!req.user) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Sessão inválida' });
    const header = req.headers[ORG_HEADER];
    const orgId = (typeof header === 'string' && header) || req.session?.activeOrganizationId;
    if (!orgId) throw new ForbiddenException({ code: 'NO_ORG', message: 'Seleccione uma organização' });
    const m = await this.db.membership.findUnique({
      where: { userId_organizationId: { userId: req.user.id, organizationId: orgId } },
      include: { organization: true },
    });
    if (!m || m.status !== 'ACTIVE' || m.organization.deletedAt)
      throw new ForbiddenException({ code: 'NOT_MEMBER', message: 'Sem acesso a esta organização' });
    // Organização suspensa: acesso apenas de leitura (nenhuma operação que altere estado ou gaste dinheiro).
    if (m.organization.status === 'SUSPENDED' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method))
      throw new ForbiddenException({
        code: 'ORG_SUSPENDED',
        message: 'Organização suspensa: apenas consulta. Contacte o suporte.',
      });
    if (!roles.includes(m.role))
      throw new ForbiddenException({ code: 'ROLE', message: 'Permissões insuficientes nesta organização' });
    req.org = { id: orgId, role: m.role as any };
    return true;
  }
}

/** RBAC interno + MFA obrigatório para administração. */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext): boolean {
    const needed = this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!needed?.length) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    if (!req.user) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Sessão inválida' });
    if (!req.user.internalRoles.length)
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Acesso reservado à equipa Puro Marketing',
      });
    if (!req.user.mfaEnabled)
      throw new ForbiddenException({
        code: 'MFA_SETUP_REQUIRED',
        message: 'Active a autenticação de dois factores para aceder à administração',
      });
    if (!req.session?.mfaVerified)
      throw new ForbiddenException({ code: 'MFA_REQUIRED', message: 'Confirme o código de dois factores' });
    const missing = needed.filter((p) => !req.user!.permissions.includes(p));
    if (missing.length)
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Permissão insuficiente',
        details: { missing },
      });
    return true;
  }
}
