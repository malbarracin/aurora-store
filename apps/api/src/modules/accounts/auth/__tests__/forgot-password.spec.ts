import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPasswordResetToken } from '../password-reset-token';
import { uniqueEmail, verifiedAccount } from './session-helpers';
import type { Harness } from './session-helpers';
import { startHarness } from './harness';

async function waitForResetEvent(h: Harness, accountId: string) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const event = (await h.events()).find((item) => item.event === 'account.password_reset_requested' && item.accountId === accountId);
    if (event) return event;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`No se recibió account.password_reset_requested para la cuenta ${accountId}`);
}

describe('POST /auth/forgot-password y reset-password', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { await h?.close(); }, 120_000);

  it('CA-6.1: email existente emite un token claro y guarda su hash SHA-256 con TTL de una hora', async () => {
    const { registration, account } = await verifiedAccount(h, 'forgot-hash');
    const before = Date.now();
    const response = await h.post('/auth/forgot-password', { email: registration.email });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Si la dirección es válida, recibirás un email' });
    const event = await waitForResetEvent(h, account.id);
    expect(event?.token).toMatch(/^[a-f0-9]{64}$/);
    const stored = await h.db.oneTimeToken.findFirstOrThrow({ where: { accountId: account.id, type: 'PASSWORD_RESET' } });
    expect(stored.tokenHash).toBe(hashPasswordResetToken(event!.token!));
    expect(stored.usedAt).toBeNull();
    const ttl = stored.expiresAt.getTime() - before;
    expect(ttl).toBeGreaterThan(59 * 60_000);
    expect(ttl).toBeLessThanOrEqual(60 * 60_000 + 10_000);
  });

  it('CA-6.1: email inexistente responde el mismo mensaje 200', async () => {
    const existing = await h.post('/auth/forgot-password', { email: uniqueEmail('forgot-none') });
    expect(existing.status).toBe(200);
    expect(await existing.json()).toEqual({ message: 'Si la dirección es válida, recibirás un email' });
  });

  it('CA-6.2: token válido cambia la contraseña, invalida el OTP y todas las sesiones', async () => {
    const { registration, account } = await verifiedAccount(h, 'reset-ok');
    await h.post('/auth/login', { email: registration.email, password: registration.password });
    const forgot = await h.post('/auth/forgot-password', { email: registration.email });
    expect(forgot.status).toBe(200);
    const event = await waitForResetEvent(h, account.id);
    const response = await h.post('/auth/reset-password', { token: event!.token, newPassword: 'Nueva!salta72-rio-azul' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Contraseña actualizada' });
    const used = await h.db.oneTimeToken.findFirstOrThrow({ where: { accountId: account.id, type: 'PASSWORD_RESET' } });
    expect(used.usedAt).not.toBeNull();
    expect(await h.db.refreshToken.count({ where: { accountId: account.id, revokedAt: null } })).toBe(0);
    expect((await h.post('/auth/login', { email: registration.email, password: 'Nueva!salta72-rio-azul' })).status).toBe(200);
  });

  it('token de recuperación inexistente responde TOKEN_INVALID', async () => {
    const response = await h.post('/auth/reset-password', {
      token: 'a'.repeat(64),
      newPassword: 'Nueva!salta72-rio-azul',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'TOKEN_INVALID' });
  });


  it('CA-6.3: token usado responde TOKEN_EXPIRED', async () => {
    const { registration, account } = await verifiedAccount(h, 'reset-used');
    await h.post('/auth/forgot-password', { email: registration.email });
    const event = await waitForResetEvent(h, account.id);
    expect((await h.post('/auth/reset-password', { token: event!.token, newPassword: 'Nueva!salta72-rio-azul' })).status).toBe(200);
    const second = await h.post('/auth/reset-password', { token: event!.token, newPassword: 'Otra!salta72-rio-azul' });
    expect(second.status).toBe(400);
    expect(await second.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('CA-6.3: token vencido responde TOKEN_EXPIRED', async () => {
    const { registration, account } = await verifiedAccount(h, 'reset-expired');
    await h.post('/auth/forgot-password', { email: registration.email });
    const event = await waitForResetEvent(h, account.id);
    const stored = await h.db.oneTimeToken.findFirstOrThrow({ where: { accountId: account.id, type: 'PASSWORD_RESET' } });
    await h.db.oneTimeToken.update({ where: { id: stored.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });
    const response = await h.post('/auth/reset-password', { token: event!.token, newPassword: 'Nueva!salta72-rio-azul' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('CA-6.4: contraseña débil responde WEAK_PASSWORD', async () => {
    const { account } = await verifiedAccount(h, 'reset-weak');
    const token = 'weak-reset-token';
    await h.db.oneTimeToken.create({
      data: {
        accountId: account.id,
        tokenHash: hashPasswordResetToken(token),
        type: 'PASSWORD_RESET',
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    const response = await h.post('/auth/reset-password', { token, newPassword: 'password' });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'WEAK_PASSWORD' });
  });

  it('CA-6.1: OpenAPI incluye recuperación y reseteo', async () => {
    const paths = h.openapi.paths as Record<string, unknown>;
    expect(paths['/auth/forgot-password']).toBeDefined();
    expect(paths['/auth/reset-password']).toBeDefined();
  });
});
