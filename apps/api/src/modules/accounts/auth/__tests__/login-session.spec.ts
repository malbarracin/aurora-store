import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, validRegistration } from './harness';
import Redis from 'ioredis';
import { CurrentClient, GuestIdParam, SessionGuard } from '../../index';

describe('inicio de sesión y renovación', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { if (h) await h.close(); }, 120_000);

  it('CA-14.1 a CA-14.3: exporta guard y decoradores', () => {
    expect(SessionGuard).toBeDefined();
    expect(CurrentClient).toBeDefined();
    expect(GuestIdParam).toBeDefined();
  });

  it('CA-3.1 a CA-4.4 y CA-13: registro, acceso, rotación y cierre', async () => {
    const registration = validRegistration(`login-${Date.now()}@example.com`);
    expect((await h.post('/auth/register', registration)).status).toBe(201);
    const unverified = await h.post('/auth/login', registration);
    expect(unverified.status).toBe(403);
    expect((await unverified.json()).code).toBe('EMAIL_NOT_VERIFIED');
    const token = (await h.events()).find((e) => e.event === 'account.email_verification_requested')?.token;
    expect((await h.post('/auth/verify-email', { token })).status).toBe(200);
    const login = await h.post('/auth/login', registration);
    expect(login.status).toBe(200);
    expect((await login.json()).email).toBe(registration.email);
    const cookies = login.headers.getSetCookie();
    expect(cookies.some((c) => c.startsWith('guestId=') && c.includes('HttpOnly') && c.includes('Secure') && c.includes('SameSite=Lax'))).toBe(true);
    const guest = cookies.find((c) => c.startsWith('guestId='))!.split(';')[0]!;
    const again = await fetch(`${h.base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: guest }, body: JSON.stringify(registration) });
    expect(again.status).toBe(200);
    expect(again.headers.getSetCookie().some((c) => c.startsWith('guestId='))).toBe(false);
    const jobs = await h.queue.getJobs(['waiting', 'delayed']);
    expect(jobs.some((job) => job.name === 'account.logged_in' && job.data.guestId === guest.slice('guestId='.length))).toBe(true);
    const refresh = cookies.find((c) => c.startsWith('refresh_token='))!.split(';')[0];
    expect(cookies.find((c) => c.startsWith('access_token='))).toMatch(/HttpOnly.*Secure.*SameSite=Lax/);
    const response = await fetch(`${h.base}/auth/refresh`, { method: 'POST', headers: { cookie: refresh! } });
    expect(response.status).toBe(200);
    const rotated = response.headers.getSetCookie().find((c) => c.startsWith('refresh_token='))!.split(';')[0];
    expect(rotated).not.toBe(refresh);
    const reused = await fetch(`${h.base}/auth/refresh`, { method: 'POST', headers: { cookie: refresh! } });
    expect(reused.status).toBe(401);
    expect((await reused.json()).code).toBe('TOKEN_EXPIRED');
    expect(reused.headers.getSetCookie().find((c) => c.startsWith('refresh_token='))).toContain('Expires=Thu, 01 Jan 1970');
    expect((await fetch(`${h.base}/auth/refresh`, { method: 'POST', headers: { cookie: rotated! } })).status).toBe(401);
    const expiredLogin = await h.post('/auth/login', registration);
    const expiredCookie = expiredLogin.headers.getSetCookie().find((c) => c.startsWith('refresh_token='))!.split(';')[0]!;
    const account = await h.db.account.findUniqueOrThrow({ where: { email: registration.email } });
    await h.db.refreshToken.updateMany({ where: { accountId: account.id, revokedAt: null }, data: { expiresAt: new Date(0) } });
    expect((await fetch(`${h.base}/auth/refresh`, { method: 'POST', headers: { cookie: expiredCookie } })).status).toBe(401);
  }, 120_000);

  it('CA-3.3 a CA-3.6: cinco fallos bloquean el sexto intento hasta expirar', async () => {
    const registration = validRegistration(`locked-${Date.now()}@example.com`);
    await h.post('/auth/register', registration);
    for (let i = 0; i < 5; i++) expect((await h.post('/auth/login', { ...registration, password: 'incorrecta' })).status).toBe(401);
    const locked = await h.post('/auth/login', registration);
    expect(locked.status).toBe(429);
    expect((await locked.json()).code).toBe('ACCOUNT_LOCKED');
    expect((await h.post('/auth/login', registration)).status).toBe(429);
    const redis = new Redis(h.redisUrl);
    expect(await redis.ttl(`login:fail:${registration.email}`)).toBeGreaterThan(0);
    await redis.expire(`login:fail:${registration.email}`, 1);
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await redis.quit();
    const token = (await h.events()).find((e) => e.event === 'account.email_verification_requested' && e.email === registration.email)?.token;
    await h.post('/auth/verify-email', { token });
    expect((await h.post('/auth/login', registration)).status).toBe(200);
  }, 120_000);

  it('CA-4.3 y CA-4.4: cierre de sesión actual y de todas las sesiones', async () => {
    const registration = validRegistration(`logout-${Date.now()}@example.com`);
    await h.post('/auth/register', registration);
    const token = (await h.events()).find((e) => e.event === 'account.email_verification_requested' && e.email === registration.email)?.token;
    await h.post('/auth/verify-email', { token });
    const first = await h.post('/auth/login', registration);
    const second = await h.post('/auth/login', registration);
    const cookie = (response: Response, name: string) => response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))!.split(';')[0]!;
    const logout = await fetch(`${h.base}/auth/logout`, { method: 'POST', headers: { cookie: cookie(first, 'access_token') } });
    expect(logout.status).toBe(200);
    expect(logout.headers.getSetCookie().find((c) => c.startsWith('access_token='))).toContain('Expires=Thu, 01 Jan 1970');
    expect(logout.headers.getSetCookie().find((c) => c.startsWith('refresh_token='))).toContain('Expires=Thu, 01 Jan 1970');
    expect((await fetch(`${h.base}/auth/refresh`, { method: 'POST', headers: { cookie: cookie(first, 'refresh_token') } })).status).toBe(401);
    const third = await h.post('/auth/login', registration);
    expect((await fetch(`${h.base}/auth/logout-all`, { method: 'POST', headers: { cookie: cookie(third, 'access_token') } })).status).toBe(200);
    expect((await fetch(`${h.base}/auth/refresh`, { method: 'POST', headers: { cookie: cookie(second, 'refresh_token') } })).status).toBe(401);
  }, 120_000);
});
