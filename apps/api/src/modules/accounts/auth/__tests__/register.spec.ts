import { randomUUID } from 'node:crypto';
import { verify } from 'argon2';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PinoLogger } from 'nestjs-pino';
import { startHarness, validRegistration } from './harness';
import { hashOtp } from '../otp';

describe('registro HTTP y PostgreSQL', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  beforeAll(async () => { h = await startHarness(); });
  afterAll(async () => { await h?.close(); });
  it('CA-1.1 crea cuenta, preferencia, hash seguro y emite los dos eventos', async () => {
    const email = `${randomUUID()}@example.com`;
    const data = validRegistration(email.toUpperCase());
    const response = await h.post('/auth/register', data);
    expect(response.status).toBe(201);
    const account = await h.db.account.findUniqueOrThrow({ where: { email }, include: { preference: true, oneTimeTokens: true } });
    expect(account.isEmailVerified).toBe(false);
    expect(account.preference?.newsletter).toBe(true);
    expect(account.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await verify(account.passwordHash!, data.password)).toBe(true);
    const events = (await h.events()).filter((event) => event.accountId === account.id);
    expect(events.map((event) => event.event).sort()).toEqual(['account.email_verification_requested', 'account.registered']);
    const token = events.find((event) => event.token)?.token;
    expect(token).toBeDefined();
    expect(account.oneTimeTokens[0]?.tokenHash).toBe(hashOtp(token!));
    expect(JSON.stringify(account.oneTimeTokens)).not.toContain(token);
    expect(events.every((event) => event.correlationId === 'test')).toBe(true);
  });
  it('CA-1.2 rechaza duplicado sin distinguir mayúsculas', async () => {
    const email = `${randomUUID()}@example.com`;
    await h.post('/auth/register', validRegistration(email));
    const response = await h.post('/auth/register', validRegistration(email.toUpperCase()));
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'EMAIL_TAKEN' });
  });
  it('CA-1.3 rechaza contraseñas filtradas y cortas', async () => {
    for (const password of ['PASSWORD', '1234567']) {
      const response = await h.post('/auth/register', { ...validRegistration(`${randomUUID()}@example.com`), password });
      expect(response.status).toBe(422); expect(await response.json()).toMatchObject({ code: 'WEAK_PASSWORD' });
    }
  });
  it('CA-1.4 exige aceptar términos', async () => {
    const response = await h.post('/auth/register', { ...validRegistration(`${randomUUID()}@example.com`), acceptTerms: false });
    expect(response.status).toBe(422); expect(await response.json()).toMatchObject({ code: 'TERMS_REQUIRED' });
  });
  it('CA-1.5 devuelve todos los campos inválidos', async () => {
    const response = await h.post('/auth/register', { ...validRegistration('incorrecto'), firstName: '' });
    expect(response.status).toBe(422); expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR', details: expect.arrayContaining([{ field: 'email', message: expect.any(String) }, { field: 'firstName', message: expect.any(String) }]) });
  });
  it('CA-1.5 informa todos los campos incluso con términos y contraseña inválidos', async () => {
    const response = await h.post('/auth/register', { ...validRegistration('incorrecto'), password: 'corta', acceptTerms: false });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR', correlationId: 'test', details: expect.arrayContaining(['email', 'password', 'acceptTerms'].map((field) => ({ field, message: expect.any(String) }))) });
  });
  it('documenta las tres rutas con esquemas de pedido, respuesta y errores', () => {
    for (const path of ['/auth/register', '/auth/verify-email', '/auth/verify-email/resend']) {
      const operation = h.openapi.paths[path]?.post;
      expect(operation?.requestBody).toBeDefined();
      expect(operation?.responses).toHaveProperty(path.endsWith('register') ? '201' : '200');
      expect(operation?.responses).toHaveProperty('422');
    }
  });
  it('registra el fallo de publicación y devuelve 500 sin exponer datos sensibles', async () => {
    const email = `${randomUUID()}@example.com`;
    const logger = (h.auth as unknown as { logger: PinoLogger }).logger;
    const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const queue = vi.spyOn(h.queue, 'addBulk').mockRejectedValueOnce(new Error('fallo con datos sensibles'));
    try {
      const response = await h.post('/auth/register', validRegistration(email));
      expect(response.status).toBe(500);
      const account = await h.db.account.findUniqueOrThrow({ where: { email } });
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ accountId: account.id, correlationId: 'test', events: ['account.registered', 'account.email_verification_requested'], error: { name: 'Error' } }), expect.any(String));
      expect(JSON.stringify(log.mock.calls)).not.toContain(email);
      expect(JSON.stringify(log.mock.calls)).not.toContain('fallo con datos sensibles');
    } finally { log.mockRestore(); queue.mockRestore(); }
  });
});
