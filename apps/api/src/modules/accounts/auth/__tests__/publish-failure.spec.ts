import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PinoLogger } from 'nestjs-pino';
import { startHarness, validRegistration } from './harness';
import { hashOtp } from '../otp';

describe('fallo de publicación de eventos y validación del cuerpo', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  beforeAll(async () => { h = await startHarness(); });
  afterAll(async () => { await h?.close(); });

  const silenceErrors = () => vi.spyOn((h.auth as unknown as { logger: PinoLogger }).logger, 'error').mockImplementation(() => {});
  const eventsOf = async (email: string) => (await h.events()).filter((event) => event.email === email);

  it('CA-1.1 si falla la publicación, el 500 usa el formato de error estándar y no filtra el motivo ni el token', async () => {
    const email = `${randomUUID()}@example.com`;
    const log = silenceErrors();
    const queue = vi.spyOn(h.queue, 'addBulk').mockRejectedValueOnce(new Error('redis://usuario:clave@host'));
    try {
      const response = await h.post('/auth/register', validRegistration(email));
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(JSON.parse(text)).toMatchObject({ code: expect.any(String), message: expect.any(String), correlationId: 'test' });
      expect(text).not.toContain('redis://');
      expect(text).not.toContain(email);
      expect(await eventsOf(email)).toHaveLength(0);
    } finally { log.mockRestore(); queue.mockRestore(); }
  });

  it('CA-2.5 tras un registro sin eventos, el reenvío emite un token que verifica la cuenta', async () => {
    const email = `${randomUUID()}@example.com`;
    const log = silenceErrors();
    const queue = vi.spyOn(h.queue, 'addBulk').mockRejectedValueOnce(new Error('sin cola'));
    try {
      expect((await h.post('/auth/register', validRegistration(email))).status).toBe(500);
    } finally { log.mockRestore(); queue.mockRestore(); }

    const again = await h.post('/auth/register', validRegistration(email));
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'EMAIL_TAKEN' });

    expect((await h.post('/auth/verify-email/resend', { email })).status).toBe(200);
    const events = await eventsOf(email);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event: 'account.email_verification_requested', correlationId: 'test' });
    const verified = await h.post('/auth/verify-email', { token: events[0]!.token });
    expect(verified.status).toBe(200);
    expect((await h.db.account.findUniqueOrThrow({ where: { email } })).isEmailVerified).toBe(true);
  });

  it('CA-2.5 si falla la publicación del reenvío, el token anterior sigue sirviendo y un nuevo reenvío funciona', async () => {
    const email = `${randomUUID()}@example.com`;
    expect((await h.post('/auth/register', validRegistration(email))).status).toBe(201);
    const first = (await eventsOf(email)).find((event) => event.token)!.token!;
    const log = silenceErrors();
    const queue = vi.spyOn(h.queue, 'add').mockRejectedValueOnce(new Error('sin cola'));
    try {
      const failed = await h.post('/auth/verify-email/resend', { email });
      expect(failed.status).toBe(500);
      expect(await failed.json()).toMatchObject({ code: expect.any(String), correlationId: 'test' });
    } finally { log.mockRestore(); queue.mockRestore(); }

    expect((await h.post('/auth/verify-email/resend', { email })).status).toBe(200);
    const tokens = (await eventsOf(email)).map((event) => event.token);
    expect(new Set(tokens).size).toBe(2);
    expect(await h.db.oneTimeToken.findUnique({ where: { tokenHash: hashOtp(first) } })).toMatchObject({ usedAt: null });
    expect((await h.post('/auth/verify-email', { token: first })).status).toBe(200);
  });

  it('CA-1.5 un cuerpo que no es un objeto responde 422 VALIDATION_ERROR con el campo body', async () => {
    for (const path of ['/auth/register', '/auth/verify-email', '/auth/verify-email/resend']) {
      const response = await h.post(path, []);
      expect(response.status, path).toBe(422);
      expect(await response.json(), path).toMatchObject({ code: 'VALIDATION_ERROR', details: [{ field: 'body', message: expect.any(String) }] });
    }
  });

  it('CA-1.5 los códigos TERMS_REQUIRED y WEAK_PASSWORD son solo del registro', async () => {
    const verify = await h.post('/auth/verify-email', { acceptTerms: false, password: 'abc' });
    expect(verify.status).toBe(422);
    expect(await verify.json()).toMatchObject({ code: 'VALIDATION_ERROR', details: [{ field: 'token', message: expect.any(String) }] });
    const empty = await h.post('/auth/verify-email', { token: '' });
    expect(empty.status).toBe(422);
    expect(await empty.json()).toMatchObject({ code: 'VALIDATION_ERROR', details: [{ field: 'token', message: expect.any(String) }] });
    const resend = await h.post('/auth/verify-email/resend', { acceptTerms: false, password: 'abc' });
    expect(resend.status).toBe(422);
    expect(await resend.json()).toMatchObject({ code: 'VALIDATION_ERROR', details: [{ field: 'email', message: expect.any(String) }] });
  });
});
