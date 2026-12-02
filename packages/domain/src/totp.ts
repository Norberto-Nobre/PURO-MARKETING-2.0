import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

/** TOTP RFC 6238 (SHA-1, 30 s, 6 dígitos) — compatível com aplicações autenticadoras. */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error('base32 inválido');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totp(secret: string, time = Date.now(), step = 30): string {
  const counter = Math.floor(time / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const off = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}

/**
 * Verifica com janela de ±1 passo e devolve o passo aceite (ou null). Para impedir a reutilização de um código,
 * o chamador guarda o último passo aceite e recusa passos ≤ a esse (ver AuthService).
 */
export function verifyTotpStep(
  secret: string,
  code: string,
  time = Date.now(),
  lastStep?: number | null,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const base = Math.floor(time / 1000 / 30);
  for (const w of [-1, 0, 1]) {
    const step = base + w;
    if (lastStep !== undefined && lastStep !== null && step <= lastStep) continue;
    const c = totp(secret, step * 30_000);
    if (timingSafeEqual(Buffer.from(c), Buffer.from(code))) return step;
  }
  return null;
}

/** Verifica com janela de ±1 passo. */
export function verifyTotp(secret: string, code: string, time = Date.now()): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  for (const w of [-1, 0, 1]) {
    const c = totp(secret, time + w * 30_000);
    if (timingSafeEqual(Buffer.from(c), Buffer.from(code))) return true;
  }
  return false;
}

export function otpauthUrl(secret: string, account: string, issuer = 'PM2.0 Puro Marketing'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
