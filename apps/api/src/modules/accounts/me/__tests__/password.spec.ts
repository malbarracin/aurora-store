import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../../auth/__tests__/harness';
import type { Harness } from '../../auth/__tests__/session-helpers';
import { cookiePair, verifiedAccount } from '../../auth/__tests__/session-helpers';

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
});
