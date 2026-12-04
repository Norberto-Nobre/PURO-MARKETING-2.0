import { Inject, Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { AppConfig } from '@pm2/config';
import { RegisterInput } from '@pm2/contracts';
import {
  DomainError,
  audit,
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  KeyRing,
  otpauthUrl,
  randomToken,
  sha256,
  verifyTotpStep,
} from '@pm2/domain';
import { MailerService } from '../../common/mailer.service';
import { PrismaService } from '../../common/prisma.service';
import { APP_CONFIG, KEY_RING } from '../../common/tokens';

const SESSION_TTL_MS = 30 * 24 * 3600_000;
const SHORT_SESSION_TTL_MS = 12 * 3600_000;
const MAX_FAILED = 5;
const LOCK_MS = 15 * 60_000;
// Hash fictício para igualar o tempo de resposta quando o e-mail não existe (evita enumeração).
let DUMMY_HASH: Promise<string> | undefined;

@Injectable()
export class AuthService {
  constructor(
    private readonly db: PrismaService,
    private readonly mailer: MailerService,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    @Inject(KEY_RING) private readonly ring: KeyRing | null,
  ) {}

  private hash(pw: string) {
    return argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  }

  private link(path: string) {
    return `${this.cfg.FRONTEND_URL ?? 'http://localhost:3000'}${path}`;
  }

  async register(input: RegisterInput, ip: string | null) {
    const exists = await this.db.user.findUnique({ where: { email: input.email } });
    if (exists) {
      // Resposta neutra: não revela se o e-mail já existe; avisa o titular por e-mail.
      await this.mailer.send({
        to: input.email,
        subject: 'PM2.0 — tentativa de registo',
        text: 'Já existe uma conta com este e-mail. Se esqueceu a palavra-passe, use a recuperação.',
      });
      return { userId: null };
    }
    const passwordHash = await this.hash(input.password);
    const { user, org } = await this.db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          name: input.name,
          phone: input.phone ?? null,
          passwordHash,
          termsAcceptedAt: new Date(),
        },
      });
      const org = await tx.organization.create({
        data: { name: input.organizationName, accountType: input.accountType },
      });
      await tx.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'OWNER' } });
      await tx.wallet.create({ data: { organizationId: org.id } });
      await audit(tx, {
        actorType: 'USER',
        actorUserId: user.id,
        organizationId: org.id,
        action: 'auth.register',
        targetType: 'user',
        targetId: user.id,
        data: { accountType: input.accountType },
        ip,
      });
      return { user, org };
    });
    await this.sendVerification(user.id, user.email);
    return { userId: user.id, organizationId: org.id };
  }

  async sendVerification(userId: string, email: string) {
    const token = randomToken();
    await this.db.userToken.create({
      data: {
        userId,
        type: 'EMAIL_VERIFY',
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + 48 * 3600_000),
      },
    });
    await this.mailer.send({
      to: email,
      subject: 'PM2.0 — confirme o seu e-mail',
      text: `Confirme o seu e-mail: ${this.link(`/verificar-email?token=${token}`)}`,
    });
  }

  async verifyEmail(token: string) {
    const t = await this.db.userToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!t || t.type !== 'EMAIL_VERIFY' || t.usedAt || t.expiresAt < new Date())
      throw new DomainError('TOKEN_INVALID', 'Ligação inválida ou expirada', 400);
    await this.db.$transaction([
      this.db.userToken.update({ where: { id: t.id }, data: { usedAt: new Date() } }),
      this.db.user.update({ where: { id: t.userId }, data: { emailVerifiedAt: new Date() } }),
    ]);
  }

  async login(
    email: string,
    password: string,
    mfaCode: string | undefined,
    meta: { ip: string | null; ua?: string; remember?: boolean },
  ) {
    const user = await this.db.user.findUnique({
      where: { email },
      include: { roles: true, memberships: { where: { status: 'ACTIVE' }, take: 1 } },
    });
    if (!user || user.deletedAt) {
      DUMMY_HASH ??= this.hash('dummy-password-for-timing-1');
      await argon2.verify(await DUMMY_HASH, password).catch(() => false);
      throw new DomainError('INVALID_CREDENTIALS', 'E-mail ou palavra-passe incorrectos', 401);
    }
    if (user.lockedUntil && user.lockedUntil > new Date())
      throw new DomainError(
        'LOCKED',
        'Conta temporariamente bloqueada por tentativas falhadas. Tente mais tarde.',
        423,
      );
    const ok = await argon2.verify(user.passwordHash, password).catch(() => false);
    if (!ok) {
      const failed = user.failedLogins + 1;
      await this.db.user.update({
        where: { id: user.id },
        data: {
          failedLogins: failed,
          lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MS) : null,
        },
      });
      await this.db.auditLog.create({
        data: { actorType: 'USER', actorUserId: user.id, action: 'auth.login_failed', ip: meta.ip },
      });
      throw new DomainError('INVALID_CREDENTIALS', 'E-mail ou palavra-passe incorrectos', 401);
    }
    if (user.status !== 'ACTIVE')
      throw new DomainError('SUSPENDED', 'Conta suspensa. Contacte o suporte.', 403);
    let mfaVerified = false;
    if (user.mfaEnabledAt && user.mfaSecretEnc) {
      if (!mfaCode) throw new DomainError('MFA_REQUIRED', 'Introduza o código de dois factores', 401);
      await this.consumeTotp(user.id, user.mfaSecretEnc, user.mfaLastStep, mfaCode, 401);
      mfaVerified = true;
    }
    const token = randomToken();
    const session = await this.db.session.create({
      data: {
        tokenHash: sha256(token),
        userId: user.id,
        activeOrganizationId: user.memberships[0]?.organizationId ?? null,
        mfaVerified,
        mfaVerifiedAt: mfaVerified ? new Date() : null,
        ip: meta.ip,
        userAgent: meta.ua?.slice(0, 300),
        // "Manter sessão iniciada" desligado: sessão curta e cookie de sessão do navegador.
        expiresAt: new Date(Date.now() + (meta.remember === false ? SHORT_SESSION_TTL_MS : SESSION_TTL_MS)),
      },
    });
    await this.db.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    await this.db.auditLog.create({
      data: {
        actorType: 'USER',
        actorUserId: user.id,
        action: 'auth.login',
        ip: meta.ip,
        targetType: 'session',
        targetId: session.id,
      },
    });
    return {
      token,
      expiresAt: session.expiresAt,
      persistent: meta.remember !== false,
      isInternal: user.roles.length > 0,
      mfaEnabled: !!user.mfaEnabledAt,
    };
  }

  async logout(sessionId: string) {
    await this.db.session.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
  }

  async forgot(email: string) {
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user || user.deletedAt) return; // resposta neutra
    const token = randomToken();
    // Só a ligação mais recente fica válida.
    await this.db.userToken.updateMany({
      where: { userId: user.id, type: 'PASSWORD_RESET', usedAt: null },
      data: { usedAt: new Date() },
    });
    await this.db.userToken.create({
      data: {
        userId: user.id,
        type: 'PASSWORD_RESET',
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    await this.mailer.send({
      to: email,
      subject: 'PM2.0 — recuperar palavra-passe',
      text: `Defina uma nova palavra-passe (válido 1 hora): ${this.link(`/recuperar?token=${token}`)}`,
    });
  }

  async reset(token: string, password: string) {
    const t = await this.db.userToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!t || t.type !== 'PASSWORD_RESET' || t.usedAt || t.expiresAt < new Date())
      throw new DomainError('TOKEN_INVALID', 'Ligação inválida ou expirada', 400);
    const passwordHash = await this.hash(password);
    await this.db.$transaction([
      this.db.userToken.update({ where: { id: t.id }, data: { usedAt: new Date() } }),
      this.db.user.update({
        where: { id: t.userId },
        data: { passwordHash, failedLogins: 0, lockedUntil: null },
      }),
      // Revoga todas as sessões após reposição.
      this.db.session.updateMany({
        where: { userId: t.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    await this.db.auditLog.create({
      data: { actorType: 'USER', actorUserId: t.userId, action: 'auth.password_reset' },
    });
  }

  /**
   * Valida um código TOTP e regista o passo usado de forma atómica: o mesmo código não pode ser reutilizado
   * (nem em pedidos concorrentes, graças ao UPDATE condicional).
   */
  private async consumeTotp(
    userId: string,
    secretEnc: string,
    lastStep: bigint | null,
    code: string,
    status: 400 | 401,
  ) {
    const secret = decryptSecret(this.requireRing(), secretEnc, `mfa:${userId}`);
    const step = verifyTotpStep(secret, code, Date.now(), lastStep === null ? null : Number(lastStep));
    if (step === null)
      throw new DomainError('MFA_INVALID', 'Código de dois factores inválido ou já utilizado', status);
    const claimed = await this.db.user.updateMany({
      where: { id: userId, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: BigInt(step) } }] },
      data: { mfaLastStep: BigInt(step) },
    });
    if (claimed.count === 0)
      throw new DomainError('MFA_INVALID', 'Código de dois factores já utilizado', status);
  }

  private requireRing(): KeyRing {
    if (!this.ring) throw new DomainError('CONFIG', 'TOKEN_ENCRYPTION_KEY não configurada', 503);
    return this.ring;
  }

  async mfaSetup(userId: string, email: string) {
    const u = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (u.mfaEnabledAt) throw new DomainError('MFA_ALREADY', 'MFA já está activo', 409);
    const secret = generateTotpSecret();
    await this.db.user.update({
      where: { id: userId },
      data: { mfaSecretEnc: encryptSecret(this.requireRing(), secret, `mfa:${userId}`) },
    });
    return { secret, otpauthUrl: otpauthUrl(secret, email) };
  }

  async mfaEnable(userId: string, sessionId: string, code: string) {
    const u = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!u.mfaSecretEnc) throw new DomainError('MFA_SETUP_FIRST', 'Inicie a configuração primeiro', 409);
    await this.consumeTotp(userId, u.mfaSecretEnc, u.mfaLastStep, code, 400);
    await this.db.user.update({ where: { id: userId }, data: { mfaEnabledAt: new Date() } });
    await this.db.session.update({
      where: { id: sessionId },
      data: { mfaVerified: true, mfaVerifiedAt: new Date() },
    });
    await this.db.auditLog.create({
      data: { actorType: 'USER', actorUserId: userId, action: 'auth.mfa_enabled' },
    });
  }

  async mfaVerify(userId: string, sessionId: string, code: string) {
    const u = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!u.mfaEnabledAt || !u.mfaSecretEnc) throw new DomainError('MFA_NOT_ENABLED', 'MFA não activo', 409);
    await this.consumeTotp(userId, u.mfaSecretEnc, u.mfaLastStep, code, 400);
    await this.db.session.update({
      where: { id: sessionId },
      data: { mfaVerified: true, mfaVerifiedAt: new Date() },
    });
  }
}
