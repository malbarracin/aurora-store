import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../../auth/__tests__/harness';
import type { Harness } from '../../auth/__tests__/session-helpers';
import { cookiePair, uniqueEmail, verifiedAccount } from '../../auth/__tests__/session-helpers';

describe('POST /me/email', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { await h.close(); }, 120_000);

  it('CA-9.1/9.2/9.3: solicita, toma conflicto y confirma el cambio', async () => {
    const { registration, account } = await verifiedAccount(h, 'me-email');
    const login = await h.post('/auth/login', { email: registration.email, password: registration.password });
    const cookie = cookiePair(login, 'access_token');
    const occupied = await h.post('/auth/register', { firstName: 'Otra', lastName: 'Cuenta', email: uniqueEmail('occupied'), password: 'Otra!clave2026-rio', acceptTerms: true });
    expect(occupied.status).toBe(201);
    const takenEmail = (await h.db.account.findFirstOrThrow({ where: { NOT: { id: account.id } } })).email!;
    const taken = await fetch(`${h.base}/me/email`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ newEmail: takenEmail }) });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toMatchObject({ code: 'EMAIL_TAKEN' });
    const newEmail = uniqueEmail('me-new');
    const requested = await fetch(`${h.base}/me/email`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: JSON.stringify({ newEmail }) });
    expect(requested.status).toBe(200);
    expect(await requested.json()).toEqual({ message: 'Verificá el nuevo email para confirmar el cambio' });
    const event = (await h.events()).find((item) => item.event === 'account.email_verification_requested' && item.accountId === account.id && item.email === newEmail);
    expect(event?.token).toBeTruthy();
    const verify = await h.post('/auth/verify-email', { token: event!.token });
    expect(verify.status).toBe(200);
    expect((await h.db.account.findUniqueOrThrow({ where: { id: account.id } })).email).toBe(newEmail);
  });

  it('seguridad: confirmar el cambio de email invalida la recuperación y los otros cambios pendientes y cierra las sesiones', async () => {
    const { registration, account } = await verifiedAccount(h, 'me-email-otp');
    const login = await h.post('/auth/login', { email: registration.email, password: registration.password });
    const cookie = cookiePair(login, 'access_token');
    expect((await h.post('/auth/forgot-password', { email: registration.email })).status).toBe(200);
    const request = (newEmail: string) => fetch(`${h.base}/me/email`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ newEmail }) });
    const confirmedEmail = uniqueEmail('me-email-confirmed');
    const otherEmail = uniqueEmail('me-email-other');
    expect((await request(otherEmail)).status).toBe(200);
    expect((await request(confirmedEmail)).status).toBe(200);
    const events = await h.events();
    const tokenFor = (email: string) => events.find((item) => item.event === 'account.email_verification_requested' && item.accountId === account.id && item.email === email)?.token;
    const reset = events.find((item) => item.event === 'account.password_reset_requested' && item.accountId === account.id)?.token;
    expect(reset).toBeTruthy();

    expect((await h.post('/auth/verify-email', { token: tokenFor(confirmedEmail) })).status).toBe(200);
    expect(await h.db.oneTimeToken.count({ where: { accountId: account.id, usedAt: null } })).toBe(0);
    expect(await h.db.refreshToken.count({ where: { accountId: account.id, revokedAt: null } })).toBe(0);

    const resetAttempt = await h.post('/auth/reset-password', { token: reset, newPassword: 'Otra!clave2026-mar' });
    expect(resetAttempt.status).toBe(400);
    expect(await resetAttempt.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
    const otherAttempt = await h.post('/auth/verify-email', { token: tokenFor(otherEmail) });
    expect(otherAttempt.status).toBe(400);
    expect(await otherAttempt.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect((await h.db.account.findUniqueOrThrow({ where: { id: account.id } })).email).toBe(confirmedEmail);
  });
});
