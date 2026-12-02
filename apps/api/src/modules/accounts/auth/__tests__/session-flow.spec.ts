import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, validRegistration } from './harness';

describe('CA-3 y CA-4 sesión con PostgreSQL y Redis reales', () => {
  let harness: Awaited<ReturnType<typeof startHarness>>;

  beforeAll(async () => { harness = await startHarness(); }, 120_000);
  afterAll(async () => { await harness?.close(); });

  const setCookieValues = (response: Response): string[] => {
    const headers = response.headers as Headers & { getSetCookie?: () => string[] };
    if (typeof headers.getSetCookie === 'function') return headers.getSetCookie();
    const combined = headers.get('set-cookie');
    return combined ? combined.split(/,(?=[^;]+=)/) : [];
  };
  const cookiePairs = (response: Response) =>
    setCookieValues(response).map((item) => item.split(';')[0]!).filter(Boolean);

  const registerVerified = async (email: string) => {
    expect((await harness.post('/auth/register', validRegistration(email))).status).toBe(201);
    const verification = (await harness.events()).find((event) => event.event === 'account.email_verification_requested' && event.email === email);
    expect(verification?.token).toBeTruthy();
    expect((await harness.post('/auth/verify-email', { token: verification!.token })).status).toBe(200);
  };

  const login = async (email: string) => harness.post('/auth/login', {
    email,
    password: validRegistration(email).password,
  });

  it('CA-3.1 a CA-4.4 completa login, refresh, logout y bloqueo', async () => {
    const email = `${randomUUID()}@example.com`;
    await registerVerified(email);

    const loginResponse = await login(email);
    expect(loginResponse.status).toBe(200);
    const cookies = cookiePairs(loginResponse);
    const access = cookies.find((cookie) => cookie.startsWith('access_token='));
    const refresh = cookies.find((cookie) => cookie.startsWith('refresh_token='));
    expect(access).toBeTruthy();
    expect(refresh).toBeTruthy();
    expect(setCookieValues(loginResponse).filter((cookie) => cookie.startsWith('access_token=') || cookie.startsWith('refresh_token=')))
      .toEqual(expect.arrayContaining([
        expect.stringMatching(/^access_token=.*HttpOnly.*Secure.*SameSite=Lax/i),
        expect.stringMatching(/^refresh_token=.*HttpOnly.*Secure.*SameSite=Lax/i),
      ]));

    const oldRefresh = refresh!;
    const refreshResponse = await fetch(`${loginResponse.url.slice(0, loginResponse.url.indexOf('/auth/login'))}/auth/refresh`, {
      method: 'POST',
      headers: { cookie: `${oldRefresh}; guestId=${randomUUID()}`, 'x-correlation-id': 'session-test' },
    });
    expect(refreshResponse.status).toBe(200);
    expect(await refreshResponse.json()).toEqual({ message: 'Sesión renovada' });
    const rotated = cookiePairs(refreshResponse).find((cookie) => cookie.startsWith('refresh_token='));
    expect(rotated).toBeTruthy();

    const reused = await fetch(`${loginResponse.url.slice(0, loginResponse.url.indexOf('/auth/login'))}/auth/refresh`, {
      method: 'POST',
      headers: { cookie: oldRefresh, 'x-correlation-id': 'reuse-test' },
    });
    expect(reused.status).toBe(401);
    expect((await reused.json() as { code: string }).code).toBe('TOKEN_EXPIRED');

    const logout = await fetch(`${loginResponse.url.slice(0, loginResponse.url.indexOf('/auth/login'))}/auth/logout`, {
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

  it('CA-4.3 /auth/logout debe invalidar el refresh actual aunque no venga por la cookie', async () => {
    const email = `${randomUUID()}@example.com`;
    await registerVerified(email);
    const loginResponse = await login(email);
    expect(loginResponse.status).toBe(200);
    const cookies = cookiePairs(loginResponse);
    const access = cookies.find((cookie) => cookie.startsWith('access_token='));
    const refresh = cookies.find((cookie) => cookie.startsWith('refresh_token='));
    expect(access).toBeTruthy();
    expect(refresh).toBeTruthy();

    const root = loginResponse.url.slice(0, loginResponse.url.indexOf('/auth/login'));
    const logout = await fetch(`${root}/auth/logout`, {
      method: 'POST',
      headers: { cookie: access!, 'x-correlation-id': 'logout-current-test' },
    });
    expect(logout.status).toBe(200);

    const refreshAfterLogout = await fetch(`${root}/auth/refresh`, {
      method: 'POST',
      headers: { cookie: refresh!, 'x-correlation-id': 'refresh-after-logout-test' },
    });
    expect(refreshAfterLogout.status).toBe(401);
  }, 120_000);

  it('CA-4.4 /auth/logout-all invalida los refresh tokens de todas las sesiones', async () => {
    const email = `${randomUUID()}@example.com`;
    await registerVerified(email);

    const firstLogin = await login(email);
    const secondLogin = await login(email);
    expect(firstLogin.status).toBe(200);
    expect(secondLogin.status).toBe(200);

    const firstCookies = cookiePairs(firstLogin);
    const secondCookies = cookiePairs(secondLogin);
    const firstAccess = firstCookies.find((cookie) => cookie.startsWith('access_token='));
    const firstRefresh = firstCookies.find((cookie) => cookie.startsWith('refresh_token='));
    const secondAccess = secondCookies.find((cookie) => cookie.startsWith('access_token='));
    const secondRefresh = secondCookies.find((cookie) => cookie.startsWith('refresh_token='));
    expect(firstAccess).toBeTruthy();
    expect(firstRefresh).toBeTruthy();
    expect(secondAccess).toBeTruthy();
    expect(secondRefresh).toBeTruthy();

    const root = firstLogin.url.slice(0, firstLogin.url.indexOf('/auth/login'));
    const logoutAll = await fetch(`${root}/auth/logout-all`, {
      method: 'POST',
      headers: { cookie: secondAccess!, 'x-correlation-id': 'logout-all-test' },
    });
    expect(logoutAll.status).toBe(200);

    for (const refresh of [firstRefresh!, secondRefresh!]) {
      const response = await fetch(`${root}/auth/refresh`, {
        method: 'POST',
        headers: { cookie: refresh, 'x-correlation-id': 'refresh-after-logout-all-test' },
      });
      expect(response.status).toBe(401);
      expect((await response.json() as { code: string }).code).toBe('TOKEN_EXPIRED');
    }
  }, 120_000);
});
