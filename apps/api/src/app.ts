import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule, type AppOverrides } from './app.module.js';
import { auditContextMiddleware } from './audit/context.js';
import type { AppConfig } from './config/config.js';
import { corsOriginMatchers } from './config/cors.js';
import { API_VERSION } from './version.js';

/** Tài liệu OpenAPI của API: dùng cho /docs và cho Console sinh client (UI-01, orval). */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const doc = new DocumentBuilder()
    .setTitle('Agentic PM Studio · Orchestrator API')
    .setDescription(
      'API của Orchestrator (design mục 13). Client cho Console sinh bằng orval từ openapi.json.',
    )
    .setVersion(API_VERSION)
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, doc);
}

/** Dựng app đầy đủ (dùng chung cho main.ts và test e2e). */
export async function createApp(
  config: AppConfig,
  overrides: AppOverrides = {},
): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot(config, overrides),
    {
      bufferLogs: true,
    },
  );
  app.useLogger(app.get(Logger));
  app.disable('x-powered-by');
  // Sau Traefik (mạng Docker nội bộ): tin X-Forwarded-For từ dải mạng riêng.
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  // API-07: mọi dòng audit trong request tự mang IP client + requestId.
  app.use(auditContextMiddleware);
  app.use(cookieParser());
  app.use(helmet());
  app.enableCors({
    origin: corsOriginMatchers(config.corsOrigins),
    credentials: true,
    exposedHeaders: ['x-request-id'],
  });
  app.enableShutdownHooks();

  if (config.docsEnabled) {
    SwaggerModule.setup('docs', app, buildOpenApiDocument(app), {
      jsonDocumentUrl: 'docs-json',
    });
  }
  return app;
}
