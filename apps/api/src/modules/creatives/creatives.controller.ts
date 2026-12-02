import {
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
  Body,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AppConfig } from '@pm2/config';
import { DomainError, StorageDriver, audit, imageSize, sha256Hex, sniffMedia } from '@pm2/domain';
import { AuthUser, CurrentOrg, CurrentUser, OrgContext, RequireOrg } from '../../common/context';
import { PrismaService } from '../../common/prisma.service';
import { APP_CONFIG, STORAGE } from '../../common/tokens';

const MAX_IMAGE = 30 * 1024 * 1024;

@ApiTags('creatives')
@RequireOrg()
@Controller('creatives')
export class CreativesController {
  constructor(
    private readonly db: PrismaService,
    @Inject(STORAGE) private readonly storage: StorageDriver,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
  ) {}

  @Get()
  async list(@CurrentOrg() org: OrgContext, @Query('category') category?: string) {
    const items = await this.db.creative.findMany({
      where: {
        organizationId: org.id,
        deletedAt: null,
        ...(category ? { category: String(category).slice(0, 60) } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return items.map((c) => ({
      id: c.id,
      type: c.type,
      name: c.name,
      category: c.category,
      mime: c.mime,
      sizeBytes: Number(c.sizeBytes),
      width: c.width,
      height: c.height,
      aiGenerated: c.aiGenerated,
      createdAt: c.createdAt,
      url: `/api/creatives/${c.id}/file`,
    }));
  }

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      // Limite rígido do multer = STORAGE_MAX_UPLOAD_MB (o ficheiro é mantido em memória durante a validação).
      limits: {
        fileSize: Number(process.env.STORAGE_MAX_UPLOAD_MB ?? 100) * 1024 * 1024,
        files: 1,
        fields: 5,
      },
    }),
  )
  async upload(
    @CurrentUser() u: AuthUser,
    @CurrentOrg() org: OrgContext,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { name?: string; category?: string },
  ) {
    if (!file?.buffer) throw new DomainError('NO_FILE', 'Envie um ficheiro', 400);
    const sniff = sniffMedia(file.buffer);
    if (!sniff)
      throw new DomainError('BAD_MEDIA', 'Formato não suportado. Use JPG, PNG, WEBP, MP4 ou MOV.', 415);
    const max = sniff.type === 'IMAGE' ? MAX_IMAGE : this.cfg.STORAGE_MAX_UPLOAD_MB * 1024 * 1024;
    if (file.size > max)
      throw new DomainError(
        'TOO_LARGE',
        `Ficheiro demasiado grande (máx. ${Math.round(max / 1048576)} MB)`,
        413,
      );
    const dims = sniff.type === 'IMAGE' ? imageSize(file.buffer) : null;
    if (dims && (dims.width < 500 || dims.height < 500))
      throw new DomainError('TOO_SMALL', 'A imagem deve ter pelo menos 500×500 px', 422);
    const key = await this.storage.put(org.id, file.buffer, sniff.ext, sniff.mime);
    const c = await this.db.creative.create({
      data: {
        organizationId: org.id,
        type: sniff.type,
        name:
          (body?.name || file.originalname || 'criativo').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 200) ||
          'criativo',
        category: body?.category ? String(body.category).slice(0, 60) : null,
        storageDriver: this.storage.name,
        storageKey: key,
        mime: sniff.mime,
        sizeBytes: BigInt(file.size),
        sha256: sha256Hex(file.buffer),
        width: dims?.width,
        height: dims?.height,
        uploadedById: u.id,
      },
    });
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'USER',
        actorUserId: u.id,
        organizationId: org.id,
        action: 'creative.upload',
        targetType: 'creative',
        targetId: c.id,
      }),
    );
    return { id: c.id, type: c.type, name: c.name, url: `/api/creatives/${c.id}/file` };
  }

  /** Ficheiros privados: servidos apenas a membros da organização (ou URL assinada temporária no S3). */
  @Get(':id/file')
  async file(@CurrentOrg() org: OrgContext, @Param('id') id: string, @Res() res: Response) {
    const c = await this.db.creative.findFirst({ where: { id, organizationId: org.id, deletedAt: null } });
    if (!c) throw new DomainError('NOT_FOUND', 'Criativo não encontrado', 404);
    if (this.storage.signedUrl) return res.redirect(302, await this.storage.signedUrl(c.storageKey, 300));
    const bytes = await this.storage.get(c.storageKey);
    res.setHeader('Content-Type', c.mime);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.end(bytes);
  }

  /** Eliminação segura: soft-delete se usado em campanhas (rastreabilidade); remove ficheiro se não usado. */
  @Delete(':id')
  async remove(@CurrentUser() u: AuthUser, @CurrentOrg() org: OrgContext, @Param('id') id: string) {
    const c = await this.db.creative.findFirst({ where: { id, organizationId: org.id, deletedAt: null } });
    if (!c) throw new DomainError('NOT_FOUND', 'Criativo não encontrado', 404);
    const used = await this.db.$queryRaw<
      { n: bigint }[]
    >`SELECT COUNT(*) AS n FROM campaign_versions v JOIN campaigns c ON c.id = v.campaign_id WHERE c.organization_id = ${org.id} AND JSON_UNQUOTE(JSON_EXTRACT(v.data, '$.creativeId')) = ${id}`;
    await this.db.creative.update({ where: { id }, data: { deletedAt: new Date() } });
    if (Number(used[0]?.n ?? 0) === 0) await this.storage.delete(c.storageKey).catch(() => undefined);
    await this.db.$transaction((tx) =>
      audit(tx, {
        actorType: 'USER',
        actorUserId: u.id,
        organizationId: org.id,
        action: 'creative.delete',
        targetType: 'creative',
        targetId: id,
      }),
    );
    return { ok: true, retainedForAudit: Number(used[0]?.n ?? 0) > 0 };
  }
}
