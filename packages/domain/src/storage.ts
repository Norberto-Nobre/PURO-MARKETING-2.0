import { createHash, randomUUID } from 'crypto';
import { promises as fs, createReadStream } from 'fs';
import path from 'path';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DomainError } from './errors';

/**
 * Armazenamento privado de media. Local: directório fora de qualquer pasta pública, chaves geradas pelo servidor
 * (sem caminhos do cliente), acesso só via API autenticada. S3: URLs assinadas e temporárias.
 */
export interface StorageDriver {
  readonly name: 'local' | 's3';
  put(orgId: string, bytes: Buffer, ext: string, mime: string): Promise<string>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  signedUrl?(key: string, seconds: number): Promise<string>;
}

const KEY_RE = /^org_[a-z0-9]+\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|mov)$/;

export class LocalStorage implements StorageDriver {
  readonly name = 'local' as const;
  constructor(private readonly root: string) {
    if (!path.isAbsolute(root)) throw new Error('STORAGE_LOCAL_PATH deve ser absoluto');
  }
  private resolve(key: string) {
    if (!KEY_RE.test(key)) throw new DomainError('BAD_KEY', 'Chave de armazenamento inválida', 400);
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep))
      throw new DomainError('BAD_KEY', 'Chave inválida', 400);
    return p;
  }
  async put(orgId: string, bytes: Buffer, ext: string) {
    const key = `org_${orgId.toLowerCase().replace(/[^a-z0-9]/g, '')}/${randomUUID()}.${ext}`;
    const p = this.resolve(key);
    await fs.mkdir(path.dirname(p), { recursive: true, mode: 0o750 });
    await fs.writeFile(p, bytes, { mode: 0o640, flag: 'wx' });
    return key;
  }
  async get(key: string) {
    return fs.readFile(this.resolve(key));
  }
  stream(key: string) {
    return createReadStream(this.resolve(key));
  }
  async delete(key: string) {
    await fs.rm(this.resolve(key), { force: true });
  }
}

export class S3Storage implements StorageDriver {
  readonly name = 's3' as const;
  private client: S3Client;
  constructor(
    private readonly o: {
      endpoint?: string;
      region?: string;
      bucket: string;
      accessKeyId: string;
      secretAccessKey: string;
    },
  ) {
    this.client = new S3Client({
      endpoint: o.endpoint,
      region: o.region ?? 'auto',
      forcePathStyle: !!o.endpoint,
      credentials: { accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey },
    });
  }
  async put(orgId: string, bytes: Buffer, ext: string, mime: string) {
    const key = `org_${orgId.toLowerCase().replace(/[^a-z0-9]/g, '')}/${randomUUID()}.${ext}`;
    await this.client.send(
      new PutObjectCommand({ Bucket: this.o.bucket, Key: key, Body: bytes, ContentType: mime }),
    );
    return key;
  }
  async get(key: string) {
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.o.bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.o.bucket, Key: key }));
  }
  async signedUrl(key: string, seconds: number) {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.o.bucket, Key: key }), {
      expiresIn: Math.min(seconds, 900),
    });
  }
}

export interface SniffResult {
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/quicktime';
  ext: 'jpg' | 'png' | 'webp' | 'mp4' | 'mov';
  type: 'IMAGE' | 'VIDEO';
}

/** Validação por assinatura binária (magic bytes) — nunca pelo nome/MIME declarado pelo cliente. */
export function sniffMedia(b: Buffer): SniffResult | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
    return { mime: 'image/jpeg', ext: 'jpg', type: 'IMAGE' };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { mime: 'image/png', ext: 'png', type: 'IMAGE' };
  if (b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP')
    return { mime: 'image/webp', ext: 'webp', type: 'IMAGE' };
  if (b.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = b.subarray(8, 12).toString('ascii');
    if (brand === 'qt  ') return { mime: 'video/quicktime', ext: 'mov', type: 'VIDEO' };
    return { mime: 'video/mp4', ext: 'mp4', type: 'VIDEO' };
  }
  return null;
}

/** Dimensões de PNG/JPEG (para limites de formato); null se não determinável. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  if (b[0] === 0x89 && b.length > 24) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length - 9) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

export const sha256Hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Protecção SSRF para importações por URL: só https, sem IPs privados/loopback/link-local, sem portas não standard. */
export function assertSafeImportUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new DomainError('BAD_URL', 'URL inválido', 400);
  }
  if (u.protocol !== 'https:') throw new DomainError('BAD_URL', 'Apenas https', 400);
  if (u.port && u.port !== '443') throw new DomainError('BAD_URL', 'Porta não permitida', 400);
  if (u.username || u.password) throw new DomainError('BAD_URL', 'Credenciais no URL não permitidas', 400);
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(h))
    throw new DomainError('BAD_URL', 'Destino não permitido', 400);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':'))
    throw new DomainError('BAD_URL', 'Endereços IP literais não permitidos', 400);
  return u;
}
