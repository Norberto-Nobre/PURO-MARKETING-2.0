import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { loadConfig } from '@pm2/config';
import { AppModule } from './app.module';
import { ErrorsFilter } from './common/errors.filter';

// Montantes BIGINT em cêntimos (seguros até 9e15) serializados como número.
(BigInt.prototype as any).toJSON = function () {
  return Number(this);
};

export async function createApp(): Promise<INestApplication> {
  const cfg = loadConfig(process.env); // falha no arranque se a configuração for insegura
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger: cfg.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'],
  });
  if (cfg.TRUST_PROXY) app.set('trust proxy', 1); // NGINX do CloudPanel à frente
  app.disable('x-powered-by');
  app.setGlobalPrefix('api');
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '256kb' });
  // Mesmo domínio por defeito: CORS só para FRONTEND_URL explícito.
  if (cfg.FRONTEND_URL)
    app.enableCors({
      origin: [cfg.FRONTEND_URL],
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    });
  app.useGlobalFilters(new ErrorsFilter());
  if (!cfg.isProduction) {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('PM2.0 API')
        .setDescription('Puro Marketing 2.0 — API REST')
        .setVersion('0.1.0')
        .addCookieAuth('pm2_session')
        .build(),
    );
    SwaggerModule.setup('api/docs', app, doc);
  }
  app.enableShutdownHooks();
  return app;
}
