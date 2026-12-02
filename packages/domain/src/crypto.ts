import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

/**
 * Cifra autenticada AES-256-GCM para tokens/segredos guardados na BD.
 * Formato: k{fingerprint}.{iv}.{tag}.{ciphertext} (base64). O fingerprint (8 hex de SHA-256 da chave) identifica a
 * chave usada, pelo que a rotação funciona sem ambiguidade: TOKEN_ENCRYPTION_KEY (actual) cifra; a actual e
 * TOKEN_ENCRYPTION_KEY_PREVIOUS decifram. O "context" (ex.: "oauth:<accountId>") entra como AAD.
 * Compatibilidade: registos no formato antigo "v1./v2." são decifrados tentando ambas as chaves.
 */
export interface KeyRing {
  current: { id: string; key: Buffer };
  previous?: { id: string; key: Buffer };
}

const keyId = (key: Buffer) => createHash('sha256').update(key).digest('hex').slice(0, 8);

export function keyRingFromEnv(current?: string, previous?: string): KeyRing {
  const parse = (v: string) => {
    const key = Buffer.from(v, 'base64');
    if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY deve ter 32 bytes (base64)');
    return key;
  };
  if (!current) throw new Error('TOKEN_ENCRYPTION_KEY não configurada');
  const c = parse(current);
  const p = previous ? parse(previous) : undefined;
  return { current: { id: keyId(c), key: c }, previous: p ? { id: keyId(p), key: p } : undefined };
}

export function encryptSecret(ring: KeyRing, plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', ring.current.key, iv);
  c.setAAD(Buffer.from(context));
  const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
  return `k${ring.current.id}.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${ct.toString('base64')}`;
}

function tryDecrypt(key: Buffer, ivB: string, tagB: string, ctB: string, context: string): string {
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB, 'base64'));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(Buffer.from(tagB, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ctB, 'base64')), d.final()]).toString('utf8');
}

export function decryptSecret(ring: KeyRing, payload: string, context: string): string {
  const [ver, ivB, tagB, ctB] = payload.split('.');
  const keys = [ring.current, ring.previous].filter(Boolean) as { id: string; key: Buffer }[];
  if (ver?.startsWith('k')) {
    const k = keys.find((x) => x.id === ver.slice(1));
    if (!k) throw new Error('Chave de cifra indisponível para este registo (rotação incompleta?)');
    return tryDecrypt(k.key, ivB, tagB, ctB, context);
  }
  // Formato antigo (v1/v2): a versão não identificava a chave — tenta as disponíveis.
  for (const k of keys) {
    try {
      return tryDecrypt(k.key, ivB, tagB, ctB, context);
    } catch {
      /* tenta a seguinte */
    }
  }
  throw new Error('Não foi possível decifrar o registo com as chaves configuradas');
}

/** true se o registo não está cifrado com a chave actual (deve ser re-cifrado). */
export function needsRotation(ring: KeyRing, payload: string): boolean {
  return payload.split('.')[0] !== `k${ring.current.id}`;
}

export const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
