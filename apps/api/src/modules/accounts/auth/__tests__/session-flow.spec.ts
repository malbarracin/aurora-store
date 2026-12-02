import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, validRegistration } from './harness';

describe('CA-3 y CA-4 sesión con PostgreSQL y Redis reales', () => {
  let harness: Awaited<ReturnType<typeof startHarness>>;

  beforeAll(async () => { harness = await startHarness(); }, 120_000);
  afterAll(async () => { await harness?.close(); });

  const cookiePairs = (response: Response) =>
    (response.headers.get('set-cookie') || '')
      .split(/,(?=[^;]+=)/)
      .map((item) => item.split(';')[0]!)
      .filter(Boolean);

  it('CA-3.1 a CA-4.4 completa login, refresh, logout y bloqueo', async () => {
    const email = `${randomUUID()}@example.com`;
    expect((await harness.post('/auth/register', validRegistration(email))).status).toBe(201);
    const verification = (await harness.events()).find((event) => event.event === 'account.email_verification_requested');
    expect(verification?.token).toBeTruthy();
    expect((await harness.post('/auth/verify-email', { token: verification!.token })).status).toBe(200);

    const login = await harness.post('/auth/login', { email, password: validRegistration(email).password });
    expect(login.status).toBe(200);
    const cookies = cookiePairs(login);
    const access = cookies.find((cookie) => cookie.startsWith('access_token='));
    const refresh = cookies.find((cookie) => cookie.startsWith('refresh_token='));
    expect(access).toBeTruthy();
    expect(refresh).toBeTruthy();
    expect(login.headers.get('set-cookie')).toContain('SameSite=Lax');

    const oldRefresh = refresh!;
    const refreshResponse = await fetch(`${login.url.slice(0, login.url.indexOf('/auth/login'))}/auth/refresh`, {
      method: 'POST',
      headers: { cookie: `${oldRefresh}; guestId=${randomUUID()}`, 'x-correlation-id': 'session-test' },
    });
    expect(refreshResponse.status).toBe(200);
    const rotated = cookiePairs(refreshResponse).find((cookie) => cookie.startsWith('refresh_token='));
    expect(rotated).toBeTruthy();

    const reused = await fetch(`${login.url.slice(0, login.url.indexOf('/auth/login'))}/auth/refresh`, {
      method: 'POST',
      headers: { cookie: oldRefresh, 'x-correlation-id': 'reuse-test' },
    });
    expect(reused.status).toBe(401);
    expect((await reused.json() as { code: string }).code).toBe('TOKEN_EXPIRED');

    const logout = await fetch(`${login.url.slice(0, login.url.indexOf('/auth/login'))}/auth/logout`, {
      method: 'POST',
      headers: { cookie: `${access}; ${rotated}`, 'x-correlation-id': 'logout-test' },
    });
    expect(logout.status).toBe(200);

    const lockedEmail = `${randomUUID()}@example.com`;
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const response = await harness.post('/auth/login', { email: lockedEmail, password: 'incorrecta-incorrecta' });
      if (attempt < 6) expect(response.status).toBe(401);
      if (attempt === 6) expect(response.status).toBe(429);
    }
  }, 120_000);
});
