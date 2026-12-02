import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, totp, verifyTotp, verifyTotpStep } from './totp';
import { decryptSecret, encryptSecret, keyRingFromEnv, needsRotation } from './crypto';
import { sniffMedia, assertSafeImportUrl, imageSize } from './storage';
import { buildAudiencePayload } from './audience';

describe('TOTP RFC 6238', () => {
  it('vector oficial (SHA-1, T=59s)', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(totp(secret, 59_000)).toBe('287082');
    expect(totp(secret, 1111111109_000)).toBe('081804');
  });
  it('janela ±1 e rejeição', () => {
    const s = base32Encode(Buffer.from('12345678901234567890'));
    expect(verifyTotp(s, totp(s, 1_000_000_000_000 - 30_000), 1_000_000_000_000)).toBe(true);
    expect(verifyTotp(s, '000000', 1_000_000_000_000)).toBe(false);
    expect(verifyTotp(s, 'abc', 1_000_000_000_000)).toBe(false);
    expect(base32Decode(base32Encode(Buffer.from('hello'))).toString()).toBe('hello');
  });
});

describe('TOTP anti-replay', () => {
  it('o mesmo código não é aceite duas vezes', () => {
    const s = base32Encode(Buffer.from('12345678901234567890'));
    const t = 1_000_000_000_000;
    const step = verifyTotpStep(s, totp(s, t), t);
    expect(step).toBe(Math.floor(t / 30000));
    expect(verifyTotpStep(s, totp(s, t), t, step)).toBeNull();
    expect(verifyTotpStep(s, totp(s, t + 30_000), t + 30_000, step)).toBe(step! + 1);
  });
});

describe('cifra AES-GCM', () => {
  const k1 = Buffer.alloc(32, 1).toString('base64');
  const k2 = Buffer.alloc(32, 2).toString('base64');
  it('cifra/decifra com contexto e rotação real (antiga passa a anterior)', () => {
    const ringOld = keyRingFromEnv(k1);
    const enc = encryptSecret(ringOld, 'token-secreto', 'oauth:a1');
    expect(enc).not.toContain('token-secreto');
    expect(decryptSecret(ringOld, enc, 'oauth:a1')).toBe('token-secreto');
    expect(() => decryptSecret(ringOld, enc, 'oauth:OUTRO')).toThrow();
    // rotação: nova chave actual, antiga em TOKEN_ENCRYPTION_KEY_PREVIOUS
    const ringNew = keyRingFromEnv(k2, k1);
    expect(decryptSecret(ringNew, enc, 'oauth:a1')).toBe('token-secreto');
    expect(needsRotation(ringNew, enc)).toBe(true);
    const re = encryptSecret(ringNew, 'token-secreto', 'oauth:a1');
    expect(needsRotation(ringNew, re)).toBe(false);
    // depois de retirar a anterior, registos antigos falham de forma explícita
    expect(() => decryptSecret(keyRingFromEnv(k2), enc, 'oauth:a1')).toThrow(/indisponível/);
  });
  it('lê o formato antigo v2.', () => {
    const { createCipheriv, randomBytes } = require('crypto');
    const key = Buffer.from(k1, 'base64');
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    c.setAAD(Buffer.from('mfa:u1'));
    const ct = Buffer.concat([c.update('SEGREDO', 'utf8'), c.final()]);
    const legacy = `v2.${iv.toString('base64')}.${c.getAuthTag().toString('base64')}.${ct.toString('base64')}`;
    expect(decryptSecret(keyRingFromEnv(k2, k1), legacy, 'mfa:u1')).toBe('SEGREDO');
  });
  it('recusa chave com tamanho errado', () => expect(() => keyRingFromEnv('abc')).toThrow());
});

describe('uploads e SSRF', () => {
  it('detecta tipo por magic bytes', () => {
    expect(sniffMedia(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))?.mime).toBe(
      'image/jpeg',
    );
    expect(sniffMedia(Buffer.from('<?php echo 1; ?>....'))).toBeNull();
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8)]);
    expect(sniffMedia(mp4)?.type).toBe('VIDEO');
  });
  it('dimensões PNG', () => {
    const png = Buffer.alloc(32);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(1080, 16);
    png.writeUInt32BE(1350, 20);
    expect(imageSize(png)).toEqual({ width: 1080, height: 1350 });
  });
  it('bloqueia URLs perigosos', () => {
    for (const u of [
      'http://x.com/a',
      'https://127.0.0.1/a',
      'https://localhost/a',
      'https://[::1]/a',
      'https://a.com:8443/x',
      'https://u:p@a.com/',
      'file:///etc/passwd',
      'https://metadata.internal/',
    ]) {
      expect(() => assertSafeImportUrl(u)).toThrow();
    }
    expect(assertSafeImportUrl('https://cdn.example.com/a.jpg').hostname).toBe('cdn.example.com');
  });
});

describe('PM Audience Engine', () => {
  const tpl = {
    slug: 'imobiliaria',
    name: 'Imobiliária',
    objectives: ['LEADS', 'MESSAGES'] as any,
    recommendedObjective: 'LEADS' as const,
    geoMode: 'NEARBY' as const,
    geoRadiusKm: 5,
    regulated: 'HOUSING',
  };
  it('categoria regulada exige revisão especial e raio mínimo', () => {
    const p = buildAudiencePayload({
      template: tpl,
      templateVersionId: 'v1',
      objective: 'LEADS',
      profile: { province: 'Luanda', latitude: -8.8, longitude: 13.2 },
    });
    expect(p.requiresSpecialReview).toBe(true);
    expect(p.geo.radiusKm).toBe(25);
    expect(p.ageMin).toBe(18);
  });
  it('sem coordenadas → fallback para província; Outro exige revisão', () => {
    const p = buildAudiencePayload({
      template: { ...tpl, regulated: 'NONE' },
      templateVersionId: 'v1',
      objective: 'MESSAGES',
      profile: { province: 'Huíla' },
    });
    expect(p.geo).toEqual({ mode: 'PROVINCE', country: 'AO', province: 'Huíla' });
    expect(p.warnings.length).toBeGreaterThan(0);
    const o = buildAudiencePayload({
      template: null,
      templateVersionId: null,
      objective: 'MESSAGES',
      geoMode: 'COUNTRY',
      profile: { province: 'Luanda' },
    });
    expect(o.requiresSpecialReview).toBe(true);
    expect(o.strategy).toBe('BROAD_COUNTRY');
  });
});
