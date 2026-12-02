import { createApp } from './bootstrap';
import { loadConfig } from '@pm2/config';

async function main() {
  const cfg = loadConfig(process.env);
  const app = await createApp();
  await app.listen(cfg.API_PORT, cfg.API_BIND_HOST); // 127.0.0.1 por defeito — nunca exposto directamente
  console.log(
    `PM2.0 API em http://${cfg.API_BIND_HOST}:${cfg.API_PORT}/api (APP_ENV=${cfg.APP_ENV}, pagamentos=${cfg.paymentProvider}, meta=${cfg.metaProvider})`,
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
