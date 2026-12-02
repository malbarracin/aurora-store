import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from './harness';
import type { Harness } from './session-helpers';
import { call, ProbeController, registerAccount, setCookie, uniqueEmail } from './session-helpers';

describe('OAuth Google', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness([ProbeController]); }, 120_000);
  afterAll(async () => { await h?.close(); }, 120_000);

  it('CA-5.1: GET /auth/google responde 302 a accounts.google.com con state', async () => {
    const response = await fetch(`${h.base}/auth/google`, { redirect: 'manual' });
    if (response.status === 500) throw new Error(await response.text());
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toContain('accounts.google.com');
    const location = new URL(response.headers.get('location')!);
    expect(location.searchParams.get('state')).toMatch(/^[a-f0-9]{32}$/);
    expect(setCookie(response, 'google_oauth_state')).toContain('HttpOnly');
  });

  it('callback sin state responde 400 OAUTH_STATE_INVALID y no crea sesión', async () => {
    const response = await fetch(`${h.base}/auth/google/callback`, { redirect: 'manual' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'OAUTH_STATE_INVALID' });
    expect(response.headers.getSetCookie().join(' ')).not.toContain('access_token=');
  });

  it('callback con state inválido responde 400 OAUTH_STATE_INVALID y no crea sesión', async () => {
    const start = await fetch(`${h.base}/auth/google`, { redirect: 'manual' });
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    const response = await fetch(`${h.base}/auth/google/callback?state=deadbeefdeadbeefdeadbeefdeadbeef`, {
      redirect: 'manual',
      headers: { cookie: `google_oauth_state=${state}` },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'OAUTH_STATE_INVALID' });
    expect(response.headers.getSetCookie().join(' ')).not.toContain('access_token=');
  });

  it('CA-5.4: error de Google con state válido redirige sin cookies de sesión', async () => {
    const start = await fetch(`${h.base}/auth/google`, { redirect: 'manual' });
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    const response = await fetch(`${h.base}/auth/google/callback?error=access_denied&state=${state}`, {
      redirect: 'manual', headers: { cookie: `google_oauth_state=${state}` },
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toContain('?error=oauth_failed');
    expect(response.headers.getSetCookie().join(' ')).not.toContain('access_token=');
    expect(response.headers.getSetCookie().join(' ')).not.toContain('refresh_token=');
  });

  it('CA-5.2: cuenta Google nueva queda verificada, emite account.registered y abre sesión usable', async () => {
    const email = uniqueEmail('google-new');
    const result = await h.auth.googleLogin({
      id: `google-${email}`,
      displayName: 'Ana Google',
      name: { givenName: 'Ana', familyName: 'Google' },
      emails: [{ value: email }],
      _json: { email_verified: true },
    }, undefined, 'test');
    expect(result.profile.isEmailVerified).toBe(true);
    expect(result.profile.email).toBe(email);
    expect(result.access).toMatch(/^[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/);
    expect(result.refresh).toMatch(/.+/);
    const account = await h.db.account.findUniqueOrThrow({ where: { email } });
    expect(account.googleId).toBe(`google-${email}`);
    expect(account.isEmailVerified).toBe(true);
    expect(await h.db.refreshToken.count({ where: { accountId: account.id, revokedAt: null } })).toBe(1);
    expect((await h.events()).some((event) => event.event === 'account.registered' && event.accountId === account.id)).toBe(true);
    const me = await call(h, 'GET', '/probe/me', { cookie: `access_token=${result.access}` });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ id: account.id, email, isEmailVerified: true });
  });

  it('CA-5.3: cuenta existente inicia sesión, emite account.logged_in y entrega sesión usable', async () => {
    const email = uniqueEmail('google-existing');
    await h.auth.googleLogin({ id: `google-before-${email}`, emails: [{ value: email }], _json: { email_verified: true } }, undefined, 'test');
    const account = await h.db.account.findUniqueOrThrow({ where: { email } });
    const second = await h.auth.googleLogin({ id: `google-before-${email}`, emails: [{ value: email }], _json: { email_verified: true } }, undefined, 'test');
    expect((await h.events()).filter((event) => event.event === 'account.logged_in' && event.accountId === account.id).length).toBeGreaterThanOrEqual(1);
    expect(await h.db.refreshToken.count({ where: { accountId: account.id, revokedAt: null } })).toBe(2);
    const me = await call(h, 'GET', '/probe/me', { cookie: `access_token=${second.access}` });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ id: account.id, email });
  });

  it('CA-5.3: vincular Google invalida credenciales y enlaces de una cuenta sin verificar', async () => {
    const { registration, account } = await registerAccount(h, 'google-unverified');
    await h.db.refreshToken.create({ data: {
      accountId: account.id, sessionId: `old-${account.id}`, tokenHash: `old-${account.id}`,
      expiresAt: new Date(Date.now() + 60_000),
    } });
    await h.auth.googleLogin({ id: `google-${account.id}`, emails: [{ value: registration.email }], _json: { email_verified: true } }, undefined, 'test');
    const updated = await h.db.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(updated.passwordHash).toBeNull();
    expect(updated.isEmailVerified).toBe(true);
    expect(await h.db.oneTimeToken.count({ where: { accountId: account.id, usedAt: null } })).toBe(0);
    expect(await h.db.refreshToken.count({ where: { accountId: account.id, tokenHash: `old-${account.id}`, revokedAt: null } })).toBe(0);
    const login = await h.post('/auth/login', { email: registration.email, password: registration.password });
    expect(login.status).toBe(401);
  });

  it('OpenAPI documenta las rutas OAuth', () => {
    const paths = h.openapi.paths as Record<string, unknown>;
    expect(paths['/auth/google']).toBeDefined();
    expect(paths['/auth/google/callback']).toBeDefined();
  });
});
