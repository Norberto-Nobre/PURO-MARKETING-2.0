import { describe, expect, it } from 'vitest';
import { loginSchema, normalizeAoPhone, registerSchema } from './schemas';

describe('normalizeAoPhone', () => {
  it.each([
    '923000000',
    '923 000 000',
    '+244 923 000 000',
    '+244923000000',
    '00244 923-000-000',
    '(244) 923.000.000',
  ])('normaliza %s para E.164', (v) => expect(normalizeAoPhone(v)).toBe('+244923000000'));
  it.each(['', null, undefined, '823000000', '92300000', '9230000000', '+351 923 000 000', 'abc'])(
    'rejeita %s',
    (v) => expect(normalizeAoPhone(v as string)).toBeNull(),
  );
});

const base = { email: 'Pessoa@Exemplo.ao', password: 'Teste12345abc', acceptTerms: true as const };

describe('registerSchema', () => {
  it('conta individual: nome a partir de primeiro+último e organização com o nome da pessoa', () => {
    const r = registerSchema.parse({
      ...base,
      accountType: 'INDIVIDUAL',
      firstName: 'Ana',
      lastName: 'Silva',
      phone: '923 000 000',
    });
    expect(r).toMatchObject({
      name: 'Ana Silva',
      organizationName: 'Ana Silva',
      phone: '+244923000000',
      email: 'pessoa@exemplo.ao',
    });
  });
  it('conta empresa exige nome da empresa', () => {
    const r = registerSchema.safeParse({
      ...base,
      accountType: 'COMPANY',
      firstName: 'Ana',
      lastName: 'Silva',
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join('.'))).toContain('organizationName');
  });
  it('mantém compatibilidade com { name, organizationName } (tipo por defeito: COMPANY)', () => {
    const r = registerSchema.parse({ ...base, name: 'Ana Silva', organizationName: 'Pastelaria Lda' });
    expect(r).toMatchObject({
      accountType: 'COMPANY',
      name: 'Ana Silva',
      organizationName: 'Pastelaria Lda',
    });
  });
  it('rejeita telemóvel inválido e falta de consentimento', () => {
    expect(
      registerSchema.safeParse({ ...base, name: 'Ana', organizationName: 'X Lda', phone: '12345' }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...base, acceptTerms: false, name: 'Ana', organizationName: 'X Lda' })
        .success,
    ).toBe(false);
  });
  it('exige nome (primeiro e último, ou completo)', () => {
    const r = registerSchema.safeParse({ ...base, accountType: 'INDIVIDUAL', firstName: 'Ana' });
    expect(r.error?.issues.map((i) => i.path.join('.'))).toContain('lastName');
  });
});

describe('loginSchema', () => {
  it('aceita a opção "Manter sessão iniciada"', () => {
    expect(loginSchema.parse({ email: 'a@b.ao', password: 'x', remember: false }).remember).toBe(false);
  });
});
