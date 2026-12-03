import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveCampaign,
  cancelCampaign,
  ledgerBalances,
  processPublicationJob,
  rejectCampaign,
  requestChanges,
  submitCampaign,
  syncCampaign,
  updateDraft,
  reconcileWallet,
  unbalancedEntries,
  settleDue,
  pauseCampaign,
} from '@pm2/domain';
import { AdPlatformAdapter } from '@pm2/integrations';
import {
  config,
  draftCampaign,
  makeOrg,
  MockMetaAdapter,
  prisma,
  resetDb,
  storage,
  TOTAL_7D,
} from './helpers';

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

const noIntent = async () => {
  throw new Error('não devia criar cobrança');
};

async function submitted(balanceKz = 20000) {
  const ctx = await makeOrg({ balanceKz });
  const c = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id);
  const r = await submitCampaign(
    prisma,
    {
      organizationId: ctx.org.id,
      campaignId: c.id,
      userId: ctx.user.id,
      expectedTotalMinor: TOTAL_7D,
      idempotencyKey: 'sub-' + c.id,
    },
    noIntent,
  );
  return { ...ctx, campaignId: c.id, versionId: r.versionId, r };
}

function deps(adapter: AdPlatformAdapter, cfgOver: Record<string, string> = {}) {
  return {
    db: prisma,
    config: { ...config(), ...cfgOver } as any,
    adapters: () => adapter,
    storage: storage(),
    workerId: 'test-worker',
  };
}

describe('dois passos → pagamento → aprovação → publicação (MySQL + adapter mock)', () => {
  it('submissão com saldo reserva o total e aguarda aprovação, sem publicar', async () => {
    const s = await submitted();
    expect(s.r.status).toBe('AGUARDANDO_APROVACAO');
    expect(s.r.quote.days).toBe(7);
    expect(s.r.quote.mediaMinor).toBe(948500);
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({
      available: 2_000_000 - TOTAL_7D,
      reserved: TOTAL_7D,
    });
    expect(await prisma.publicationJob.count()).toBe(0);
    expect(await prisma.externalCampaignObject.count()).toBe(0);
  });

  it('orçamento divergente do apresentado é recusado', async () => {
    const ctx = await makeOrg({ balanceKz: 20000 });
    const c = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id);
    await expect(
      submitCampaign(
        prisma,
        {
          organizationId: ctx.org.id,
          campaignId: c.id,
          userId: ctx.user.id,
          expectedTotalMinor: 1,
          idempotencyKey: 'x1234567',
        },
        noIntent,
      ),
    ).rejects.toMatchObject({ code: 'QUOTE_CHANGED' });
  });

  it('campanha incompleta ou incompatível não é submetida', async () => {
    const ctx = await makeOrg({ balanceKz: 20000 });
    const c = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id, { primaryText: undefined });
    await expect(
      submitCampaign(
        prisma,
        {
          organizationId: ctx.org.id,
          campaignId: c.id,
          userId: ctx.user.id,
          expectedTotalMinor: TOTAL_7D,
          idempotencyKey: 'x2234567',
        },
        noIntent,
      ),
    ).rejects.toMatchObject({ code: 'DRAFT_INCOMPLETE' });
    const c2 = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id, {
      objective: 'AWARENESS',
      destination: 'WHATSAPP',
    });
    await expect(
      submitCampaign(
        prisma,
        {
          organizationId: ctx.org.id,
          campaignId: c2.id,
          userId: ctx.user.id,
          expectedTotalMinor: TOTAL_7D,
          idempotencyKey: 'x3234567',
        },
        noIntent,
      ),
    ).rejects.toMatchObject({ code: 'INCOMPATIBLE' });
  });

  it('rascunho enviado não pode ser editado; alterações solicitadas → nova versão invalida aprovação anterior', async () => {
    const s = await submitted();
    await expect(
      updateDraft(prisma, {
        organizationId: s.org.id,
        campaignId: s.campaignId,
        userId: s.user.id,
        patch: { primaryText: 'novo' },
      }),
    ).rejects.toMatchObject({ code: 'NOT_EDITABLE' });
    await requestChanges(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
      reason: 'Imagem com texto excessivo',
    });
    await updateDraft(prisma, {
      organizationId: s.org.id,
      campaignId: s.campaignId,
      userId: s.user.id,
      patch: { primaryText: 'Texto corrigido' },
    });
    // aprovar a versão antiga é recusado
    await expect(
      approveCampaign(prisma, { campaignId: s.campaignId, versionId: s.versionId, adminId: s.user.id }),
    ).rejects.toBeTruthy();
    const r2 = await submitCampaign(
      prisma,
      {
        organizationId: s.org.id,
        campaignId: s.campaignId,
        userId: s.user.id,
        expectedTotalMinor: TOTAL_7D,
        idempotencyKey: 'resub-1',
      },
      noIntent,
    );
    expect(r2.versionId).not.toBe(s.versionId);
    expect(r2.status).toBe('AGUARDANDO_APROVACAO');
    await expect(
      approveCampaign(prisma, { campaignId: s.campaignId, versionId: s.versionId, adminId: s.user.id }),
    ).rejects.toMatchObject({ code: 'VERSION_MISMATCH' });
    // a reserva antiga foi libertada e a nova criada — sem dupla reserva
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({
      available: 2_000_000 - TOTAL_7D,
      reserved: TOTAL_7D,
    });
  });

  it('aprovação gera UMA tarefa persistente; worker publica em PAUSED e activa apenas em mock; taxa consumida', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    await expect(
      approveCampaign(prisma, { campaignId: s.campaignId, versionId: s.versionId, adminId: s.user.id }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(await prisma.publicationJob.count()).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { topic: 'publication.requested' } })).toBe(1);
    const mock = new MockMetaAdapter();
    const r = await processPublicationJob(deps(mock), a.jobId);
    expect(r.status).toBe('SUCCEEDED');
    expect((await processPublicationJob(deps(mock), a.jobId)).status).toBe('SKIPPED');
    const objs = await prisma.externalCampaignObject.findMany({ where: { campaignId: s.campaignId } });
    expect(objs.map((o) => o.objectType).sort()).toEqual(['AD', 'ADSET', 'CAMPAIGN', 'CREATIVE', 'IMAGE']);
    expect(objs.every((o) => o.configuredStatus === 'PAUSED')).toBe(true);
    const camp = await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } });
    expect(camp.status).toBe('EM_ANALISE_EXTERNA');
    const res = await prisma.reservation.findFirstOrThrow({ where: { campaignId: s.campaignId } });
    expect(Number(res.consumedMinor)).toBe(142275); // taxa PM2.0, separada do gasto de mídia
    expect(await unbalancedEntries(prisma)).toEqual([]);
  });

  it('adapter real com AD_PUBLICATION_ENABLED=false não cria nada externo', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    const fakeReal = Object.assign(new MockMetaAdapter(), { mode: 'real' as const });
    const r = await processPublicationJob(deps(fakeReal, { AD_PUBLICATION_ENABLED: false } as any), a.jobId);
    expect(r.status).toBe('NEEDS_INTERVENTION');
    expect(fakeReal.calls).toEqual([]);
    expect(await prisma.notification.count({ where: { type: 'admin.publication.intervention' } })).toBe(1);
  });

  it('adapter real com criação permitida mas activação desligada fica PAUSADA sem cobrar taxa', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    const fakeReal = Object.assign(new MockMetaAdapter(), { mode: 'real' as const });
    const r = await processPublicationJob(
      deps(fakeReal, { AD_PUBLICATION_ENABLED: true, META_PUBLICATION_ENABLED: false } as any),
      a.jobId,
    );
    expect(r.status).toBe('SUCCEEDED');
    expect(fakeReal.calls.some((c) => c.startsWith('activate'))).toBe(false);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } })).status).toBe('PAUSADA');
    expect(
      Number(
        (await prisma.reservation.findFirstOrThrow({ where: { campaignId: s.campaignId } })).consumedMinor,
      ),
    ).toBe(0);
  });

  it('interruptor global bloqueia a publicação; falha financeira bloqueia publicação', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    await prisma.platformSetting.update({ where: { key: 'kill_switch' }, data: { value: { GLOBAL: true } } });
    const r = await processPublicationJob(deps(new MockMetaAdapter()), a.jobId);
    expect(r.status).toBe('NEEDS_INTERVENTION');
    expect(r.reason).toMatch(/interruptor/);

    const s2 = await submitted();
    await prisma.platformSetting.update({
      where: { key: 'kill_switch' },
      data: { value: { GLOBAL: false } },
    });
    const a2 = await approveCampaign(prisma, {
      campaignId: s2.campaignId,
      versionId: s2.versionId,
      adminId: s2.user.id,
    });
    // simula reserva libertada indevidamente após aprovação
    const res = await prisma.reservation.findFirstOrThrow({ where: { campaignId: s2.campaignId } });
    await prisma.reservation.update({
      where: { id: res.id },
      data: { status: 'RELEASED', releasedMinor: res.amountMinor },
    });
    const r2 = await processPublicationJob(deps(new MockMetaAdapter()), a2.jobId);
    expect(r2.status).toBe('NEEDS_INTERVENTION');
    expect(r2.reason).toMatch(/Reserva/);
    expect(await prisma.externalCampaignObject.count({ where: { campaignId: s2.campaignId } })).toBe(0);
  });

  it('falha parcial transitória → retry sem objectos duplicados', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    const mock = new MockMetaAdapter({ failAt: 'CREATIVE', kind: 'TIMEOUT_UNKNOWN', times: 1 });
    const r1 = await processPublicationJob(deps(mock), a.jobId);
    expect(r1.status).toBe('FAILED_RETRYABLE');
    expect(await prisma.externalCampaignObject.count()).toBe(3);
    await prisma.publicationJob.update({ where: { id: a.jobId }, data: { nextRunAt: new Date(0) } });
    const r2 = await processPublicationJob(deps(mock), a.jobId);
    expect(r2.status).toBe('SUCCEEDED');
    expect(await prisma.externalCampaignObject.count()).toBe(5);
    expect(mock.calls.filter((c) => c === 'create:CAMPAIGN')).toHaveLength(1);
    expect(mock.calls).toContain('reconcile:CREATIVE');
  });

  it('falha permanente → fila de intervenção e ERRO_PUBLICACAO (sem falha silenciosa)', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    const r = await processPublicationJob(
      deps(new MockMetaAdapter({ failAt: 'ADSET', kind: 'PERMANENT' })),
      a.jobId,
    );
    expect(r.status).toBe('NEEDS_INTERVENTION');
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } })).status).toBe(
      'ERRO_PUBLICACAO',
    );
  });

  it('sincronização: activa, métricas idempotentes, conclusão e reconciliação liberta o não consumido', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    const mock = new MockMetaAdapter();
    await processPublicationJob(deps(mock), a.jobId);
    mock.status = 'ACTIVE';
    const camp = await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } });
    const later = new Date(camp.startsAt!.getTime() + 2 * 86400_000 + 3600_000);
    await syncCampaign({ ...deps(mock), now: () => later }, s.campaignId);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } })).status).toBe('ACTIVA');
    await syncCampaign({ ...deps(mock), now: () => later }, s.campaignId);
    const metrics = await prisma.metricsDaily.count({ where: { campaignId: s.campaignId } });
    expect(metrics).toBeGreaterThan(0);
    await syncCampaign({ ...deps(mock), now: () => later }, s.campaignId);
    expect(await prisma.metricsDaily.count({ where: { campaignId: s.campaignId } })).toBe(metrics); // idempotente
    expect((await prisma.metricsDaily.findFirstOrThrow()).isMock).toBe(true);

    const end = new Date(camp.endsAt!.getTime() + 3600_000);
    const r = await syncCampaign({ ...deps(mock), now: () => end }, s.campaignId);
    expect(r.status).toBe('CONCLUIDA');
    // Liquidação só depois do prazo de reporte e de uma leitura final do gasto.
    expect((await ledgerBalances(prisma, s.org.id)).reserved).toBeGreaterThan(0);
    await settleDue({ ...deps(mock), now: () => new Date(end.getTime() + 25 * 3600_000) });
    const res = await prisma.reservation.findFirstOrThrow({ where: { campaignId: s.campaignId } });
    expect(Number(res.consumedMinor) + Number(res.releasedMinor)).toBe(TOTAL_7D);
    expect((await ledgerBalances(prisma, s.org.id)).reserved).toBe(0);
    expect((await reconcileWallet(prisma, s.org.id)).drift).toBe(false);
    expect(await unbalancedEntries(prisma)).toEqual([]);
  });

  it('rejeição externa com motivo e libertação; rejeição interna liberta tudo', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    const mock = new MockMetaAdapter();
    await processPublicationJob(deps(mock), a.jobId);
    mock.status = 'REJECTED';
    mock.delivered = false;
    expect((await syncCampaign(deps(mock), s.campaignId)).status).toBe('REJEITADA_EXTERNA');
    await settleDue({ ...deps(mock), now: () => new Date(Date.now() + 25 * 3600_000) });
    expect(await ledgerBalances(prisma, s.org.id)).toEqual({ available: 2_000_000, reserved: 0 });

    const s2 = await submitted();
    await rejectCampaign(prisma, {
      campaignId: s2.campaignId,
      versionId: s2.versionId,
      adminId: s2.user.id,
      reason: 'Conteúdo enganoso',
    });
    expect(await ledgerBalances(prisma, s2.org.id)).toEqual({ available: 2_000_000, reserved: 0 });
  });

  it('pausa pelo cliente e cancelamento antes da publicação', async () => {
    const s = await submitted();
    const a = await approveCampaign(prisma, {
      campaignId: s.campaignId,
      versionId: s.versionId,
      adminId: s.user.id,
    });
    const mock = new MockMetaAdapter();
    await processPublicationJob(deps(mock), a.jobId);
    await pauseCampaign(
      { db: prisma, adapters: () => mock },
      {
        campaignId: s.campaignId,
        organizationId: s.org.id,
        actor: 'CLIENT',
        userId: s.user.id,
        reason: 'pedido',
      },
    );
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: s.campaignId } })).status).toBe('PAUSADA');
    // Campanha publicada só é cancelada pela administração (pausa na plataforma + liquidação adiada).
    await expect(
      cancelCampaign(prisma, {
        campaignId: s.campaignId,
        actor: 'CLIENT',
        userId: s.user.id,
        organizationId: s.org.id,
        reason: 'x',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });

    const s2 = await submitted();
    await cancelCampaign(prisma, {
      campaignId: s2.campaignId,
      actor: 'CLIENT',
      userId: s2.user.id,
      organizationId: s2.org.id,
      reason: 'mudei de ideias',
    });
    expect(await ledgerBalances(prisma, s2.org.id)).toEqual({ available: 2_000_000, reserved: 0 });
  });

  it('sem conta publicitária mapeada não aprova', async () => {
    const ctx = await makeOrg({ balanceKz: 20000, withAccount: false });
    const c = await draftCampaign(ctx.org.id, ctx.user.id, ctx.creative.id);
    const r = await submitCampaign(
      prisma,
      {
        organizationId: ctx.org.id,
        campaignId: c.id,
        userId: ctx.user.id,
        expectedTotalMinor: TOTAL_7D,
        idempotencyKey: 'noacc-1',
      },
      noIntent,
    );
    await expect(
      approveCampaign(prisma, { campaignId: c.id, versionId: r.versionId, adminId: ctx.user.id }),
    ).rejects.toMatchObject({ code: 'NO_AD_ACCOUNT' });
  });
});
