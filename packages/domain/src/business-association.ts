import { BUSINESS_CATALOG, associateBusiness, normalizeBusinessLabel } from '@pm2/contracts';
import { Tx } from '@pm2/database';
import { audit } from './audit';
import { DomainError } from './errors';

export type AssociationStatus = 'AUTO_ASSOCIATED' | 'PENDING_REVIEW' | 'CONFIRMED' | 'REJECTED';

export interface ResolvedAssociation {
  id: string;
  label: string;
  templateSlug: string | null;
  status: AssociationStatus;
  /** true quando a associação ainda precisa de revisão humana (incerta ou rejeitada). */
  needsReview: boolean;
  reused: boolean;
}

/** Associações confirmadas/automáticas dispensam revisão; incertas ou rejeitadas exigem revisão humana. */
export function associationNeedsReview(status: string, templateSlug: string | null): boolean {
  return !templateSlug || status === 'PENDING_REVIEW' || status === 'REJECTED';
}

/**
 * Resolve o texto livre de "Outro" (ex.: "Venda de batatas"):
 *  - se o negócio já foi guardado, reutiliza a associação (e regista REUSED no histórico);
 *  - senão associa ao modelo publicado mais próximo e guarda — HIGH → AUTO_ASSOCIATED; LOW/NONE → PENDING_REVIEW.
 * Só modelos PUBLICADOS são candidatos; nunca cria modelos, interesses nem IDs.
 */
export async function resolveBusinessAssociation(
  tx: Tx,
  p: { text: string; organizationId: string; userId?: string },
): Promise<ResolvedAssociation> {
  const normalized = normalizeBusinessLabel(p.text);
  if (normalized.length < 3) throw new DomainError('VALIDATION', 'Descreva o tipo de negócio', 422);
  const existing = await tx.businessAssociation.findUnique({ where: { normalized } });
  if (existing) {
    await tx.businessAssociation.update({
      where: { id: existing.id },
      data: { usageCount: { increment: 1 } },
    });
    await tx.businessAssociationEvent.create({
      data: {
        associationId: existing.id,
        event: 'REUSED',
        toSlug: existing.templateSlug,
        actorType: 'USER',
        actorId: p.userId ?? null,
        organizationId: p.organizationId,
      },
    });
    return {
      id: existing.id,
      label: existing.label,
      templateSlug: existing.templateSlug,
      status: existing.status as AssociationStatus,
      needsReview: associationNeedsReview(existing.status, existing.templateSlug),
      reused: true,
    };
  }
  const published = await tx.audienceTemplate.findMany({
    where: { status: 'PUBLISHED' },
    select: { slug: true, name: true, category: true },
  });
  const candidates = published.map((t) => ({
    ...t,
    aliases: BUSINESS_CATALOG.find((c) => c.slug === t.slug)?.aliases ?? [],
  }));
  const r = associateBusiness(p.text, candidates);
  const status: AssociationStatus = r.confidence === 'HIGH' ? 'AUTO_ASSOCIATED' : 'PENDING_REVIEW';
  const created = await tx.businessAssociation.create({
    data: {
      label: p.text.trim().slice(0, 160),
      normalized,
      templateSlug: r.slug,
      status,
      confidence: r.confidence,
      score: r.score,
      createdByOrgId: p.organizationId,
    },
  });
  await tx.businessAssociationEvent.create({
    data: {
      associationId: created.id,
      event: 'CREATED',
      toSlug: r.slug,
      actorType: 'SYSTEM',
      actorId: p.userId ?? null,
      organizationId: p.organizationId,
      reason: `Associação automática (confiança ${r.confidence}, pontuação ${r.score})`,
    },
  });
  return {
    id: created.id,
    label: created.label,
    templateSlug: r.slug,
    status,
    needsReview: associationNeedsReview(status, r.slug),
    reused: false,
  };
}

/**
 * Revisão por um administrador autorizado. Afecta apenas campanhas FUTURAS: as versões já submetidas/aprovadas
 * mantêm o público congelado (audiencePayload), pelo que nenhuma campanha activa muda de segmentação.
 */
export async function reviewBusinessAssociation(
  tx: Tx,
  p: {
    id: string;
    action: 'CONFIRM' | 'REASSIGN' | 'REJECT';
    templateSlug?: string;
    reason: string;
    adminId: string;
  },
) {
  const a = await tx.businessAssociation.findUnique({ where: { id: p.id } });
  if (!a) throw new DomainError('NOT_FOUND', 'Associação não encontrada', 404);
  let toSlug = a.templateSlug;
  let status: AssociationStatus;
  if (p.action === 'REASSIGN') {
    const t = await tx.audienceTemplate.findUnique({ where: { slug: p.templateSlug! } });
    if (!t || t.status !== 'PUBLISHED')
      throw new DomainError('VALIDATION', 'Público de destino inexistente ou não publicado', 422);
    toSlug = t.slug;
    status = 'CONFIRMED';
  } else if (p.action === 'CONFIRM') {
    if (!a.templateSlug)
      throw new DomainError('VALIDATION', 'Sem público associado: use "Reatribuir" para escolher um', 422);
    status = 'CONFIRMED';
  } else status = 'REJECTED';

  const updated = await tx.businessAssociation.update({
    where: { id: a.id },
    data: {
      templateSlug: toSlug,
      status,
      confidence: p.action === 'REJECT' ? a.confidence : 'ADMIN',
      reviewedById: p.adminId,
      reviewedAt: new Date(),
    },
  });
  await tx.businessAssociationEvent.create({
    data: {
      associationId: a.id,
      event: p.action === 'CONFIRM' ? 'CONFIRMED' : p.action === 'REASSIGN' ? 'REASSIGNED' : 'REJECTED',
      fromSlug: a.templateSlug,
      toSlug,
      actorType: 'ADMIN',
      actorId: p.adminId,
      reason: p.reason,
    },
  });
  // Perfis ligados a este negócio: actualiza o público sugerido e o indicador de revisão para campanhas futuras.
  await tx.businessProfile.updateMany({
    where: { businessAssociationId: a.id },
    data: { suggestedTypeSlug: toSlug, needsReview: associationNeedsReview(status, toSlug) },
  });
  await audit(tx, {
    actorType: 'ADMIN',
    actorUserId: p.adminId,
    action: `business_association.${p.action.toLowerCase()}`,
    targetType: 'business_association',
    targetId: a.id,
    data: { from: a.templateSlug, to: toSlug, status, reason: p.reason },
  });
  return updated;
}

/** Modelo de público efectivo de um perfil: o tipo escolhido, ou — em "Outro" — o negócio associado. */
export function effectiveTemplateSlug(profile: {
  businessTypeSlug: string;
  suggestedTypeSlug?: string | null;
}): string | null {
  if (profile.businessTypeSlug !== 'outro') return profile.businessTypeSlug;
  return profile.suggestedTypeSlug ?? null;
}
