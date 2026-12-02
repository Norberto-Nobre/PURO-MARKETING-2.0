// Valida .env.example: contém todas as variáveis obrigatórias pelo prompt e nenhum valor secreto.
import { readFileSync } from 'fs';
const txt = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const vars = Object.fromEntries(
  txt
    .split('\n')
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.split('=')[0], l.slice(l.indexOf('=') + 1)]),
);
const required = [
  'NODE_ENV',
  'APP_ENV',
  'APP_URL',
  'FRONTEND_URL',
  'DATABASE_URL',
  'REDIS_URL',
  'AUTH_SECRET',
  'TOKEN_ENCRYPTION_KEY',
  'APP_TIMEZONE',
  'APP_CURRENCY',
  'API_PORT',
  'WEB_PORT',
  'META_GRAPH_API_VERSION',
  'META_PUBLICATION_ENABLED',
  'AD_PUBLICATION_ENABLED',
  'REAL_PAYMENTS_ENABLED',
  'APPYPAY_ENV',
  'STORAGE_DRIVER',
  'STORAGE_LOCAL_PATH',
  'S3_ENDPOINT',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'SMTP_FROM',
  'APPYPAY_CLIENT_ID',
  'APPYPAY_CLIENT_SECRET',
  'APPYPAY_RESOURCE_PRODUCTION',
  'APPYPAY_RESOURCE_SANDBOX',
  'APPYPAY_BASE_URL',
  'APPYPAY_SANDBOX_BASE_URL',
  'APPYPAY_TOKEN_URL',
  'APPYPAY_GPO_KEY',
  'APPYPAY_REF_KEY',
  'APPYPAY_UMM_KEY',
  'APPYPAY_WEBHOOK_SECRET',
  'META_SYSTEM_USER_TOKEN',
  'FB_APP_ID',
  'FB_APP_SECRET',
  'FB_REDIRECT_URI',
  'FB_CONFIG_ID',
];
const missing = required.filter((k) => !(k in vars));
const secretLike = /(SECRET|TOKEN|PASSWORD|KEY|CLIENT_ID|DATABASE_URL|REDIS_URL)/;
const leaked = Object.entries(vars).filter(
  ([k, v]) => secretLike.test(k) && v.trim() !== '' && !/^(sandbox)$/.test(v),
);
const dupes = txt
  .split('\n')
  .filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => l.split('=')[0])
  .filter((k, i, a) => a.indexOf(k) !== i);
if (missing.length || leaked.length || dupes.length) {
  console.error({ missing, leaked: leaked.map(([k]) => k), dupes });
  process.exit(1);
}
console.log(`.env.example válido (${Object.keys(vars).length} variáveis, sem valores secretos).`);
