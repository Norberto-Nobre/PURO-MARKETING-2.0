/**
 * PM2 — 3 processos independentes (web, api, worker), como utilizador do site no CloudPanel.
 * As variáveis vêm de um ficheiro protegido FORA do Git: PM2_ENV_FILE (por defeito ~/pm2.env, chmod 600).
 * Limites dimensionados para um VPS KVM 2 (2 vCPU / 8 GB): ajustar após medir.
 */
const path = require('path');
const os = require('os');
const ENV_FILE = process.env.PM2_ENV_FILE || path.join(os.homedir(), 'pm2.env');
const nodeArgs = [`--env-file=${ENV_FILE}`];

module.exports = {
  apps: [
    {
      name: 'pm2-api',
      cwd: path.join(__dirname, 'apps/api'),
      script: 'dist/main.js',
      node_args: nodeArgs,
      instances: 1,
      max_memory_restart: '600M',
      kill_timeout: 10000,
      time: true,
      env: { NODE_ENV: 'production' },
    },
    {
      name: 'pm2-worker',
      cwd: path.join(__dirname, 'apps/worker'),
      script: 'dist/main.js',
      node_args: nodeArgs,
      instances: 1, // nunca mais de 1 sem rever concorrência de publicação
      max_memory_restart: '500M',
      kill_timeout: 30000,
      time: true,
      env: { NODE_ENV: 'production' },
    },
    {
      name: 'pm2-web',
      cwd: path.join(__dirname, 'apps/web'),
      script: 'node_modules/next/dist/bin/next',
      args: 'start -H 127.0.0.1 -p 3000',
      node_args: nodeArgs,
      instances: 1,
      max_memory_restart: '700M',
      time: true,
      env: { NODE_ENV: 'production' },
    },
  ],
};
