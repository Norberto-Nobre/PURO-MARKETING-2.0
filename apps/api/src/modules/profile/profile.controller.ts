import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  BUSINESS_CATALOG,
  BusinessProfileInput,
  OTHER_BUSINESS_SLUG,
  businessProfileSchema,
  searchBusinessTypes,
  suggestForOther,
  Provinces,
  ObjectiveLabels,
} from '@pm2/contracts';
import { DomainError, audit } from '@pm2/domain';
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
    return {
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
    let suggested: string | null = null;
    let needsReview = false;
    if (b.businessTypeSlug === OTHER_BUSINESS_SLUG) {
      if (!b.businessTypeOther) throw new DomainError('VALIDATION', 'Descreva o tipo de negócio', 422);
      suggested = suggestForOther(b.businessTypeOther)?.slug ?? null;
      needsReview = true;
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
      businessTypeOther: b.businessTypeOther || null,
      suggestedTypeSlug: suggested,
      needsReview,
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
    const saved = await this.db.$transaction(async (tx) => {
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
    return { ok: true, needsReview, suggestedTypeSlug: suggested, id: saved.id };
  }
}
