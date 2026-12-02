import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getQueueToken } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PinoLogger } from 'nestjs-pino';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AllExceptionsFilter } from '../../common/filters/all-exceptions.filter';
import { AccountsDatabase, AccountsService } from './accounts.service';
import { AuthController } from './auth.controller';

type QueueEvent = { name: string; data: Record<string, unknown> };
type ErrorBody = { code?: string; message?: string; correlationId?: string; details?: Array<{ field: string; message: string }> };

const events: QueueEvent[] = [];
const logs: unknown[][] = [];
let databaseUrl: string;
let failingEvent: string | undefined;

const record = (...args: unknown[]) => { logs.push(args); };
const providers = [
  AccountsDatabase,
  AccountsService,
  { provide: ConfigService, useValue: { get: (key: string) => (key === 'DATABASE_URL' ? databaseUrl : 24) } },
  { provide: getQueueToken('accounts'), useValue: { add: async (name: string, data: Record<string, unknown>) => { if (name === failingEvent) throw new Error('queue unavailable'); events.push({ name, data }); } } },
  { provide: PinoLogger, useValue: { info: record, warn: record, error: record, debug: record, trace: record, fatal: record } },
];

// Same controller and service as the real module, with the queue and the logger observed by the test.
class PlainModule {}
Module({ controllers: [AuthController], providers: [...providers, { provide: APP_FILTER, useClass: AllExceptionsFilter }] })(PlainModule);

// Adds the global rate limit guard exactly as AppModule wires it.
class ThrottledModule {}
Module({
  imports: [ThrottlerModule.forRoot({ errorMessage: 'Too Many Requests', throttlers: [{ ttl: 60_000, limit: 100 }] })],
  controllers: [AuthController],
  providers: [...providers, { provide: APP_FILTER, useClass: AllExceptionsFilter }, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})(ThrottledModule);

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const STRONG = 'Unusual-planet-4897!';
let sequence = 0;
const fresh = (overrides: Record<string, unknown> = {}) => {
  sequence += 1;
  return { firstName: 'Ana', lastName: 'López', email: `cliente${sequence}@example.com`, password: STRONG, acceptTerms: true, ...overrides };
};

describe('Registro y verificación de email: casos felices, bordes y errores', () => {
  let container: StartedTestContainer;
  let app: INestApplication;
  let throttled: INestApplication;
  let db: AccountsDatabase;
  let base: string;
  let throttledBase: string;

  const send = async (root: string, path: string, body: unknown, raw = false) => {
    const response = await fetch(`${root}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-correlation-id': 'casos-cuentas' }, body: raw ? (body as string) : JSON.stringify(body) });
    return { status: response.status, headers: response.headers, body: (await response.json()) as ErrorBody };
  };
  const post = (path: string, body: unknown) => send(base, path, body);
  const lastToken = (accountId: string) => {
    const event = [...events].reverse().find((item) => item.name === 'account.email_verification_requested' && item.data.accountId === accountId);
    return event!.data.token as string;
  };
  const registered = async (overrides: Record<string, unknown> = {}) => {
    const payload = fresh(overrides);
    const response = await post('/auth/register', payload);
    expect(response.status).toBe(201);
    const account = await db.account.findUniqueOrThrow({ where: { email: String(payload.email).trim().toLowerCase() } });
    return { payload, response, account, token: lastToken(account.id) };
  };

  beforeAll(async () => {
    container = await new GenericContainer('postgres:17.4-alpine').withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' }).withExposedPorts(5432).withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2)).start();
    const url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
    databaseUrl = url;
    app = await NestFactory.create(PlainModule, { logger: false });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
    db = app.get(AccountsDatabase);
    throttled = await NestFactory.create(ThrottledModule, { logger: false });
    await throttled.listen(0, '127.0.0.1');
    throttledBase = await throttled.getUrl();
  }, 180_000);

  afterAll(async () => {
    await throttled?.close();
    await app?.close();
    await container?.stop();
  });

  describe('POST /auth/register', () => {
    it('CA-1.1 crea la cuenta sin verificar, con preferencia y términos, y responde 201 con el mensaje acordado', async () => {
      const before = events.length;
      const { response, account, payload } = await registered({ newsletter: true });

      expect(response.body).toEqual({ message: 'Verificá tu email para activar la cuenta' });
      expect(account.isEmailVerified).toBe(false);
      expect(account.acceptedTermsAt).toBeInstanceOf(Date);
      expect(account.passwordHash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$/);
      expect(account.passwordHash).not.toContain(payload.password);
      expect((await db.preference.findUniqueOrThrow({ where: { accountId: account.id } })).newsletter).toBe(true);
      expect(events.slice(before).map((event) => event.name)).toEqual(['account.registered', 'account.email_verification_requested']);
    });

    it('CA-1.1 los eventos llevan cuenta y correlación; solo el de verificación lleva el token', async () => {
      const before = events.length;
      const { account } = await registered();
      const [created, verification] = events.slice(before);

      expect(created!.data).toEqual({ event: 'account.registered', accountId: account.id, correlationId: 'casos-cuentas' });
      expect(verification!.data).toMatchObject({ event: 'account.email_verification_requested', accountId: account.id, email: account.email, correlationId: 'casos-cuentas' });
      expect(verification!.data.token).toMatch(/^[0-9a-f]{64}$/);
    });

    it('CA-1.1 newsletter es opcional y queda en falso', async () => {
      const { account } = await registered();
      expect((await db.preference.findUniqueOrThrow({ where: { accountId: account.id } })).newsletter).toBe(false);
    });

    it('CA-1.1 acepta una contraseña de exactamente 8 caracteres que no está filtrada', async () => {
      expect((await post('/auth/register', fresh({ password: 'xk3n9pqz' }))).status).toBe(201);
    });

    it('RN-1 guarda el email en minúsculas y sin espacios alrededor', async () => {
      const { account } = await registered({ email: '  Mayus.Cula@Example.COM ' });
      expect(account.email).toBe('mayus.cula@example.com');
    });

    it('CA-1.2 devuelve 409 EMAIL_TAKEN aunque cambien mayúsculas o espacios, sin crear otra cuenta ni emitir eventos', async () => {
      const { payload } = await registered();
      const before = events.length;
      const response = await post('/auth/register', { ...payload, email: ` ${String(payload.email).toUpperCase()} ` });

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({ code: 'EMAIL_TAKEN', correlationId: 'casos-cuentas' });
      expect(await db.account.count({ where: { email: String(payload.email) } })).toBe(1);
      expect(events).toHaveLength(before);
    });

    it('CA-1.2 dos registros simultáneos del mismo email dejan una sola cuenta', async () => {
      const payload = fresh();
      const results = await Promise.all([post('/auth/register', payload), post('/auth/register', payload)]);

      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      expect(await db.account.count({ where: { email: String(payload.email) } })).toBe(1);
    });

    it.each(['1234567', 'Ab1!xyz', ''])('CA-1.3 contraseña corta %j → 422 WEAK_PASSWORD', async (password) => {
      const payload = fresh({ password });
      const response = await post('/auth/register', payload);

      expect(response.status).toBe(422);
      expect(response.body.code).toBe('WEAK_PASSWORD');
      expect(await db.account.count({ where: { email: String(payload.email) } })).toBe(0);
    });

    it.each(['password', 'PASSWORD', 'Password1', '12345678', 'qwerty123', 'iloveyou'])('CA-1.3 contraseña filtrada %j → 422 WEAK_PASSWORD', async (password) => {
      const response = await post('/auth/register', fresh({ password }));
      expect(response.status).toBe(422);
      expect(response.body.code).toBe('WEAK_PASSWORD');
    });

    it.each([[false], [undefined], ['true'], [1], [null]])('CA-1.4 acceptTerms %j → 422 TERMS_REQUIRED', async (acceptTerms) => {
      const payload = fresh({ acceptTerms });
      const response = await post('/auth/register', payload);

      expect(response.status).toBe(422);
      expect(response.body.code).toBe('TERMS_REQUIRED');
      expect(await db.account.count({ where: { email: String(payload.email) } })).toBe(0);
    });

    it.each([
      ['firstName', ''], ['firstName', '   '], ['firstName', undefined], ['firstName', 123], ['firstName', 'a'.repeat(61)],
      ['lastName', ''], ['lastName', undefined], ['lastName', null],
      ['email', ''], ['email', undefined], ['email', 'sin-arroba'], ['email', 42],
      ['newsletter', 'si'],
    ])('CA-1.5 %s = %j → 422 VALIDATION_ERROR con el campo en details', async (field, value) => {
      const response = await post('/auth/register', fresh({ [field]: value }));

      expect(response.status).toBe(422);
      expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR', correlationId: 'casos-cuentas' });
      expect(response.body.details).toEqual(expect.arrayContaining([expect.objectContaining({ field, message: expect.any(String) })]));
    });

    it.each([[undefined], [12345678], [null], [['Unusual-planet-4897!']]])('CA-1.5 password obligatorio ausente o de tipo incorrecto (%j) → 422 VALIDATION_ERROR con el campo en details', async (password) => {
      const response = await post('/auth/register', fresh({ password }));

      expect(response.status).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.details).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'password' })]));
    });

    it('CA-1.5 con varios campos inválidos a la vez lista todos en details', async () => {
      const response = await post('/auth/register', { firstName: '', lastName: '', email: 'x', password: 'corta', acceptTerms: false });

      expect(response.status).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.details!.map((detail) => detail.field).sort()).toEqual(['acceptTerms', 'email', 'firstName', 'lastName', 'password']);
    });

    it.each([[{}], [[]]])('CA-1.5 cuerpo %j → 422 VALIDATION_ERROR', async (body) => {
      const response = await post('/auth/register', body);
      expect(response.status).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
    });

    it('un JSON mal formado responde 400 con el formato de error estándar, no 500', async () => {
      const response = await send(base, '/auth/register', '{"firstName":', true);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: expect.any(String), message: expect.any(String), correlationId: 'casos-cuentas' });
    });

    it('RN-2 ninguna respuesta devuelve el hash, el token ni la contraseña', async () => {
      const { response, account, token, payload } = await registered();
      const duplicate = await post('/auth/register', payload);
      const text = JSON.stringify([response.body, duplicate.body]);

      for (const secret of [account.passwordHash, token, sha256(token), payload.password]) expect(text).not.toContain(secret);
    });

    it('RN-12 los errores devuelven code, message y correlationId, y el encabezado x-correlation-id', async () => {
      const response = await post('/auth/register', fresh({ email: 'invalido' }));

      expect(Object.keys(response.body).sort()).toEqual(['code', 'correlationId', 'details', 'message']);
      expect(response.headers.get('x-correlation-id')).toBe('casos-cuentas');
    });
  });

  describe('POST /auth/verify-email', () => {
    it('CA-2.1 un token válido verifica el email, marca el uso y responde 200', async () => {
      const { account, token } = await registered();
      const response = await post('/auth/verify-email', { token });

      expect(response.status).toBe(200);
      expect(response.body.message).toEqual(expect.any(String));
      expect((await db.account.findUniqueOrThrow({ where: { id: account.id } })).isEmailVerified).toBe(true);
      expect((await db.oneTimeToken.findUniqueOrThrow({ where: { tokenHash: sha256(token) } })).usedAt).toBeInstanceOf(Date);
    });

    it('RN-6 el token vence a las 24 horas de emitido', async () => {
      const { token } = await registered();
      const stored = await db.oneTimeToken.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      const hours = (stored.expiresAt.getTime() - stored.createdAt.getTime()) / 3_600_000;

      expect(hours).toBeGreaterThan(23.99);
      expect(hours).toBeLessThan(24.01);
    });

    it('decisión del equipo: el token solo se guarda como SHA-256, nunca en claro', async () => {
      const { account, token } = await registered();
      const rows = await db.oneTimeToken.findMany({ where: { accountId: account.id } });

      expect(rows).toHaveLength(1);
      expect(rows[0]!.tokenHash).toBe(sha256(token));
      expect(JSON.stringify(rows)).not.toContain(token);
    });

    it('CA-2.2 un token ya usado devuelve 400 TOKEN_EXPIRED en cada reintento', async () => {
      const { token } = await registered();
      expect((await post('/auth/verify-email', { token })).status).toBe(200);

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const again = await post('/auth/verify-email', { token });
        expect(again.status).toBe(400);
        expect(again.body).toMatchObject({ code: 'TOKEN_EXPIRED', correlationId: 'casos-cuentas' });
      }
    });

    it('CA-2.2 un token vencido devuelve 400 TOKEN_EXPIRED y no verifica la cuenta', async () => {
      const { account, token } = await registered();
      await db.oneTimeToken.update({ where: { tokenHash: sha256(token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const response = await post('/auth/verify-email', { token });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('TOKEN_EXPIRED');
      expect((await db.account.findUniqueOrThrow({ where: { id: account.id } })).isEmailVerified).toBe(false);
      expect((await db.oneTimeToken.findUniqueOrThrow({ where: { tokenHash: sha256(token) } })).usedAt).toBeNull();
    });

    it('CA-2.2 cinco usos simultáneos del mismo token: uno solo gana', async () => {
      const { token } = await registered();
      const results = await Promise.all(Array.from({ length: 5 }, () => post('/auth/verify-email', { token })));

      expect(results.filter((result) => result.status === 200)).toHaveLength(1);
      expect(results.filter((result) => result.status === 400 && result.body.code === 'TOKEN_EXPIRED')).toHaveLength(4);
    });

    it.each(['no-existe', 'a'.repeat(64), "' OR 1=1 --"])('CA-2.3 token inexistente %j → 400 TOKEN_INVALID', async (token) => {
      const response = await post('/auth/verify-email', { token });
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'TOKEN_INVALID', correlationId: 'casos-cuentas' });
    });

    it('CA-2.3 el hash guardado no sirve como token', async () => {
      const { token } = await registered();
      expect((await post('/auth/verify-email', { token: sha256(token) })).body.code).toBe('TOKEN_INVALID');
    });

    it('CA-2.3 un token de otro tipo no verifica el email', async () => {
      const { account } = await registered();
      await db.oneTimeToken.create({ data: { accountId: account.id, tokenHash: sha256('token-de-recuperacion'), expiresAt: new Date(Date.now() + 3_600_000), type: 'PASSWORD_RESET' } });
      const response = await post('/auth/verify-email', { token: 'token-de-recuperacion' });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe('TOKEN_INVALID');
      expect((await db.account.findUniqueOrThrow({ where: { id: account.id } })).isEmailVerified).toBe(false);
    });

    it.each([[{}], [{ token: '' }], [{ token: 123 }], [{ token: null }]])('cuerpo inválido %j → 422 VALIDATION_ERROR con details', async (body) => {
      const response = await post('/auth/verify-email', body);
      expect(response.status).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.details).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'token' })]));
    });
  });

  describe('POST /auth/verify-email/resend', () => {
    it('CA-2.5 cuenta sin verificar: emite el evento con un token nuevo y responde 200 con el mensaje acordado', async () => {
      const { account, token, payload } = await registered();
      const before = events.length;
      const response = await post('/auth/verify-email/resend', { email: String(payload.email).toUpperCase() });
      const emitted = events.slice(before);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ message: 'Si la dirección es válida, recibirás un nuevo email' });
      expect(emitted.map((event) => event.name)).toEqual(['account.email_verification_requested']);
      expect(emitted[0]!.data).toMatchObject({ accountId: account.id, email: account.email, correlationId: 'casos-cuentas' });
      expect(emitted[0]!.data.token).not.toBe(token);
      expect((await db.oneTimeToken.findUniqueOrThrow({ where: { tokenHash: sha256(String(emitted[0]!.data.token)) } })).expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('CA-2.5 el token reenviado verifica la cuenta', async () => {
      const { account, payload } = await registered();
      await post('/auth/verify-email/resend', { email: payload.email });

      expect((await post('/auth/verify-email', { token: lastToken(account.id) })).status).toBe(200);
      expect((await db.account.findUniqueOrThrow({ where: { id: account.id } })).isEmailVerified).toBe(true);
    });

    it('CA-2.5 un email que no existe recibe la misma respuesta y no emite nada', async () => {
      const { payload } = await registered();
      const known = await post('/auth/verify-email/resend', { email: payload.email });
      const before = events.length;
      const unknown = await post('/auth/verify-email/resend', { email: 'nadie@example.com' });

      expect(unknown.status).toBe(200);
      expect(unknown.body).toEqual(known.body);
      expect(events).toHaveLength(before);
    });

    it('CA-2.4 cuenta ya verificada → 400 EMAIL_ALREADY_VERIFIED y no emite nada', async () => {
      const { payload, token } = await registered();
      await post('/auth/verify-email', { token });
      const before = events.length;
      const response = await post('/auth/verify-email/resend', { email: payload.email });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ code: 'EMAIL_ALREADY_VERIFIED', correlationId: 'casos-cuentas' });
      expect(events).toHaveLength(before);
    });

    it.each([[{}], [{ email: '' }], [{ email: 'sin-arroba' }], [{ email: 7 }]])('cuerpo inválido %j → 422 VALIDATION_ERROR con details', async (body) => {
      const response = await post('/auth/verify-email/resend', body);
      expect(response.status).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.details).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'email' })]));
    });
  });

  describe('Logs', () => {
    it('cada operación deja un log con correlationId y sin token, hash, contraseña ni email en claro', async () => {
      const start = logs.length;
      const { account, token, payload } = await registered();
      await post('/auth/verify-email/resend', { email: payload.email });
      const resent = lastToken(account.id);
      await post('/auth/verify-email', { token });
      const written = logs.slice(start);
      const text = JSON.stringify(written);

      expect(written.length).toBeGreaterThanOrEqual(2);
      for (const entry of written) expect(entry[0]).toMatchObject({ correlationId: 'casos-cuentas' });
      for (const secret of [token, resent, sha256(token), sha256(resent), account.passwordHash, payload.password, String(payload.email)]) expect(text).not.toContain(secret);
    });
  });

  describe('Límite de solicitudes', () => {
    it('RN-14 el registro número 11 de la misma IP en la ventana responde 429 con el error estándar', async () => {
      const statuses: number[] = [];
      let last: Awaited<ReturnType<typeof send>> | undefined;
      for (let index = 0; index < 11; index += 1) {
        last = await send(throttledBase, '/auth/register', { email: 'invalido' });
        statuses.push(last.status);
      }

      expect(statuses).toEqual([...Array(10).fill(422), 429]);
      expect(last!.body).toEqual({ code: 'TOO_MANY_REQUESTS', message: 'Too Many Requests', correlationId: 'casos-cuentas' });
    });

    it('el reenvío número 6 de la misma IP en un minuto responde 429', async () => {
      const statuses: number[] = [];
      for (let index = 0; index < 6; index += 1) statuses.push((await send(throttledBase, '/auth/verify-email/resend', { email: 'nadie@example.com' })).status);

      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    });
  });

  describe('OpenAPI', () => {
    const routes = [
      { path: '/auth/register', success: '201', errors: ['409', '422', '429'], required: ['firstName', 'lastName', 'email', 'password', 'acceptTerms'] },
      { path: '/auth/verify-email', success: '200', errors: ['400', '422'], required: ['token'] },
      { path: '/auth/verify-email/resend', success: '200', errors: ['400', '422', '429'], required: ['email'] },
    ];
    type Operation = { requestBody?: { content: Record<string, { schema: { required?: string[] } }> }; responses: Record<string, { content?: Record<string, { schema: { required?: string[] } }> }> };

    it.each(routes)('$path documenta pedido, respuesta y errores en el documento generado', ({ path, success, errors, required }) => {
      const document = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Aurora Store API').setVersion('1.0').build());
      const operation = (document.paths[path] as unknown as { post: Operation }).post;

      expect(operation.requestBody!.content['application/json']!.schema.required).toEqual(required);
      expect(operation.responses[success]!.content!['application/json']!.schema.required).toEqual(['message']);
      for (const status of errors) expect(operation.responses[status]!.content!['application/json']!.schema.required).toEqual(['code', 'message', 'correlationId']);
    });

    it.each(routes)('$path está en el documento versionado apps/api/openapi.json', ({ path }) => {
      const published = JSON.parse(readFileSync(resolve(process.cwd(), 'openapi.json'), 'utf8')) as { paths: Record<string, unknown> };
      expect(Object.keys(published.paths)).toContain(path);
    });

    it('/auth/login documenta los campos opcionales de ProfileDto en el documento versionado', () => {
      type LoginOperation = { post: { responses: Record<string, { content: Record<string, { schema: { properties: Record<string, unknown>; required: string[] } }> }> } };
      const paths = (JSON.parse(readFileSync(resolve(process.cwd(), 'openapi.json'), 'utf8')) as { paths: Record<string, unknown> }).paths;
      const login = (paths as unknown as Record<string, LoginOperation>)['/auth/login']!.post;
      const response = login.responses['200']!.content['application/json']!.schema;

      expect(response.required).not.toContain('dni');
      expect(response.required).not.toContain('phone');
      expect(response.required).not.toContain('birthDate');
      expect(response.properties).toHaveProperty('dni');
      expect(response.properties).toHaveProperty('phone');
      expect(response.properties).toHaveProperty('birthDate');
    });

    // Each response documents its own message and its own error codes, not a shared example.
    const documented = [
      { path: '/auth/register', status: '201', message: 'Verificá tu email para activar la cuenta' },
      { path: '/auth/register', status: '409', codes: ['EMAIL_TAKEN'] },
      { path: '/auth/register', status: '422', codes: ['WEAK_PASSWORD', 'TERMS_REQUIRED', 'VALIDATION_ERROR'] },
      { path: '/auth/register', status: '429', codes: ['TOO_MANY_REQUESTS'] },
      { path: '/auth/verify-email', status: '200', message: 'Email verificado' },
      { path: '/auth/verify-email', status: '400', codes: ['TOKEN_INVALID', 'TOKEN_EXPIRED'] },
      { path: '/auth/verify-email', status: '422', codes: ['VALIDATION_ERROR'] },
      { path: '/auth/verify-email/resend', status: '200', message: 'Si la dirección es válida, recibirás un nuevo email' },
      { path: '/auth/verify-email/resend', status: '400', codes: ['EMAIL_ALREADY_VERIFIED'] },
      { path: '/auth/verify-email/resend', status: '422', codes: ['VALIDATION_ERROR'] },
      { path: '/auth/verify-email/resend', status: '429', codes: ['TOO_MANY_REQUESTS'] },
    ];
    type Documented = { schema: { properties: { message?: { example?: string }; code?: { enum?: string[]; example?: string } } }; examples?: Record<string, { value: { code: string } }> };
    type Paths = Record<string, { post: { responses: Record<string, { content: Record<string, Documented> }> } }>;
    const sources = [
      { name: 'generado', paths: () => SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Aurora Store API').setVersion('1.0').build()).paths as unknown as Paths },
      { name: 'versionado', paths: () => (JSON.parse(readFileSync(resolve(process.cwd(), 'openapi.json'), 'utf8')) as { paths: Paths }).paths },
    ];

    describe.each(sources)('documento $name', ({ paths }) => {
      it.each(documented)('$path $status documenta su propio mensaje o sus propios códigos', ({ path, status, message, codes }) => {
        const content = paths()[path]!.post.responses[status]!.content['application/json']!;

        if (message) expect(content.schema.properties.message!.example).toBe(message);
        if (codes) {
          expect(content.schema.properties.code!.enum).toEqual(codes);
          expect(codes).toContain(content.schema.properties.code!.example);
          if (content.examples) expect(Object.values(content.examples).map((example) => example.value.code)).toEqual(codes);
        }
      });
    });

    it('el documento versionado coincide con el generado para las tres rutas', () => {
      const [generated, published] = sources.map((source) => source.paths());
      for (const { path } of routes) expect(published![path]).toEqual(JSON.parse(JSON.stringify(generated![path])));
    });
  });

  describe('Publicación de eventos con la cola caída', () => {
    it('si falla la publicación al registrar, la cuenta queda creada, se registra el error sin datos sensibles y el reenvío permite verificar', async () => {
      const payload = fresh();
      const start = logs.length;
      failingEvent = 'account.email_verification_requested';
      let failed;
      try { failed = await post('/auth/register', payload); } finally { failingEvent = undefined; }
      const account = await db.account.findUniqueOrThrow({ where: { email: String(payload.email) } });
      const stored = await db.oneTimeToken.findFirstOrThrow({ where: { accountId: account.id } });
      const written = logs.slice(start);

      expect(failed.status).toBe(500);
      expect(failed.body).toEqual({ code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error', correlationId: 'casos-cuentas' });
      expect(written).toHaveLength(1);
      expect(written[0]![0]).toEqual({ accountId: account.id, correlationId: 'casos-cuentas', event: 'account.email_verification_requested' });
      for (const secret of [stored.tokenHash, account.passwordHash, payload.password, String(payload.email)]) expect(JSON.stringify(written)).not.toContain(secret);

      // The client retries: the account already exists, and the resend lets it finish the verification.
      expect((await post('/auth/register', payload)).body.code).toBe('EMAIL_TAKEN');
      expect((await post('/auth/verify-email/resend', { email: payload.email })).status).toBe(200);
      expect((await post('/auth/verify-email', { token: lastToken(account.id) })).status).toBe(200);
      expect((await db.account.findUniqueOrThrow({ where: { id: account.id } })).isEmailVerified).toBe(true);
    });

    it('si falla la publicación del reenvío responde 500 estándar y un reenvío posterior funciona', async () => {
      const { account, payload } = await registered();
      const before = events.length;
      failingEvent = 'account.email_verification_requested';
      let failed;
      try { failed = await post('/auth/verify-email/resend', { email: payload.email }); } finally { failingEvent = undefined; }

      expect(failed.status).toBe(500);
      expect(failed.body.code).toBe('INTERNAL_SERVER_ERROR');
      expect(events).toHaveLength(before);
      expect((await post('/auth/verify-email/resend', { email: payload.email })).status).toBe(200);
      expect((await post('/auth/verify-email', { token: lastToken(account.id) })).status).toBe(200);
    });
  });
});
