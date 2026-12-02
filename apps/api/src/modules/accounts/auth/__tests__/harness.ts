import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { INestApplication, Type } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Queue } from 'bullmq';
import { LoggerModule } from 'nestjs-pino';
import { GenericContainer, Wait } from 'testcontainers';
import { AllExceptionsFilter } from '../../../../common/filters/all-exceptions.filter';
import { AccountsModule } from '../../accounts.module';
import { AccountsDatabase } from '../accounts.database';
import { AuthService } from '../auth.service';

export async function startHarness(controllers: Type[] = []) {
  const postgres = await new GenericContainer('postgres:17.4-alpine')
    .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
    .withExposedPorts(5432).withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2)).start();
  const redis = await new GenericContainer('redis:7-alpine').withExposedPorts(6379).start();
  const url = `postgresql://test:test@${postgres.getHost()}:${postgres.getMappedPort(5432)}/test`;
  execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  class TestModule {}
  Module({
    imports: [ConfigModule.forRoot({ isGlobal: true, load: [() => ({
      DATABASE_URL: url,
      REDIS_URL: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
      OTP_VERIFY_TTL_HOURS: 24,
      OTP_RESET_TTL_HOURS: 1,
      JWT_SECRET: 'test-secret-at-least-32-characters-long',
      JWT_ACCESS_TTL_SECONDS: 900,
      JWT_REFRESH_TTL_DAYS: 30,
      LOGIN_FAIL_WINDOW_SECONDS: 900,
      LOGIN_FAIL_MAX_ATTEMPTS: 6,
      LOGIN_FAIL_MAX: 6,
      GOOGLE_CLIENT_ID: 'test-google-client',
      GOOGLE_CLIENT_SECRET: 'test-google-secret',
      GOOGLE_CALLBACK_URL: 'http://127.0.0.1/auth/google/callback',
      FRONTEND_URL: 'http://127.0.0.1:3000',
      COOKIE_DOMAIN: '',
      CORS_ORIGINS: 'http://localhost:3000',
    })] }), LoggerModule.forRoot({ pinoHttp: { enabled: false } }),
      ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
      BullModule.forRoot({ connection: { host: redis.getHost(), port: redis.getMappedPort(6379) } }), AccountsModule],
    controllers,
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }, { provide: APP_GUARD, useClass: ThrottlerGuard }],
  })(TestModule);
  const app: INestApplication = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const db = app.get(AccountsDatabase);
  const queue = app.get<Queue>(getQueueToken('accounts'));
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-correlation-id': 'test', ...headers }, body: JSON.stringify(body) });
  const events = async () => (await queue.getJobs(['waiting', 'delayed'])).map((job) => job.data as { event: string; accountId: string; email?: string; token?: string; correlationId: string });
  const openapi = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('test').setVersion('1').build());
  return { db, queue, base, redisUrl: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`, auth: app.get(AuthService), post, events, openapi, close: async () => { await app.close(); await redis.stop(); await postgres.stop(); } };
}

export const validRegistration = (email: string) => ({ firstName: 'Ana', lastName: 'Paz', email, password: 'Nube!salta72-rio-azul', acceptTerms: true, newsletter: true });
