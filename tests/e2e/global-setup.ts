import { execSync } from 'child_process';
import path from 'path';

export default async function globalSetup() {
  const url = process.env.E2E_DATABASE_URL ?? 'mysql://pm2:pm2_local_dev@127.0.0.1:3306/pm2_e2e_test';
  const db = url.split('/').pop()!.split('?')[0];
  if (!db.endsWith('_test')) throw new Error(`Recusado: ${db} não é BD de teste`);
  const env = { ...process.env, DATABASE_URL: url, APP_ENV: 'test', NODE_ENV: 'test' };
  const cwd = path.resolve(__dirname, '../../packages/database');
  execSync('npx prisma migrate deploy', { cwd, env, stdio: 'pipe' });
  // Nota: o Playwright arranca os webServers ANTES deste setup — não limpar o Redis aqui (apagaria os agendamentos do worker).
  // Limpa dados (BD de teste) mantendo migrations; depois seed idempotente.
  execSync(
    `node -e "
    const { PrismaClient, assertTestDatabase } = require('./dist/index.js');
    (async () => {
      assertTestDatabase(process.env.DATABASE_URL);
      const p = new PrismaClient();
      await p.\\$transaction(async (tx) => {
        const t = await tx.\\$queryRawUnsafe('SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()');
        await tx.\\$executeRawUnsafe('SET FOREIGN_KEY_CHECKS=0');
        for (const r of t) if (r.t !== '_prisma_migrations') await tx.\\$executeRawUnsafe('TRUNCATE TABLE \\\`' + r.t + '\\\`');
        await tx.\\$executeRawUnsafe('SET FOREIGN_KEY_CHECKS=1');
      }, { timeout: 60000 });
      await p.\\$disconnect();
    })().catch((e) => { console.error(e); process.exit(1); });
  "`,
    { cwd, env, stdio: 'inherit' },
  );
  execSync('node dist/seed.js', { cwd, env, stdio: 'inherit' });
}
