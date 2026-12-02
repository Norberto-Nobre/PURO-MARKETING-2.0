import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { OrgRole, Permission } from '@pm2/contracts';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  internalRoles: string[];
  permissions: Permission[];
}
export interface AuthSession {
  id: string;
  mfaVerified: boolean;
  activeOrganizationId: string | null;
}
export interface OrgContext {
  id: string;
  role: OrgRole;
}
export type AppRequest = Request & {
  user?: AuthUser;
  session?: AuthSession;
  org?: OrgContext;
  rawBody?: Buffer;
};

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const SKIP_CSRF = 'skipCsrf';
export const SkipCsrf = () => SetMetadata(SKIP_CSRF, true);
export const PERMISSIONS = 'permissions';
/** RBAC interno no servidor (nunca apenas no menu). Exige também MFA verificado na sessão. */
export const RequirePermissions = (...p: Permission[]) => SetMetadata(PERMISSIONS, p);
export const ORG_ROLES = 'orgRoles';
/** Exige organização activa com membership verificada; opcionalmente papéis mínimos. */
export const RequireOrg = (...roles: OrgRole[]) =>
  SetMetadata(ORG_ROLES, roles.length ? roles : ['OWNER', 'ADMIN', 'COLLABORATOR']);

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => (ctx.switchToHttp().getRequest() as AppRequest).user!,
);
export const CurrentSession = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => (ctx.switchToHttp().getRequest() as AppRequest).session!,
);
export const CurrentOrg = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => (ctx.switchToHttp().getRequest() as AppRequest).org!,
);
export const ClientIp = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => (ctx.switchToHttp().getRequest() as AppRequest).ip ?? null,
);
