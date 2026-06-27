import 'reflect-metadata';
import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { RedisIoAdapter } from './realtime/redis-io.adapter';
import type { Env } from './config/env.validation';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  // Use pino for all framework logs.
  app.useLogger(app.get(Logger));

  const config = app.get(ConfigService<Env, true>);

  // Security headers (DESIGN.md §9.2).
  app.use(helmet());
  app.use(cookieParser());

  // Strict CORS allow-list; credentials enabled for httpOnly cookie auth.
  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: true,
  });

  // All routes live under /api/v1.
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  // Input validation is handled per-route via ZodValidationPipe (DESIGN.md §9.4).

  // Socket.IO over Redis pub/sub so realtime scales across API nodes.
  const wsAdapter = new RedisIoAdapter(
    app,
    config.get('REDIS_URL', { infer: true }),
    config.get('CORS_ORIGINS', { infer: true }),
  );
  await wsAdapter.connectToRedis();
  app.useWebSocketAdapter(wsAdapter);

  app.enableShutdownHooks();

  const port = config.get('PORT', { infer: true });
  await app.listen(port);
  app.get(Logger).log(`🚀 DevMatch API listening on http://localhost:${port}/api/v1`);
}

void bootstrap();
