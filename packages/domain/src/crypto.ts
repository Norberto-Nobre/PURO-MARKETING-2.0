import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * Cifra autenticada AES-256-GCM para tokens/segredos guardados na BD.
 * Formato: v{keyVersion}.{iv b64}.{tag b64}.{ciphertext b64}. O "context" (ex.: "oauth:<accountId>") entra como AAD,
 * impedindo copiar um token cifrado para outro registo. Rotação: chave actual + chave anterior aceites na leitura.
 */
export interface KeyRing {
  current: { version: number; key: Buffer };
  previous?: { version: number; key: Buffer };
}

export function keyRingFromEnv(current?: string, previous?: string): KeyRing {
  const parse = (v: string) => {
    const key = Buffer.from(v, 'base64');
    if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY deve ter 32 bytes (base64)');
    return key;
  };
  if (!current) throw new Error('TOKEN_ENCRYPTION_KEY não configurada');
  return {
    current: { version: 2, key: parse(current) },
    previous: previous ? { version: 1, key: parse(previous) } : undefined,
  };
}

export function encryptSecret(ring: KeyRing, plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', ring.current.key, iv);
  c.setAAD(Buffer.from(context));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return `v${ring.current.version}.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${ct.toString('base64')}`;
}

export function decryptSecret(ring: KeyRing, payload: string, context: string): string {
  const [ver, ivB, tagB, ctB] = payload.split('.');
  const version = Number(ver?.slice(1));
  const k = [ring.current, ring.previous].find((x) => x && x.version === version);
  if (!k) throw new Error('Chave de cifra indisponível para esta versão');
  const d = createDecipheriv('aes-256-gcm', k.key, Buffer.from(ivB, 'base64'));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(Buffer.from(tagB, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ctB, 'base64')), d.final()]).toString('utf8');
}

export function needsRotation(ring: KeyRing, payload: string): boolean {
  return Number(payload.split('.')[0]?.slice(1)) !== ring.current.version;
}

export const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
