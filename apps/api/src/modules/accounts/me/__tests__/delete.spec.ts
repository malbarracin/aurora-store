import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../../auth/__tests__/harness';
import type { Harness } from '../../auth/__tests__/session-helpers';
import { cookiePair, isCleared, uniqueEmail, verifiedAccount } from '../../auth/__tests__/session-helpers';

describe('DELETE /me', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { await h.close(); }, 120_000);

  it('CA-10.1/10.2: anonimiza, revoca sesiones y limpia cookies', async () => {
    const unauthenticated = await fetch(`${h.base}/me`, { method: 'DELETE', headers: { 'x-correlation-id': 'test' } });
    expect(unauthenticated.status).toBe(401);

    const { registration, account } = await verifiedAccount(h, 'me-delete');
    const other = await verifiedAccount(h, 'me-delete-other');
    const otherAddress = await h.db.address.create({ data: { accountId: other.account.id, street: 'Otra', number: '1', city: 'CABA', province: 'Buenos Aires', postalCode: '1000' } });
    const address = await h.db.address.create({
      data: {
        accountId: account.id,
        street: 'Av. Corrientes',
        number: '100',
        city: 'CABA',
        province: 'Buenos Aires',
        postalCode: '1000',
      },
    });
    await h.db.account.update({ where: { id: account.id }, data: { googleId: `google-${account.id}` } });
    const login = await h.post('/auth/login', { email: registration.email, password: registration.password });
    const cookie = cookiePair(login, 'access_token');
    const removed = await fetch(`${h.base}/me`, { method: 'DELETE', headers: { cookie, 'x-correlation-id': 'test' } });
    expect(removed.status).toBe(200);
    expect(isCleared(removed, 'access_token')).toBe(true);
    expect(isCleared(removed, 'refresh_token')).toBe(true);
    const anonymized = await h.db.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(anonymized).toMatchObject({ firstName: null, lastName: null, email: null, passwordHash: null, phone: null, dni: null, birthDate: null, googleId: null, isActive: false });
    expect(await h.db.refreshToken.count({ where: { accountId: account.id, revokedAt: null } })).toBe(0);
    expect(await h.db.address.findUnique({ where: { id: address.id } })).toBeNull();
    expect(await h.db.preference.findUnique({ where: { accountId: account.id } })).toBeNull();
    expect(await h.db.address.findUnique({ where: { id: otherAddress.id } })).not.toBeNull();
    expect(await h.db.preference.findUnique({ where: { accountId: other.account.id } })).not.toBeNull();

    for (const [method, path, body] of [
      ['GET', '/me/addresses', undefined],
      ['POST', '/me/addresses', { street: 'Calle', number: '1', city: 'CABA', province: 'Buenos Aires', postalCode: '1000' }],
      ['PATCH', `/me/addresses/${address.id}`, { city: 'CABA' }],
      ['DELETE', `/me/addresses/${address.id}`, undefined],
      ['GET', '/me/preferences', undefined],
      ['PATCH', '/me/preferences', { newsletter: true }],
    ] as const) {
      const response = await fetch(`${h.base}${path}`, { method, headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: 'UNAUTHORIZED', correlationId: 'test' });
    }
    expect(await h.db.address.count({ where: { accountId: account.id } })).toBe(0);
    expect(await h.db.preference.count({ where: { accountId: account.id } })).toBe(0);

    const repeated = await fetch(`${h.base}/me`, { method: 'DELETE', headers: { cookie, 'x-correlation-id': 'test' } });
    expect(repeated.status).toBe(401);
    expect(await repeated.json()).toMatchObject({ code: 'UNAUTHORIZED', correlationId: 'test' });
  });

  it('un cambio de email pedido antes del borrado no se puede confirmar después', async () => {
    const { registration, account } = await verifiedAccount(h, 'me-delete-otp');
    const login = await h.post('/auth/login', { email: registration.email, password: registration.password });
    const cookie = cookiePair(login, 'access_token');
    const newEmail = uniqueEmail('me-delete-new');
    const requested = await fetch(`${h.base}/me/email`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: JSON.stringify({ newEmail }) });
    expect(requested.status).toBe(200);
    const event = (await h.events()).find((item) => item.event === 'account.email_verification_requested' && item.accountId === account.id && item.email === newEmail);
    expect(event?.token).toBeTruthy();

    const removed = await fetch(`${h.base}/me`, { method: 'DELETE', headers: { cookie, 'x-correlation-id': 'test' } });
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ message: 'Cuenta anonimizada' });
    expect(await h.db.oneTimeToken.count({ where: { accountId: account.id, usedAt: null } })).toBe(0);

    const verify = await h.post('/auth/verify-email', { token: event!.token });
    expect(verify.status).toBe(400);
    expect(await verify.json()).toMatchObject({ code: 'TOKEN_EXPIRED' });
    expect(await h.db.account.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({ email: null, isActive: false });
    expect(await h.db.account.count({ where: { email: newEmail } })).toBe(0);
  });

  it('verify-email rechaza un token vigente de una cuenta inactiva', async () => {
    const { registration, account } = await verifiedAccount(h, 'me-inactive-otp');
    const login = await h.post('/auth/login', { email: registration.email, password: registration.password });
    const cookie = cookiePair(login, 'access_token');
    const newEmail = uniqueEmail('me-inactive-new');
    await fetch(`${h.base}/me/email`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: JSON.stringify({ newEmail }) });
    const event = (await h.events()).find((item) => item.event === 'account.email_verification_requested' && item.accountId === account.id && item.email === newEmail);
    await h.db.account.update({ where: { id: account.id }, data: { isActive: false } });

    const verify = await h.post('/auth/verify-email', { token: event!.token });
    expect(verify.status).toBe(400);
    expect(await verify.json()).toMatchObject({ code: 'TOKEN_INVALID' });
    expect((await h.db.account.findUniqueOrThrow({ where: { id: account.id } })).email).toBe(registration.email);
    expect(await h.db.oneTimeToken.count({ where: { accountId: account.id, type: 'EMAIL_CHANGE', usedAt: null } })).toBe(1);
  });
});
