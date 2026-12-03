import { Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AppConfig } from '@pm2/config';
import { PROVIDER_CAPABILITIES, Providers } from '@pm2/contracts';
import { DomainError, KeyRing, audit, decryptSecret, encryptSecret, randomToken, sha256 } from '@pm2/domain';
import {
  GraphClient,
  OTHER_PROVIDER_CONFIG,
  buildAuthorizeUrl,
  demoPagePosts,
  exchangeCode,
  listPagePosts,
  readClientAuthorization,
} from '@pm2/integrations';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, Public, RequireOrg } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { APP_CONFIG, KEY_RING } from '../../common/tokens';

/** Estado honesto de cada integração (nunca "operacional" sem verificação). */
export function integrationStatus(cfg: AppConfig) {
  return {
    META: {
      status:
        cfg.metaProvider === 'mock'
          ? 'TESTADA_EM_MOCK'
          : cfg.meta.missing.length
            ? 'BLOQUEADA'
            : 'CONFIGURADA_MAS_NAO_VERIFICADA',
      mode: cfg.metaProvider,
      oauthConfigured: cfg.meta.oauthConfigured,
      systemUserConfigured: cfg.meta.systemUserConfigured,
      graphVersion: cfg.META_GRAPH_API_VERSION ?? null,
      missing: cfg.meta.missing,
      publicationEnabled: cfg.AD_PUBLICATION_ENABLED,
      activationEnabled: cfg.META_PUBLICATION_ENABLED,
    },
    APPYPAY: {
      status:
        cfg.paymentProvider === 'fake'
          ? 'TESTADA_EM_MOCK'
          : cfg.appypay.configured
            ? 'CONFIGURADA_MAS_NAO_VERIFICADA'
            : 'BLOQUEADA',
      mode: cfg.paymentProvider,
      environment: cfg.APPYPAY_ENV,
      realPaymentsEnabled: cfg.REAL_PAYMENTS_ENABLED,
      missing: cfg.appypay.missing,
      methods: { GPO: !!cfg.APPYPAY_GPO_KEY, REF: !!cfg.APPYPAY_REF_KEY, UMM: !!cfg.APPYPAY_UMM_KEY },
      webhookTokenConfigured: !!cfg.APPYPAY_WEBHOOK_SECRET,
    },
    GOOGLE: { status: 'NAO_DISPONIVEL', ...OTHER_PROVIDER_CONFIG.GOOGLE },
    TIKTOK: { status: 'NAO_DISPONIVEL', ...OTHER_PROVIDER_CONFIG.TIKTOK },
    LINKEDIN: { status: 'NAO_DISPONIVEL', ...OTHER_PROVIDER_CONFIG.LINKEDIN },
    AI: {
      status: 'NAO_DISPONIVEL',
      note: 'Nenhum fornecedor de IA configurado. Funcionalidades de texto/imagem/vídeo ficam desactivadas.',
    },
    EMAIL: { status: cfg.EMAIL_DELIVERY_ENABLED ? 'CONFIGURADA_MAS_NAO_VERIFICADA' : 'NAO_DISPONIVEL' },
  };
}

@ApiTags('integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly db: PrismaService,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    @Inject(KEY_RING) private readonly ring: KeyRing | null,
  ) {}

  @RequireOrg()
  @Get()
  async list(@CurrentOrg() org: OrgContext) {
    const accounts = await this.db.connectedAccount.findMany({
      where: { organizationId: org.id },
      include: { assets: true },
    });
    const st = integrationStatus(this.cfg);
    return Providers.map((p) => {
      const acc = accounts.find((a) => a.provider === p);
      return {
        provider: p,
        displayName: PROVIDER_CAPABILITIES[p].displayName,
        available: p === 'META' ? st.META.oauthConfigured || st.META.mode === 'mock' : false,
        integrationStatus: (st as any)[p].status,
        reason:
          p === 'META'
            ? st.META.oauthConfigured
              ? null
              : st.META.mode === 'mock'
                ? 'Modo de demonstração: ligação simulada, sem acesso real à Meta.'
                : `Configuração em falta: ${st.META.missing.join(', ')}`
            : 'Ainda não disponível: aguarda credenciais e aprovação da plataforma.',
        connection: acc
          ? {
              id: acc.id,
              status: acc.status,
              displayName: acc.displayName,
              lastVerifiedAt: acc.lastVerifiedAt,
              missingPermissions: acc.missingPermissions,
              assets: acc.assets.map((a) => ({
                id: a.id,
                type: a.type,
                name: a.name,
                status: a.status,
                lastVerifiedAt: a.lastVerifiedAt,
              })),
            }
          : null,
      };
    });
  }

  @RequireOrg('OWNER', 'ADMIN')
  @HttpCode(200)
  @Post(':provider/connect')
  async connect(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @Param('provider') provider: string,
  ) {
    if (provider !== 'meta')
      throw new DomainError('PROVIDER_UNAVAILABLE', 'Fornecedor ainda não disponível', 503);
    const active = await this.db.connectedAccount.findFirst({
      where: { organizationId: org.id, provider: 'META', status: 'CONNECTED' },
    });
    // Em modo real, reautorizar a MESMA conta é permitido; o callback recusa uma conta Facebook diferente.
    if (this.cfg.metaProvider === 'mock') {
      if (active && active.externalUserId !== 'demo-user')
        throw new DomainError(
          'CONNECTION_EXISTS',
          'Esta organização já tem uma autorização Meta activa. Desligue-a antes de ligar outra conta.',
          409,
        );
      // Demonstração: cria activos claramente marcados como DEMO; nenhum acesso real.
      const acc = await this.db.connectedAccount.upsert({
        where: {
          organizationId_provider_externalUserId: {
            organizationId: org.id,
            provider: 'META',
            externalUserId: 'demo-user',
          },
        },
        update: { status: 'CONNECTED', lastVerifiedAt: new Date() },
        create: {
          organizationId: org.id,
          provider: 'META',
          externalUserId: 'demo-user',
          displayName: 'Ligação DEMO (sem Meta real)',
          connectedById: u.id,
          lastVerifiedAt: new Date(),
          scopes: [],
        },
      });
      for (const a of [
        { type: 'FB_PAGE', externalId: 'demo_page', name: 'Página DEMO' },
        { type: 'IG_ACCOUNT', externalId: 'demo_ig', name: 'Instagram DEMO' },
      ]) {
        await this.db.platformAsset.upsert({
          where: {
            organizationId_provider_type_externalId: {
              organizationId: org.id,
              provider: 'META',
              type: a.type,
              externalId: a.externalId,
            },
          },
          update: { status: 'AUTHORIZED', lastVerifiedAt: new Date() },
          create: {
            ...a,
            organizationId: org.id,
            provider: 'META',
            connectedAccountId: acc.id,
            lastVerifiedAt: new Date(),
          },
        });
      }
      return {
        mode: 'mock',
        redirectUrl: null,
        message: 'Ligação de demonstração criada (sem acesso real à Meta).',
      };
    }
    if (!this.cfg.meta.oauthConfigured || !this.cfg.META_GRAPH_API_VERSION)
      throw new DomainError(
        'META_NOT_CONFIGURED',
        `Meta não configurada: ${this.cfg.meta.missing.join(', ')}`,
        503,
      );
    const state = randomToken();
    await this.db.oAuthState.create({
      data: {
        stateHash: sha256(state),
        provider: 'META',
        userId: u.id,
        organizationId: org.id,
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    return {
      mode: 'real',
      redirectUrl: buildAuthorizeUrl(
        {
          appId: this.cfg.FB_APP_ID!,
          appSecret: this.cfg.FB_APP_SECRET!,
          redirectUri: this.cfg.FB_REDIRECT_URI!,
          configId: this.cfg.FB_CONFIG_ID!,
          version: this.cfg.META_GRAPH_API_VERSION,
        },
        state,
      ),
    };
  }

  /**
   * Callback OAuth: state de uso único (hash na BD, expira em 10 min) ligado ao utilizador/organização que iniciou.
   * O código é trocado no servidor; o token do cliente é cifrado (AES-GCM) e nunca devolvido ao frontend.
   */
  @Public()
  @Get(':provider/callback')
  async callback(
    @Param('provider') provider: string,
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
    @CurrentUser() u?: AuthUser,
  ) {
    const front = this.cfg.FRONTEND_URL ?? '';
    const back = (q: string) => res.redirect(302, `${front}/app/contas?${q}`);
    if (provider !== 'meta' || typeof state !== 'string' || state.length > 200)
      return back('erro=estado_invalido');
    const st = await this.db.oAuthState.findUnique({ where: { stateHash: sha256(state) } });
    if (!st || st.usedAt || st.expiresAt < new Date() || st.provider !== 'META')
      return back('erro=estado_invalido');
    const consumed = await this.db.oAuthState.updateMany({
      where: { id: st.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (consumed.count === 0) return back('erro=estado_invalido');
    if (!u || u.id !== st.userId) return back('erro=sessao_diferente');
    if (error || typeof code !== 'string' || code.length > 2000) return back('erro=autorizacao_recusada');
    if (!this.ring) return back('erro=configuracao');
    try {
      const tok = await exchangeCode(
        {
          appId: this.cfg.FB_APP_ID!,
          appSecret: this.cfg.FB_APP_SECRET!,
          redirectUri: this.cfg.FB_REDIRECT_URI!,
          configId: this.cfg.FB_CONFIG_ID!,
          version: this.cfg.META_GRAPH_API_VERSION!,
        },
        code,
      );
      const graph = new GraphClient({
        version: this.cfg.META_GRAPH_API_VERSION!,
        accessToken: tok.accessToken,
        appSecret: this.cfg.FB_APP_SECRET,
      });
      const info = await readClientAuthorization(graph);
      // Uma autorização activa por plataforma e organização: outra conta Facebook só depois de desligar a actual.
      // Nada é apagado nem substituído (ligações antigas mantêm-se para auditoria).
      const other = await this.db.connectedAccount.findFirst({
        where: {
          organizationId: st.organizationId,
          provider: 'META',
          status: 'CONNECTED',
          externalUserId: { not: info.userId },
        },
      });
      if (other) return back('erro=ja_existe_ligacao');
      await this.db.$transaction(async (tx) => {
        const acc = await tx.connectedAccount.upsert({
          where: {
            organizationId_provider_externalUserId: {
              organizationId: st.organizationId,
              provider: 'META',
              externalUserId: info.userId,
            },
          },
          update: {
            status: 'CONNECTED',
            scopes: info.granted,
            missingPermissions: info.missing,
            lastVerifiedAt: new Date(),
            displayName: info.name,
          },
          create: {
            organizationId: st.organizationId,
            provider: 'META',
            externalUserId: info.userId,
            displayName: info.name,
            scopes: info.granted,
            missingPermissions: info.missing,
            lastVerifiedAt: new Date(),
            connectedById: u.id,
          },
        });
        const enc = encryptSecret(this.ring!, tok.accessToken, `oauth:${acc.id}`);
        await tx.oAuthCredential.upsert({
          where: { connectedAccountId: acc.id },
          update: { accessTokenEnc: enc, expiresAt: tok.expiresAt },
          create: { connectedAccountId: acc.id, accessTokenEnc: enc, expiresAt: tok.expiresAt },
        });
        for (const a of info.assets) {
          await tx.platformAsset.upsert({
            where: {
              organizationId_provider_type_externalId: {
                organizationId: st.organizationId,
                provider: 'META',
                type: a.type,
                externalId: a.externalId,
              },
            },
            update: {
              name: a.name,
              permissions: a.permissions ?? [],
              status: 'AUTHORIZED',
              lastVerifiedAt: new Date(),
              connectedAccountId: acc.id,
            },
            create: {
              organizationId: st.organizationId,
              provider: 'META',
              type: a.type,
              externalId: a.externalId,
              name: a.name,
              permissions: a.permissions ?? [],
              connectedAccountId: acc.id,
              lastVerifiedAt: new Date(),
            },
          });
        }
        await audit(tx, {
          actorType: 'USER',
          actorUserId: u.id,
          organizationId: st.organizationId,
          action: 'integration.meta.connected',
          targetType: 'connected_account',
          targetId: acc.id,
          data: { granted: info.granted, missing: info.missing, assets: info.assets.length },
        });
      });
      return back('ligado=meta');
    } catch {
      return back('erro=troca_codigo');
    }
  }

  @RequireOrg()
  @Get(':provider/assets')
  async assets(@CurrentOrg() org: OrgContext, @Param('provider') provider: string) {
    const rows = await this.db.platformAsset.findMany({
      where: { organizationId: org.id, provider: provider.toUpperCase() },
    });
    return rows.map((a) => ({
      id: a.id,
      type: a.type,
      name: a.name,
      status: a.status,
      sharedWithBusiness: a.sharedWithBusiness,
      lastVerifiedAt: a.lastVerifiedAt,
    }));
  }

  /**
   * Publicações elegíveis de uma Página autorizada desta organização (promover publicação existente).
   * Só leitura; respeita as permissões concedidas pelo cliente. Sem acesso → available=false com o motivo.
   */
  @RequireOrg()
  @Get('meta/posts')
  async posts(@CurrentOrg() org: OrgContext, @Query('pageAssetId') pageAssetId?: string) {
    const page = await this.db.platformAsset.findFirst({
      where: {
        organizationId: org.id,
        provider: 'META',
        type: 'FB_PAGE',
        status: 'AUTHORIZED',
        ...(pageAssetId ? { id: String(pageAssetId).slice(0, 64) } : {}),
      },
      include: { connectedAccount: { include: { credential: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (!page) return { available: false, reason: 'Nenhuma Página autorizada.', items: [] };
    if (this.cfg.metaProvider === 'mock')
      return {
        available: true,
        demo: true,
        page: { id: page.id, name: page.name },
        items: demoPagePosts(page.externalId),
      };
    const cred = page.connectedAccount?.credential;
    if (!cred || !this.ring || !this.cfg.META_GRAPH_API_VERSION)
      return {
        available: false,
        reason: 'Autorização da Página sem token válido: volte a ligar a conta.',
        items: [],
      };
    try {
      const token = decryptSecret(this.ring, cred.accessTokenEnc, `oauth:${page.connectedAccountId}`);
      const items = await listPagePosts(
        {
          version: this.cfg.META_GRAPH_API_VERSION,
          appSecret: this.cfg.FB_APP_SECRET,
          userAccessToken: token,
        },
        page.externalId,
      );
      return { available: true, page: { id: page.id, name: page.name }, items };
    } catch {
      return {
        available: false,
        reason:
          'A Meta não devolveu as publicações (permissão pages_read_engagement em falta ou Página sem acesso).',
        items: [],
      };
    }
  }

  /** Desconectar: revoga localmente, apaga token cifrado e marca activos como revogados. */
  @RequireOrg('OWNER', 'ADMIN')
  @HttpCode(200)
  @Post(':provider/disconnect')
  async disconnect(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @Param('provider') provider: string,
  ) {
    const p = provider.toUpperCase();
    await this.db.$transaction(async (tx) => {
      const accs = await tx.connectedAccount.findMany({ where: { organizationId: org.id, provider: p } });
      for (const a of accs) {
        await tx.oAuthCredential.deleteMany({ where: { connectedAccountId: a.id } });
        await tx.connectedAccount.update({ where: { id: a.id }, data: { status: 'DISCONNECTED' } });
      }
      await tx.platformAsset.updateMany({
        where: { organizationId: org.id, provider: p },
        data: { status: 'REVOKED' },
      });
      await audit(tx, {
        actorType: 'USER',
        actorUserId: u.id,
        organizationId: org.id,
        action: 'integration.disconnected',
        data: { provider: p },
      });
    });
    return {
      ok: true,
      note: 'Revogue também o acesso da app nas definições de negócio da Meta, se desejar.',
    };
  }
}
