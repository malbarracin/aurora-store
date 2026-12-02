import Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from './harness';
import { cookieValue, decodeJwt, loggedInEvents, registerAccount, setCookie, uniqueEmail, verifiedAccount } from './session-helpers';
import type { Harness } from './session-helpers';
import { hashOtp } from '../otp';

describe('POST /auth/login', () => {
  let h: Harness;
  let redis: Redis;
  beforeAll(async () => { h = await startHarness(); redis = new Redis(h.redisUrl); }, 120_000);
  afterAll(async () => { if (redis) await redis.quit(); if (h) await h.close(); }, 120_000);

  const login = (email: string, password: string) => h.post('/auth/login', { email, password });
  const failKey = (email: string) => `login:fail:${email}`;

  it('CA-3.1: credenciales válidas y email verificado responden 200 con el perfil, sin datos sensibles', async () => {
    const { registration, account } = await verifiedAccount(h, 'login-ok');
    const response = await login(registration.email, registration.password);
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, unknown>;
    expect(body).toEqual({ id: account.id, firstName: 'Ana', lastName: 'Paz', email: registration.email, isEmailVerified: true, createdAt: account.createdAt.toISOString() });
    expect(JSON.stringify(body)).not.toContain('passwordHash');
  });

  it('seguridad: rechaza login con un Origin no permitido', async () => {
    const { registration } = await verifiedAccount(h, 'login-origin');
    const response = await h.post('/auth/login', {
      email: registration.email,
      password: registration.password,
    }, { origin: 'https://malicioso.example' });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: 'ORIGIN_NOT_ALLOWED',
      correlationId: 'test',
    });
  });

  it('CA-3.1: establece access_token (15 min) y refresh_token (30 días) httpOnly, Secure y SameSite=Lax', async () => {
    const { registration } = await verifiedAccount(h, 'login-cookies');
    const response = await login(registration.email, registration.password);
    const access = setCookie(response, 'access_token')!;
    const refresh = setCookie(response, 'refresh_token')!;
    for (const header of [access, refresh]) {
      expect(header).toContain('HttpOnly');
      expect(header).toContain('Secure');
      expect(header).toContain('SameSite=Lax');
    }
    expect(access).toContain('Max-Age=900');
    expect(access).toContain('Path=/;');
    expect(refresh).toContain(`Max-Age=${30 * 24 * 60 * 60}`);
    expect(refresh).toContain('Path=/auth/refresh');
  });

  it('CA-3.1: el access_token es un JWT de 15 minutos con los datos del cliente y la sesión', async () => {
    const { registration, account } = await verifiedAccount(h, 'login-jwt');
    const response = await login(registration.email, registration.password);
    const payload = decodeJwt(cookieValue(response, 'access_token'));
    expect(payload.sub).toBe(account.id);
    expect(payload.email).toBe(registration.email);
    expect(payload.isEmailVerified).toBe(true);
    expect(payload.exp - payload.iat).toBe(900);
    const stored = await h.db.refreshToken.findMany({ where: { accountId: account.id } });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.sessionId).toBe(payload.sessionId);
  });

  it('CA-3.1: el refresh_token se guarda solo como hash y vence a los 30 días', async () => {
    const { registration, account } = await verifiedAccount(h, 'login-hash');
    const before = Date.now();
    const response = await login(registration.email, registration.password);
    const value = cookieValue(response, 'refresh_token');
    const stored = await h.db.refreshToken.findFirstOrThrow({ where: { accountId: account.id } });
    expect(stored.tokenHash).not.toBe(value);
    expect(stored.tokenHash).toBe(hashOtp(value));
    expect(stored.revokedAt).toBeNull();
    const days = (stored.expiresAt.getTime() - before) / 86_400_000;
    expect(days).toBeGreaterThan(29.99);
    expect(days).toBeLessThan(30.01);
  });

  it('CA-3.1: emite el evento account.logged_in con la cuenta', async () => {
    const { registration, account } = await verifiedAccount(h, 'login-event');
    await login(registration.email, registration.password);
    const events = await loggedInEvents(h, account.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: 'account.logged_in', accountId: account.id, correlationId: 'test' });
  });

  it('CA-3.1: el email se compara sin distinguir mayúsculas ni espacios', async () => {
    const { registration } = await verifiedAccount(h, 'login-case');
    const response = await login(`  ${registration.email.toUpperCase()} `, registration.password);
    expect(response.status).toBe(200);
  });

  it('CA-3.2: email sin verificar responde 403 EMAIL_NOT_VERIFIED y no abre sesión', async () => {
    const { registration, account } = await registerAccount(h, 'login-unverified');
    const response = await login(registration.email, registration.password);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'EMAIL_NOT_VERIFIED', correlationId: 'test' });
    expect(setCookie(response, 'access_token')).toBeUndefined();
    expect(setCookie(response, 'refresh_token')).toBeUndefined();
    expect(await h.db.refreshToken.count({ where: { accountId: account.id } })).toBe(0);
    expect(await loggedInEvents(h, account.id)).toHaveLength(0);
  });

  it('CA-3.3: email inexistente y contraseña incorrecta responden el mismo 401 INVALID_CREDENTIALS', async () => {
    const { registration, account } = await verifiedAccount(h, 'login-wrong');
    const wrong = await login(registration.email, 'otra-contraseña-distinta');
    const unknown = await login(uniqueEmail('no-existe'), registration.password);
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const wrongBody = await wrong.json() as { code: string; message: string };
    const unknownBody = await unknown.json() as { code: string; message: string };
    expect(wrongBody.code).toBe('INVALID_CREDENTIALS');
    expect(unknownBody).toEqual(wrongBody);
    expect(setCookie(wrong, 'access_token')).toBeUndefined();
    expect(setCookie(wrong, 'refresh_token')).toBeUndefined();
    expect(await h.db.refreshToken.count({ where: { accountId: account.id } })).toBe(0);
  });

  it('CA-3.3: una cuenta desactivada no puede iniciar sesión', async () => {
    const { registration, account } = await verifiedAccount(h, 'login-inactive');
    await h.db.account.update({ where: { id: account.id }, data: { isActive: false } });
    const response = await login(registration.email, registration.password);
    expect(response.status).toBe(401);
    expect((await response.json() as { code: string }).code).toBe('INVALID_CREDENTIALS');
  });

  it.each([
    ['sin contraseña', { email: 'a@example.com' }],
    ['sin email', { password: 'x' }],
    ['email con formato inválido', { email: 'no-es-un-email', password: 'x' }],
    ['cuerpo vacío', {}],
  ])('validación: %s responde 422 VALIDATION_ERROR', async (_name, body) => {
    const response = await h.post('/auth/login', body);
    expect(response.status).toBe(422);
    expect((await response.json() as { code: string }).code).toBe('VALIDATION_ERROR');
  });

  it('CA-3.4 y CA-3.5: cinco fallos dejan la cuenta bloqueada; el sexto intento y los siguientes responden 429 aunque la contraseña sea correcta', async () => {
    const { registration, account } = await verifiedAccount(h, 'login-lock');
    for (let i = 0; i < 5; i++) {
      const failed = await login(registration.email, 'incorrecta');
      expect(failed.status).toBe(401);
    }
    const sixth = await login(registration.email, registration.password);
    expect(sixth.status).toBe(429);
    expect(await sixth.json()).toMatchObject({ code: 'ACCOUNT_LOCKED', correlationId: 'test' });
    expect(setCookie(sixth, 'access_token')).toBeUndefined();
    const seventh = await login(registration.email, 'incorrecta');
    expect(seventh.status).toBe(429);
    expect((await seventh.json() as { code: string }).code).toBe('ACCOUNT_LOCKED');
    expect(await h.db.refreshToken.count({ where: { accountId: account.id } })).toBe(0);
  });

  it('CA-3.4: el bloqueo vive en la clave Redis login:fail:<email> con TTL de 15 minutos', async () => {
    const { registration } = await verifiedAccount(h, 'login-ttl');
    await login(registration.email, 'incorrecta');
    expect(await redis.get(failKey(registration.email))).toBe('1');
    const first = await redis.ttl(failKey(registration.email));
    expect(first).toBeGreaterThan(890);
    expect(first).toBeLessThanOrEqual(900);
    for (let i = 0; i < 4; i++) await login(registration.email, 'incorrecta');
    expect(await redis.get(failKey(registration.email))).toBe('5');
    expect(await redis.ttl(failKey(registration.email))).toBeLessThanOrEqual(900);
  });

  it('CA-3.4: el bloqueo no distingue mayúsculas en el email', async () => {
    const { registration } = await verifiedAccount(h, 'login-lock-case');
    for (let i = 0; i < 5; i++) await login(registration.email.toUpperCase(), 'incorrecta');
    expect((await login(registration.email, registration.password)).status).toBe(429);
  });

  it('CA-3.4: el bloqueo es por email y no afecta a otra cuenta', async () => {
    const locked = await verifiedAccount(h, 'login-lock-a');
    const other = await verifiedAccount(h, 'login-lock-b');
    for (let i = 0; i < 5; i++) await login(locked.registration.email, 'incorrecta');
    expect((await login(locked.registration.email, locked.registration.password)).status).toBe(429);
    expect((await login(other.registration.email, other.registration.password)).status).toBe(200);
  });

  it('CA-3.4: un email inexistente también se bloquea, sin revelar si la cuenta existe', async () => {
    const email = uniqueEmail('fantasma');
    for (let i = 0; i < 5; i++) expect((await login(email, 'incorrecta')).status).toBe(401);
    expect((await login(email, 'incorrecta')).status).toBe(429);
  });

  it('CA-3.4: un inicio de sesión correcto limpia el contador de fallos', async () => {
    const { registration } = await verifiedAccount(h, 'login-reset');
    for (let i = 0; i < 4; i++) expect((await login(registration.email, 'incorrecta')).status).toBe(401);
    expect((await login(registration.email, registration.password)).status).toBe(200);
    expect(await redis.exists(failKey(registration.email))).toBe(0);
    for (let i = 0; i < 4; i++) expect((await login(registration.email, 'incorrecta')).status).toBe(401);
    expect((await login(registration.email, registration.password)).status).toBe(200);
  });

  it('CA-3.6: al expirar la clave de bloqueo, las credenciales correctas vuelven a abrir sesión', async () => {
    const { registration } = await verifiedAccount(h, 'login-unlock');
    for (let i = 0; i < 5; i++) await login(registration.email, 'incorrecta');
    expect((await login(registration.email, registration.password)).status).toBe(429);
    await redis.pexpire(failKey(registration.email), 200);
    await expect.poll(() => redis.exists(failKey(registration.email)), { timeout: 5_000, interval: 100 }).toBe(0);
    const response = await login(registration.email, registration.password);
    expect(response.status).toBe(200);
    expect(setCookie(response, 'access_token')).toBeDefined();
    expect(setCookie(response, 'refresh_token')).toBeDefined();
  });

  it('OpenAPI: login, refresh, logout y logout-all están documentadas con sus respuestas y errores', async () => {
    const paths = h.openapi.paths as Record<string, { post?: { requestBody?: unknown; responses: Record<string, unknown> } }>;
    expect(Object.keys(paths['/auth/login']!.post!.responses).sort()).toEqual(['200', '401', '403', '422', '429']);
    expect(paths['/auth/login']!.post!.requestBody).toBeDefined();
    expect(Object.keys(paths['/auth/refresh']!.post!.responses).sort()).toEqual(['200', '401']);
    expect(Object.keys(paths['/auth/logout']!.post!.responses).sort()).toEqual(['200', '401']);
    expect(Object.keys(paths['/auth/logout-all']!.post!.responses).sort()).toEqual(['200', '401']);
    const { readFileSync } = await import('node:fs');
    const versioned = JSON.parse(readFileSync('openapi.json', 'utf8')) as { paths: Record<string, unknown> };
    for (const path of ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/logout-all']) expect(versioned.paths[path]).toBeDefined();
  });
});
