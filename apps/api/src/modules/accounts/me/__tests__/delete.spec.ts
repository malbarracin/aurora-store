import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../../auth/__tests__/harness';
import type { Harness } from '../../auth/__tests__/session-helpers';
import { cookiePair, isCleared, verifiedAccount } from '../../auth/__tests__/session-helpers';

describe('DELETE /me', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { await h.close(); }, 120_000);

  it('CA-10.1/10.2: anonimiza, revoca sesiones y limpia cookies', async () => {
    const unauthenticated = await fetch(`${h.base}/me`, { method: 'DELETE', headers: { 'x-correlation-id': 'test' } });
    expect(unauthenticated.status).toBe(401);

    const { registration, account } = await verifiedAccount(h, 'me-delete');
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
    const login = await h.post('/auth/login', { email: registration.email, password: registration.password });
    const cookie = cookiePair(login, 'access_token');
    const removed = await fetch(`${h.base}/me`, { method: 'DELETE', headers: { cookie, 'x-correlation-id': 'test' } });
    expect(removed.status).toBe(200);
    expect(isCleared(removed, 'access_token')).toBe(true);
    expect(isCleared(removed, 'refresh_token')).toBe(true);
    const anonymized = await h.db.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(anonymized).toMatchObject({ firstName: null, lastName: null, email: null, passwordHash: null, phone: null, dni: null, birthDate: null, isActive: false });
    expect(await h.db.refreshToken.count({ where: { accountId: account.id, revokedAt: null } })).toBe(0);
    expect(await h.db.address.findUnique({ where: { id: address.id } })).toMatchObject({ id: address.id, accountId: account.id });

    const repeated = await fetch(`${h.base}/me`, { method: 'DELETE', headers: { cookie, 'x-correlation-id': 'test' } });
    expect(repeated.status).toBe(401);
    expect(await repeated.json()).toMatchObject({ code: 'UNAUTHORIZED', correlationId: 'test' });
  });
});
