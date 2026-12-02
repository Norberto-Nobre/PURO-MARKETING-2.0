process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'mysql://pm2:pm2_local_dev@127.0.0.1:3306/pm2_test';
process.env.APP_ENV = 'test';
process.env.NODE_ENV = 'test';
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/15';
process.env.AUTH_SECRET = process.env.AUTH_SECRET ?? 'test-secret-'.padEnd(48, 'x');
process.env.TOKEN_ENCRYPTION_KEY =
  process.env.TEST_TOKEN_ENCRYPTION_KEY ?? Buffer.alloc(32, 7).toString('base64');
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_PATH =
  process.env.TEST_STORAGE_PATH ?? require('path').resolve(__dirname, '../../.test-storage');
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.APP_URL = 'http://localhost:3000';
