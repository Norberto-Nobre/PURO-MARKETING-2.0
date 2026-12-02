import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp } from '../../apps/api/src/bootstrap';
import { prisma } from './helpers';
import { encryptSecret, generateTotpSecret, keyRingFromEnv, totp } from '@pm2/domain';

export async function bootApp(): Promise<INestApplication> {
  process.env.THROTTLE_DISABLED = 'true';
  const app = await createApp();
  await app.init();
  return app;
}

/** Cliente HTTP com cookies (sessão + CSRF), como um navegador. */
export class Client {
  cookies: string[] = [];
  csrf = '';
  orgId?: string;
  constructor(private readonly app: INestApplication) {}
  private apply(r: request.Test, csrf = true) {
    if (this.cookies.length) r.set('Cookie', this.cookies.join('; '));
    if (csrf && this.csrf) r.set('x-csrf-token', this.csrf);
    if (this.orgId) r.set('x-org-id', this.orgId);
    return r;
  }
  private store(res: request.Response) {
    const set = res.headers['set-cookie'] as unknown as string[] | undefined;
    for (const c of set ?? []) {
      const kv = c.split(';')[0];
      const name = kv.split('=')[0];
      this.cookies = this.cookies.filter((x) => !x.startsWith(name + '='));
      if (!/Expires=Thu, 01 Jan 1970/.test(c)) this.cookies.push(kv);
    }
    return res;
  }
  async init() {
    const r = await this.apply(request(this.app.getHttpServer()).get('/api/auth/csrf'));
    this.store(r);
    this.csrf = r.body.csrfToken;
    return this;
  }
  async get(url: string) {
    return this.store(await this.apply(request(this.app.getHttpServer()).get(url)));
  }
  async post(url: string, body: unknown = {}, opts: { csrf?: boolean } = {}) {
    return this.store(
      await this.apply(request(this.app.getHttpServer()).post(url), opts.csrf !== false).send(body as object),
    );
  }
  async patch(url: string, body: unknown = {}) {
    return this.store(await this.apply(request(this.app.getHttpServer()).patch(url)).send(body as object));
  }
  async put(url: string, body: unknown = {}) {
    return this.store(await this.apply(request(this.app.getHttpServer()).put(url)).send(body as object));
  }
  async upload(url: string, buf: Buffer, filename: string) {
    return this.store(
      await this.apply(request(this.app.getHttpServer()).post(url)).attach('file', buf, filename),
    );
  }
}

let n = 0;
export async function registerAndLogin(app: INestApplication, opts: { verify?: boolean } = {}) {
  n++;
  const email = `cliente${n}.${Date.now()}@teste.ao`;
  const c = await new Client(app).init();
  const reg = await c.post('/api/auth/register', {
    name: 'Cliente Teste',
    email,
    password: 'SenhaForte123',
    organizationName: `Empresa ${n}`,
    acceptTerms: true,
  });
  if (reg.status !== 201) throw new Error('register failed ' + JSON.stringify(reg.body));
  if (opts.verify !== false)
    await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
  const login = await c.post('/api/auth/login', { email, password: 'SenhaForte123' });
  if (login.status !== 200) throw new Error('login failed ' + JSON.stringify(login.body));
  const me = await c.get('/api/auth/me');
  c.orgId = me.body.organizations[0].id;
  return { c, email, orgId: c.orgId!, userId: me.body.user.id as string };
}

export async function makeAdmin(app: INestApplication, roles: string[] = ['SUPER_ADMIN'], withMfa = true) {
  const { c, email, userId } = await registerAndLogin(app);
  const rs = await prisma.role.findMany({ where: { key: { in: roles } } });
  for (const r of rs) await prisma.userRole.create({ data: { userId, roleId: r.id } });
  let secret: string | undefined;
  if (withMfa) {
    secret = generateTotpSecret();
    const ring = keyRingFromEnv(process.env.TOKEN_ENCRYPTION_KEY);
    await prisma.user.update({
      where: { id: userId },
      data: { mfaSecretEnc: encryptSecret(ring, secret, `mfa:${userId}`), mfaEnabledAt: new Date() },
    });
    const login = await c.post('/api/auth/login', {
      email,
      password: 'SenhaForte123',
      mfaCode: totp(secret),
    });
    if (login.status !== 200) throw new Error('admin login failed ' + JSON.stringify(login.body));
  }
  c.orgId = undefined;
  return { c, userId, email, secret };
}

export const PNG_1080 = (() => {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(1080, 16);
  b.writeUInt32BE(1080, 20);
  return b;
})();
