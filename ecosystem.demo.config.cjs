/**
 * PM2 — instância de HOMOLOGAÇÃO em demo.puro-marketing.com (utilizador Linux `pm20-demo`).
 * Totalmente separada da plataforma anterior: nomes de processo próprios, portas 3000/4000 em 127.0.0.1,
 * Redis dedicado (porta 6380, definido em REDIS_URL) e prefixo de filas `pm2:<APP_ENV>`.
 * As variáveis vêm de /home/pm20-demo/pm2.env (chmod 600, FORA do Git). Nenhum valor real neste ficheiro.
 *
 * Uso (como pm20-demo, em /home/pm20-demo/pm20):
 *   pm2 start ecosystem.demo.config.cjs && pm2 save
 */
const path = require('path');
const ENV_FILE = process.env.PM2_ENV_FILE || '/home/pm20-demo/pm2.env';
const nodeArgs = [`--env-file=${ENV_FILE}`];
const NEXT_BIN = require.resolve('next/dist/bin/next', { paths: [path.join(__dirname, 'apps/web')] });
const common = {
  exec_mode: 'fork',
  instances: 1,
  time: true,
  node_args: nodeArgs,
  env: { NODE_ENV: 'production' },
};

module.exports = {
  apps: [
    {
      ...common,
      name: 'pm20-demo-api',
      cwd: path.join(__dirname, 'apps/api'),
      script: 'dist/main.js',
      max_memory_restart: '600M',
      kill_timeout: 10000,
    },
    {
      ...common,
      name: 'pm20-demo-worker',
      cwd: path.join(__dirname, 'apps/worker'),
      script: 'dist/main.js',
      max_memory_restart: '500M',
      kill_timeout: 30000, // nunca mais de 1 instância (concorrência de publicação/liquidação)
    },
    {
      ...common,
      name: 'pm20-demo-web',
      cwd: path.join(__dirname, 'apps/web'),
      script: NEXT_BIN,
      args: 'start -H 127.0.0.1 -p 3000',
      max_memory_restart: '700M',
    },
  ],
};
