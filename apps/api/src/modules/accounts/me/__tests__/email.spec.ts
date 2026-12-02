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
    const event = (await h.events()).find((item) => item.event === 'account.email_verification_requested' && item.accountId === account.id && item.email === newEmail);
    expect(event?.token).toBeTruthy();
    const verify = await h.post('/auth/verify-email', { token: event!.token });
    expect(verify.status).toBe(200);
    expect((await h.db.account.findUniqueOrThrow({ where: { id: account.id } })).email).toBe(newEmail);
  });
});
