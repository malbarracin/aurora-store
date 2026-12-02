import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { PinoLogger } from 'nestjs-pino';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { AccountsDatabase, AccountsService } from './accounts.service';
import { AuthController } from './auth.controller';

const events: Array<{ name: string; data: { token?: string; accountId: string } }> = [];
const errors: unknown[][] = [];
let failingEvent: string | undefined;
let databaseUrl: string;
class TestModule {}
Module({ controllers: [AuthController], providers: [AccountsDatabase, AccountsService, { provide: ConfigService, useValue: { get: (key: string) => key === 'DATABASE_URL' ? databaseUrl : 24 } }, { provide: getQueueToken('accounts'), useValue: { add: async (name: string, data: { token?: string; accountId: string }) => { if (name === failingEvent) throw new Error('queue unavailable'); events.push({ name, data }); } } }, { provide: PinoLogger, useValue: { info: () => undefined, error: (...args: unknown[]) => errors.push(args) } }] })(TestModule);

describe('Registro y verificación con PostgreSQL', () => {
  let container: StartedTestContainer;
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let db: AccountsDatabase;
  let base: string;
  const payload = { firstName: 'Ana', lastName: 'López', email: 'ANA@example.com', password: 'Unusual-planet-4897!', acceptTerms: true };
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-correlation-id': 'test-correlation' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as { code?: string; details?: Array<{ field: string }> } };
  };

  beforeAll(async () => {
    container = await new GenericContainer('postgres:17.4-alpine').withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' }).withExposedPorts(5432).withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2)).start();
    const url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
    databaseUrl = url;
    app = await NestFactory.create(TestModule, { logger: false });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    db = app.get(AccountsDatabase);
  }, 120000);
  afterAll(async () => { await app?.close(); await container?.stop(); });

  it.each(['account.registered', 'account.email_verification_requested'])('registra el fallo de %s y devuelve 500 estándar', async (event) => {
    const email = `${event}@example.com`;
    failingEvent = event;
    try {
      const response = await post('/auth/register', { ...payload, email });
      const account = await db.account.findUniqueOrThrow({ where: { email } });
      expect(response).toMatchObject({ status: 500, body: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error', correlationId: 'test-correlation' } });
      expect(errors.at(-1)?.[0]).toEqual({ accountId: account.id, correlationId: 'test-correlation', event });
      expect(JSON.stringify(errors.at(-1))).not.toContain(email);
      const stored = await db.oneTimeToken.findFirstOrThrow({ where: { accountId: account.id } });
      expect(JSON.stringify(errors.at(-1))).not.toContain(stored.tokenHash);
    } finally { failingEvent = undefined; }
  });

  it('registra el fallo de publicación del reenvío y devuelve 500 estándar', async () => {
    const email = 'resend-failure@example.com';
    expect((await post('/auth/register', { ...payload, email })).status).toBe(201);
    const account = await db.account.findUniqueOrThrow({ where: { email } });
    failingEvent = 'account.email_verification_requested';
    try {
      const response = await post('/auth/verify-email/resend', { email });
      expect(response).toMatchObject({ status: 500, body: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error', correlationId: 'test-correlation' } });
      expect(errors.at(-1)?.[0]).toEqual({ accountId: account.id, correlationId: 'test-correlation', event: failingEvent });
      expect(JSON.stringify(errors.at(-1))).not.toContain(email);
    } finally { failingEvent = undefined; }
  });

  it('CA-1.1 a CA-2.5 registra, valida y consume una sola vez aun concurrentemente', async () => {
    events.length = 0;
    expect((await post('/auth/register', payload)).status).toBe(201);
    const account = await db.account.findUniqueOrThrow({ where: { email: 'ana@example.com' } });
    expect(account.passwordHash).toMatch(/^\$argon2id\$/);
    expect(events.map((event) => event.name)).toEqual(['account.registered', 'account.email_verification_requested']);
    const token = events[1]!.data.token!;
    const stored = await db.oneTimeToken.findFirstOrThrow({ where: { accountId: account.id } });
    expect(stored.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect((await post('/auth/register', payload)).body.code).toBe('EMAIL_TAKEN');
    expect((await post('/auth/register', { ...payload, email: 'new@example.com', password: 'password' })).body.code).toBe('WEAK_PASSWORD');
    expect((await post('/auth/register', { ...payload, email: 'new@example.com', password: '1234567' })).body.code).toBe('WEAK_PASSWORD');
    expect((await post('/auth/register', { ...payload, acceptTerms: false })).body.code).toBe('TERMS_REQUIRED');
    expect((await post('/auth/register', { ...payload, email: 'invalid' })).body.details).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'email' })]));
    expect((await post('/auth/verify-email', { token: 'unknown' })).body.code).toBe('TOKEN_INVALID');
    expect((await post('/auth/verify-email/resend', { email: payload.email })).status).toBe(200);
    expect(events).toHaveLength(3);
    const resentToken = events[2]!.data.token!;
    await db.oneTimeToken.update({ where: { tokenHash: createHash('sha256').update(resentToken).digest('hex') }, data: { expiresAt: new Date(0) } });
    expect((await post('/auth/verify-email', { token: resentToken })).body.code).toBe('TOKEN_EXPIRED');
    const results = await Promise.all([post('/auth/verify-email', { token }), post('/auth/verify-email', { token })]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 400]);
    expect(results.find((result) => result.status === 400)?.body.code).toBe('TOKEN_EXPIRED');
    expect((await db.account.findUniqueOrThrow({ where: { id: account.id } })).isEmailVerified).toBe(true);
    expect((await post('/auth/verify-email/resend', { email: payload.email })).body.code).toBe('EMAIL_ALREADY_VERIFIED');
  });
});
