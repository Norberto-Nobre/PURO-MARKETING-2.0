import { defineConfig, devices } from '@playwright/test';

/**
 * E2E contra a stack real: API NestJS + worker BullMQ + Next.js (build de produção) + MySQL + Redis.
 * BD dedicada pm2_e2e_test (protegida), pagamentos FAKE e adapter Meta MOCK — nenhum gasto/cobrança real.
 */
const E2E_DB = process.env.E2E_DATABASE_URL ?? 'mysql://pm2:pm2_local_dev@127.0.0.1:3306/pm2_e2e_test';
const env = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  DATABASE_URL: E2E_DB,
  REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://127.0.0.1:6379/14',
  AUTH_SECRET: 'e2e-only-secret-'.padEnd(48, 'x'),
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'),
  STORAGE_DRIVER: 'local',
  STORAGE_LOCAL_PATH: `${process.cwd()}/.e2e-storage`,
  FRONTEND_URL: 'http://localhost:3000',
  APP_URL: 'http://localhost:3000',
  THROTTLE_DISABLED: 'true',
  WORKER_CONCURRENCY: '2',
};

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  globalSetup: './tests/e2e/global-setup.ts',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'off',
    screenshot: 'only-on-failure',
    // Permite usar um Chromium já instalado (ex.: CI/contentor) em vez de descarregar browsers.
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: [
    {
      command: 'node apps/api/dist/main.js',
      url: 'http://127.0.0.1:4000/api/health',
      env,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    { command: 'node apps/worker/dist/main.js', env, reuseExistingServer: false, timeout: 10_000 },
    {
      command: 'npm run start -w apps/web',
      url: 'http://localhost:3000',
      env: { ...env, NODE_ENV: 'production' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
