import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { inviteSchema, organizationCreateSchema } from '@pm2/contracts';
import { DomainError, audit, randomToken, sha256 } from '@pm2/domain';
import {
  AuthSession,
  AuthUser,
  CurrentOrg,
  CurrentSession,
  CurrentUser,
  OrgContext,
  RequireOrg,
} from '../../common/context';
import { MailerService } from '../../common/mailer.service';
import { PrismaService } from '../../common/prisma.service';
import { Z } from '../../common/zod.pipe';

@ApiTags('organizations')
@Controller()
export class OrgsController {
  constructor(
    private readonly db: PrismaService,
    private readonly mailer: MailerService,
  ) {}

  @Get('organizations')
  async list(@CurrentUser() u: AuthUser) {
    const ms = await this.db.membership.findMany({
      where: { userId: u.id, status: 'ACTIVE' },
      include: { organization: true },
    });
    return ms.map((m) => ({
      id: m.organizationId,
      name: m.organization.name,
      role: m.role,
      status: m.organization.status,
      accountType: m.organization.accountType,
      createdAt: m.organization.createdAt,
    }));
  }

  @Post('organizations')
  async create(@CurrentUser() u: AuthUser, @Body(Z(organizationCreateSchema)) body: { name: string }) {
    const org = await this.db.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: body.name } });
      await tx.membership.create({ data: { userId: u.id, organizationId: org.id, role: 'OWNER' } });
      await tx.wallet.create({ data: { organizationId: org.id } });
      await audit(tx, {
        actorType: 'USER',
        actorUserId: u.id,
        organizationId: org.id,
        action: 'org.create',
        targetType: 'organization',
        targetId: org.id,
      });
      return org;
    });
    return { id: org.id, name: org.name };
  }

  @HttpCode(200)
  @Post('organizations/:id/activate')
  async activate(@CurrentUser() u: AuthUser, @CurrentSession() s: AuthSession, @Param('id') id: string) {
    const m = await this.db.membership.findUnique({
      where: { userId_organizationId: { userId: u.id, organizationId: id } },
    });
    if (!m || m.status !== 'ACTIVE')
      throw new DomainError('NOT_MEMBER', 'Sem acesso a esta organização', 403);
    await this.db.session.update({ where: { id: s.id }, data: { activeOrganizationId: id } });
    return { ok: true };
  }

  @RequireOrg()
  @Get('memberships')
  async members(@CurrentOrg() org: OrgContext) {
    const ms = await this.db.membership.findMany({
      where: { organizationId: org.id },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const invites = await this.db.invitation.findMany({
      where: { organizationId: org.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    return {
      members: ms.map((m) => ({
        id: m.id,
        userId: m.userId,
        name: m.user.name,
        email: m.user.email,
        role: m.role,
        status: m.status,
      })),
      invitations: invites.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expiresAt })),
    };
  }

  @RequireOrg('OWNER', 'ADMIN')
  @Post('memberships/invite')
  async invite(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @Body(Z(inviteSchema)) body: { email: string; role: string },
    @Req() req: any,
  ) {
    const token = randomToken();
    await this.db.invitation.create({
      data: {
        organizationId: org.id,
        email: body.email,
        role: body.role,
        tokenHash: sha256(token),
        invitedById: u.id,
        expiresAt: new Date(Date.now() + 7 * 86400_000),
      },
    });
    await this.mailer.send({
      to: body.email,
      subject: 'PM2.0 — convite para equipa',
      text: `Foi convidado(a) para uma organização na PM2.0. Aceite em: ${process.env.FRONTEND_URL ?? ''}/convite?token=${token}`,
    });
    await this.db.auditLog.create({
      data: {
        actorType: 'USER',
        actorUserId: u.id,
        organizationId: org.id,
        action: 'org.invite',
        data: { email: body.email, role: body.role },
        ip: req.ip,
      },
    });
    return { ok: true };
  }

  @HttpCode(200)
  @Post('memberships/accept')
  async accept(@CurrentUser() u: AuthUser, @Body() body: { token?: string }) {
    if (typeof body?.token !== 'string' || body.token.length < 20)
      throw new DomainError('TOKEN_INVALID', 'Convite inválido', 400);
    const inv = await this.db.invitation.findUnique({ where: { tokenHash: sha256(body.token) } });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date())
      throw new DomainError('TOKEN_INVALID', 'Convite inválido ou expirado', 400);
    if (inv.email.toLowerCase() !== u.email.toLowerCase())
      throw new DomainError('INVITE_EMAIL', 'Este convite foi enviado para outro e-mail', 403);
    await this.db.$transaction([
      this.db.membership.upsert({
        where: { userId_organizationId: { userId: u.id, organizationId: inv.organizationId } },
        update: { role: inv.role, status: 'ACTIVE' },
        create: { userId: u.id, organizationId: inv.organizationId, role: inv.role },
      }),
      this.db.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } }),
    ]);
    return { ok: true, organizationId: inv.organizationId };
  }

  @RequireOrg('OWNER', 'ADMIN')
  @HttpCode(200)
  @Post('memberships/:id/suspend')
  async suspend(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Param('id') id: string) {
    const m = await this.db.membership.findFirst({ where: { id, organizationId: org.id } });
    if (!m) throw new DomainError('NOT_FOUND', 'Membro não encontrado', 404);
    if (m.role === 'OWNER') throw new DomainError('OWNER', 'Não é possível suspender o proprietário', 409);
    await this.db.membership.update({
      where: { id },
      data: { status: m.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' },
    });
    await this.db.auditLog.create({
      data: {
        actorType: 'USER',
        actorUserId: u.id,
        organizationId: org.id,
        action: 'org.member_toggle',
        targetType: 'membership',
        targetId: id,
      },
    });
    return { ok: true };
  }

  @RequireOrg('OWNER', 'ADMIN')
  @Delete('memberships/invitations/:id')
  async revokeInvite(@CurrentOrg() org: OrgContext, @Param('id') id: string) {
    await this.db.invitation.updateMany({
      where: { id, organizationId: org.id },
      data: { revokedAt: new Date() },
    });
    return { ok: true };
  }
}
