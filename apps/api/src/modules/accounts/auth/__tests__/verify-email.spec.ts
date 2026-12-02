import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PinoLogger } from 'nestjs-pino';
import { startHarness, validRegistration } from './harness';
import { hashOtp } from '../otp';

describe('verificación de email HTTP y PostgreSQL', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  beforeAll(async () => { h = await startHarness(); });
  afterAll(async () => { await h?.close(); });
  async function registered() {
    const email = `${randomUUID()}@example.com`;
    expect((await h.post('/auth/register', validRegistration(email))).status).toBe(201);
    const event = (await h.events()).find((item) => item.email === email && item.token);
    return { email, token: event!.token!, accountId: event!.accountId };
  }
  it('CA-2.1 verifica y CA-2.2 rechaza la reutilización simultánea', async () => {
    const { token, accountId } = await registered();
    const responses = await Promise.all([h.post('/auth/verify-email', { token }), h.post('/auth/verify-email', { token })]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(await responses.find((r) => r.status === 400)!.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect((await h.db.account.findUniqueOrThrow({ where: { id: accountId } })).isEmailVerified).toBe(true);
    expect((await h.db.oneTimeToken.findUniqueOrThrow({ where: { tokenHash: hashOtp(token) } })).usedAt).not.toBeNull();
  });
  it('CA-2.3 rechaza token inexistente y vencido', async () => {
    const invalid = await h.post('/auth/verify-email', { token: randomUUID() });
    expect(invalid.status).toBe(400); expect(await invalid.json()).toMatchObject({ code: 'TOKEN_INVALID' });
    const { token } = await registered();
    await h.db.oneTimeToken.update({ where: { tokenHash: hashOtp(token) }, data: { expiresAt: new Date(0) } });
    const expired = await h.post('/auth/verify-email', { token });
    expect(expired.status).toBe(400); expect(await expired.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
  });
  it('CA-2.4 rechaza el reenvío para cuenta verificada', async () => {
    const { token, email } = await registered();
    await h.post('/auth/verify-email', { token });
    const response = await h.post('/auth/verify-email/resend', { email });
    expect(response.status).toBe(400); expect(await response.json()).toMatchObject({ code: 'EMAIL_ALREADY_VERIFIED' });
  });
  it('CA-2.5 reenvía para una cuenta pendiente y responde genéricamente para una inexistente', async () => {
    const { email, accountId } = await registered();
    const before = (await h.events()).filter((event) => event.accountId === accountId).length;
    const response = await h.post('/auth/verify-email/resend', { email });
    const missing = await h.post('/auth/verify-email/resend', { email: `${randomUUID()}@example.com` });
    expect(response.status).toBe(200); expect(missing.status).toBe(200); expect(await response.json()).toEqual(await missing.json());
    expect((await h.events()).filter((event) => event.accountId === accountId)).toHaveLength(before + 1);
  });
  it('registra el fallo de publicación del reenvío y devuelve 500', async () => {
    const { email, accountId } = await registered();
    const logger = (h.auth as unknown as { logger: PinoLogger }).logger;
    const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const queue = vi.spyOn(h.queue, 'add').mockRejectedValueOnce(new Error('fallo con datos sensibles'));
    try {
      const response = await h.post('/auth/verify-email/resend', { email });
      expect(response.status).toBe(500);
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ accountId, correlationId: 'test', event: 'account.email_verification_requested', error: { name: 'Error' } }), expect.any(String));
      expect(JSON.stringify(log.mock.calls)).not.toContain(email);
      expect(JSON.stringify(log.mock.calls)).not.toContain('fallo con datos sensibles');
    } finally { log.mockRestore(); queue.mockRestore(); }
  });
});
