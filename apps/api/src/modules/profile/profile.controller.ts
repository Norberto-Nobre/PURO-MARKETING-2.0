import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  BUSINESS_CATALOG,
  BusinessProfileInput,
  OTHER_BUSINESS_SLUG,
  businessProfileSchema,
  normalizeBusinessLabel,
  searchBusinessTypes,
  Provinces,
  ObjectiveLabels,
} from '@pm2/contracts';
import { DomainError, associationNeedsReview, audit, resolveBusinessAssociation } from '@pm2/domain';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, Public, RequireOrg } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { Z } from '../../common/zod.pipe';

@ApiTags('business-profile')
@Controller()
export class ProfileController {
  constructor(private readonly db: PrismaService) {}

  @Public()
  @Get('business-types')
  async types(@Query('q') q?: string) {
    const published = await this.db.audienceTemplate.findMany({
      where: { status: 'PUBLISHED' },
      select: { slug: true, name: true, category: true },
    });
    const slugs = new Set(published.map((p) => p.slug));
    const catalog = BUSINESS_CATALOG.filter((t) => slugs.has(t.slug));
    const extra = published
      .filter((p) => !BUSINESS_CATALOG.some((t) => t.slug === p.slug))
      .map((p) => ({ ...p, aliases: [] as string[] }));
    const list = q
      ? searchBusinessTypes(String(q).slice(0, 60), [...catalog, ...(extra as any)], 15)
      : [...catalog, ...extra];
    // Negócios guardados (ex.: "Venda de batatas") só aparecem a outras organizações DEPOIS de validados por um
    // administrador (CONFIRMED): descrições particulares escritas por clientes nunca são expostas sem revisão.
    const nq = q ? normalizeBusinessLabel(String(q).slice(0, 60)) : '';
    const saved =
      nq.length >= 3
        ? await this.db.businessAssociation.findMany({
            where: { normalized: { contains: nq }, status: 'CONFIRMED', templateSlug: { not: null } },
            orderBy: { usageCount: 'desc' },
            take: 5,
            select: { label: true, templateSlug: true },
          })
        : [];
    return {
      saved: saved.map((a) => ({
        label: a.label,
        templateSlug: a.templateSlug,
        templateName: published.find((p) => p.slug === a.templateSlug)?.name ?? a.templateSlug,
      })),
      items: list.map((t: any) => ({
        slug: t.slug,
        name: t.name,
        category: t.category,
        recommendedObjective: t.recommendedObjective ?? null,
        regulated: t.regulated ?? 'NONE',
      })),
      other: { slug: OTHER_BUSINESS_SLUG, name: 'Outro' },
      provinces: Provinces,
      objectiveLabels: ObjectiveLabels,
    };
  }

  @RequireOrg()
  @Get('business-profile')
  async get(@CurrentOrg() org: OrgContext) {
    const p = await this.db.businessProfile.findUnique({ where: { organizationId: org.id } });
    const o = await this.db.organization.findUniqueOrThrow({ where: { id: org.id } });
    return {
      organization: { id: o.id, name: o.name, status: o.status, verificationStatus: o.verificationStatus },
      profile: p
        ? {
            ...p,
            latitude: p.latitude ? Number(p.latitude) : null,
            longitude: p.longitude ? Number(p.longitude) : null,
          }
        : null,
    };
  }

  @RequireOrg('OWNER', 'ADMIN')
  @Put('business-profile')
  async put(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @Body(Z(businessProfileSchema)) b: BusinessProfileInput,
  ) {
    if (b.businessTypeSlug === OTHER_BUSINESS_SLUG) {
      if (!b.businessTypeOther) throw new DomainError('VALIDATION', 'Descreva o tipo de negócio', 422);
    } else {
      const t = await this.db.audienceTemplate.findUnique({ where: { slug: b.businessTypeSlug } });
      if (!t || t.status !== 'PUBLISHED')
        throw new DomainError('VALIDATION', 'Tipo de negócio inválido', 422);
    }
    const data = {
      tradeName: b.tradeName,
      legalName: b.legalName || null,
      nif: b.nif || null,
      email: b.email || null,
      phone: b.phone || null,
      businessTypeSlug: b.businessTypeSlug,
      businessTypeOther: b.businessTypeSlug === OTHER_BUSINESS_SLUG ? b.businessTypeOther || null : null,
      suggestedTypeSlug: null as string | null,
      needsReview: false,
      businessAssociationId: null as string | null,
      province: b.province,
      municipality: b.municipality || null,
      address: b.address || null,
      latitude: b.latitude ?? null,
      longitude: b.longitude ?? null,
      website: b.website || null,
      whatsappNumber: b.whatsappNumber || null,
      language: b.language,
      openingHours: b.openingHours || null,
    };
    const before = await this.db.businessProfile.findUnique({ where: { organizationId: org.id } });
    if (before && before.whatsappNumber !== data.whatsappNumber) (data as any).whatsappVerified = false;
    let association: Awaited<ReturnType<typeof resolveBusinessAssociation>> | null = null;
    const saved = await this.db.$transaction(async (tx) => {
      if (b.businessTypeSlug === OTHER_BUSINESS_SLUG) {
        // Reutiliza o negócio se já foi guardado; senão associa ao público mais próximo e guarda-o.
        const sameText =
          before?.businessAssociationId &&
          before.businessTypeOther &&
          normalizeBusinessLabel(before.businessTypeOther) === normalizeBusinessLabel(b.businessTypeOther!);
        association = sameText
          ? await tx.businessAssociation
              .findUnique({ where: { id: before!.businessAssociationId! } })
              .then((a) =>
                a
                  ? {
                      id: a.id,
                      label: a.label,
                      templateSlug: a.templateSlug,
                      status: a.status as any,
                      needsReview: associationNeedsReview(a.status, a.templateSlug),
                      reused: true,
                    }
                  : null,
              )
          : null;
        association ??= await resolveBusinessAssociation(tx, {
          text: b.businessTypeOther!,
          organizationId: org.id,
          userId: u.id,
        });
        data.suggestedTypeSlug = association.templateSlug;
        data.needsReview = association.needsReview;
        data.businessAssociationId = association.id;
      }
      const s = await tx.businessProfile.upsert({
        where: { organizationId: org.id },
        update: data,
        create: { ...data, organizationId: org.id },
      });
      if (b.brandPrimaryColor)
        await tx.brand.upsert({
          where: { organizationId: org.id },
          update: { primaryColor: b.brandPrimaryColor },
          create: { organizationId: org.id, primaryColor: b.brandPrimaryColor },
        });
      await tx.organization.update({ where: { id: org.id }, data: { name: b.tradeName } });
      await audit(tx, {
        actorType: 'USER',
        actorUserId: u.id,
        organizationId: org.id,
        action: 'profile.update',
        targetType: 'business_profile',
        targetId: s.id,
      });
      return s;
    });
    const a = association as Awaited<ReturnType<typeof resolveBusinessAssociation>> | null;
    return {
      ok: true,
      needsReview: data.needsReview,
      suggestedTypeSlug: data.suggestedTypeSlug,
      association: a
        ? {
            // O texto devolvido é sempre o do próprio cliente (nunca o rótulo escrito por outra organização).
            label: b.businessTypeOther,
            templateSlug: a.templateSlug,
            status: a.status,
            reused: a.reused,
            templateName: a.templateSlug
              ? ((await this.db.audienceTemplate.findUnique({ where: { slug: a.templateSlug } }))?.name ??
                a.templateSlug)
              : null,
          }
        : null,
      id: saved.id,
    };
  }
}
