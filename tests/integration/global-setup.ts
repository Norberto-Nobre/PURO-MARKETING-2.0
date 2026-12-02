import { execSync } from 'child_process';
import path from 'path';

export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'mysql://pm2:pm2_local_dev@127.0.0.1:3306/pm2_test';
  const db = url.split('/').pop()!.split('?')[0];
  if (!db.endsWith('_test')) throw new Error(`Recusado: ${db} não é uma BD de teste`);
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '../../packages/database'),
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
  });
}
