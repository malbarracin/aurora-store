import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from './harness';
import type { Harness } from './session-helpers';
import { setCookie, uniqueEmail } from './session-helpers';

describe('OAuth Google', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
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

  it('CA-5.4: callback sin state rechaza la solicitud', async () => {
    const response = await fetch(`${h.base}/auth/google/callback`, { redirect: 'manual' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'OAUTH_STATE_INVALID' });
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

  it('CA-5.2: el servicio crea una cuenta Google nueva verificada y abre sesión', async () => {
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
    const account = await h.db.account.findUniqueOrThrow({ where: { email } });
    expect(account.googleId).toBe(`google-${email}`);
    expect((await h.events()).some((event) => event.event === 'account.registered' && event.accountId === account.id)).toBe(true);
  });

  it('CA-5.3: el servicio inicia sesión para una cuenta existente y emite account.logged_in', async () => {
    const email = uniqueEmail('google-existing');
    await h.auth.googleLogin({ id: `google-before-${email}`, emails: [{ value: email }], _json: { email_verified: true } }, undefined, 'test');
    const account = await h.db.account.findUniqueOrThrow({ where: { email } });
    await h.auth.googleLogin({ id: `google-before-${email}`, emails: [{ value: email }], _json: { email_verified: true } }, undefined, 'test');
    expect((await h.events()).filter((event) => event.event === 'account.logged_in' && event.accountId === account.id).length).toBeGreaterThanOrEqual(1);
  });

  it('OpenAPI documenta las rutas OAuth', () => {
    const paths = h.openapi.paths as Record<string, unknown>;
    expect(paths['/auth/google']).toBeDefined();
    expect(paths['/auth/google/callback']).toBeDefined();
  });
});
