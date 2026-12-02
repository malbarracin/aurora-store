import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../../auth/__tests__/harness';
import type { Harness } from '../../auth/__tests__/session-helpers';
import { cookiePair, uniqueEmail, verifiedAccount } from '../../auth/__tests__/session-helpers';

describe('POST /me/password', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { await h.close(); }, 120_000);

  it('CA-8.1/8.2/8.3: cambia contraseña, protege credenciales y revoca otras sesiones', async () => {
    const { registration, account } = await verifiedAccount(h, 'me-password');
    const login1 = await h.post('/auth/login', { email: registration.email, password: registration.password });
    await h.post('/auth/login', { email: registration.email, password: registration.password });
    const access1 = cookiePair(login1, 'access_token');
    const wrong = await fetch(`${h.base}/me/password`, { method: 'POST', headers: { cookie: access1, 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: 'incorrecta', newPassword: 'Nueva!clave2026-rio' }) });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const weak = await fetch(`${h.base}/me/password`, { method: 'POST', headers: { cookie: access1, 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: registration.password, newPassword: 'short' }) });
    expect(weak.status).toBe(422);
    expect(await weak.json()).toMatchObject({ code: 'WEAK_PASSWORD' });
    const changed = await fetch(`${h.base}/me/password`, { method: 'POST', headers: { cookie: access1, 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: registration.password, newPassword: 'Nueva!clave2026-rio' }) });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual({ message: 'Contraseña actualizada' });
    const rows = await h.db.refreshToken.findMany({ where: { accountId: account.id } });
    expect(rows.filter((row) => row.revokedAt === null)).toHaveLength(1);
  });

  // Cada prueba pide el cambio de email y la recuperación antes de cambiar la contraseña y devuelve los dos tokens en claro.
  async function pendingLinks(prefix: string) {
    const { registration, account } = await verifiedAccount(h, prefix);
    const login = await h.post('/auth/login', { email: registration.email, password: registration.password });
    const cookie = cookiePair(login, 'access_token');
    const newEmail = uniqueEmail(`${prefix}-new`);
    const requested = await fetch(`${h.base}/me/email`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ newEmail }) });
    expect(requested.status).toBe(200);
    expect((await h.post('/auth/forgot-password', { email: registration.email })).status).toBe(200);
    const events = await h.events();
    const emailChange = events.find((item) => item.event === 'account.email_verification_requested' && item.accountId === account.id && item.email === newEmail)?.token;
    const reset = events.find((item) => item.event === 'account.password_reset_requested' && item.accountId === account.id)?.token;
    expect(emailChange).toBeTruthy();
    expect(reset).toBeTruthy();
    return { registration, account, cookie, newEmail, emailChange: emailChange!, reset: reset! };
  }

  it('seguridad: cambiar la contraseña invalida el cambio de email y la recuperación pendientes', async () => {
    const { registration, account, cookie, newEmail, emailChange, reset } = await pendingLinks('me-password-otp');
    const changed = await fetch(`${h.base}/me/password`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ currentPassword: registration.password, newPassword: 'Nueva!clave2026-rio' }) });
    expect(changed.status).toBe(200);
    expect(await h.db.oneTimeToken.count({ where: { accountId: account.id, usedAt: null } })).toBe(0);

    const verify = await h.post('/auth/verify-email', { token: emailChange });
    expect(verify.status).toBe(400);
    expect(await verify.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect((await h.db.account.findUniqueOrThrow({ where: { id: account.id } })).email).toBe(registration.email);
    expect(await h.db.account.count({ where: { email: newEmail } })).toBe(0);

    const resetAttempt = await h.post('/auth/reset-password', { token: reset, newPassword: 'Otra!clave2026-mar' });
    expect(resetAttempt.status).toBe(400);
    expect(await resetAttempt.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('seguridad: resetear la contraseña invalida el cambio de email pendiente', async () => {
    const { registration, account, emailChange, reset } = await pendingLinks('me-reset-otp');
    expect((await h.post('/auth/reset-password', { token: reset, newPassword: 'Nueva!clave2026-rio' })).status).toBe(200);

    const verify = await h.post('/auth/verify-email', { token: emailChange });
    expect(verify.status).toBe(400);
    expect(await verify.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect((await h.db.account.findUniqueOrThrow({ where: { id: account.id } })).email).toBe(registration.email);
  });
});
