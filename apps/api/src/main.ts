import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import type { Environment } from './config/env';
import { validationExceptionFactory } from './common/validation-exception.factory';
import { SearchController } from './modules/catalog/controllers/search.controller';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, bodyParser: false });
  app.useLogger(app.get(Logger));
  app.use(helmet());
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: validationExceptionFactory,
    }),
  );
  const config = app.get(ConfigService<Environment, true>);
  app.enableCors({ origin: config.get('CORS_ORIGINS', { infer: true }).split(',').map((origin) => origin.trim()) });
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Aurora Store API')
      .setVersion('1.0')
      .addCookieAuth('access_token', { type: 'apiKey' }, 'access_token')
      .build(),
  );
  SwaggerModule.setup('docs', app, document);
  // tsx does not emit decorator metadata; its document must not overwrite the compiled API contract.
  if (Reflect.getMetadata('design:paramtypes', SearchController.prototype, 'search')) {
    await writeFile(resolve(__dirname, '../openapi.json'), `${JSON.stringify(document, null, 2)}\n`);
  }
  app.enableShutdownHooks();
  await app.listen(config.get('API_PORT', { infer: true }));
}

void bootstrap();
