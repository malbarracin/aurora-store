import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from './harness';
import { call, cookiePair, cookieValue, decodeJwt, isCleared, ProbeController, setCookie, signAccess, verifiedAccount } from './session-helpers';
import type { Harness } from './session-helpers';

describe('renovación, cierre de sesión y guard de sesión', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness([ProbeController]); }, 120_000);
  afterAll(async () => { if (h) await h.close(); }, 120_000);

  const login = (registration: { email: string; password: string }) => h.post('/auth/login', { email: registration.email, password: registration.password });
  const refresh = (cookie?: string) => call(h, 'POST', '/auth/refresh', { cookie });
  const active = (accountId: string) => h.db.refreshToken.count({ where: { accountId, revokedAt: null } });

  it('CA-4.1: con refresh_token válido responde 200, rota las dos cookies e invalida el token anterior', async () => {
    const { registration, account } = await verifiedAccount(h, 'refresh-ok');
    const session = await login(registration);
    const response = await refresh(cookiePair(session, 'refresh_token'));
    expect(response.status).toBe(200);
    expect(cookieValue(response, 'refresh_token')).not.toBe(cookieValue(session, 'refresh_token'));
    expect(cookieValue(response, 'access_token')).not.toBe(cookieValue(session, 'access_token'));
    const access = setCookie(response, 'access_token')!;
    const renewed = setCookie(response, 'refresh_token')!;
    for (const header of [access, renewed]) {
      expect(header).toContain('HttpOnly');
      expect(header).toContain('Secure');
      expect(header).toContain('SameSite=Lax');
    }
    expect(access).toContain('Max-Age=900');
    expect(renewed).toContain(`Max-Age=${30 * 24 * 60 * 60}`);
    expect(renewed).toContain('Path=/auth/refresh');
    const tokens = await h.db.refreshToken.findMany({ where: { accountId: account.id }, orderBy: { createdAt: 'asc' } });
    expect(tokens).toHaveLength(2);
    expect(tokens[0]!.revokedAt).not.toBeNull();
    expect(tokens[1]!.revokedAt).toBeNull();
  });

  it('CA-4.1: las cookies renovadas sirven para seguir autenticado y para renovar otra vez', async () => {
    const { registration, account } = await verifiedAccount(h, 'refresh-chain');
    const session = await login(registration);
    const first = await refresh(cookiePair(session, 'refresh_token'));
    const me = await call(h, 'GET', '/probe/me', { cookie: cookiePair(first, 'access_token') });
    expect(me.status).toBe(200);
    expect((await me.json() as { id: string }).id).toBe(account.id);
    const second = await refresh(cookiePair(first, 'refresh_token'));
    expect(second.status).toBe(200);
    expect(await active(account.id)).toBe(1);
  });

  it('CA-4.1: dos renovaciones simultáneas con el mismo token no dejan dos sesiones vivas', async () => {
    const { registration, account } = await verifiedAccount(h, 'refresh-race');
    const cookie = cookiePair(await login(registration), 'refresh_token');
    const results = await Promise.all([refresh(cookie), refresh(cookie)]);
    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    expect(results.filter((r) => r.status === 401).length).toBeGreaterThanOrEqual(1);
    expect(await active(account.id)).toBeLessThanOrEqual(1);
  });

  it('CA-4.2: sin cookie refresh_token responde 401 TOKEN_EXPIRED y borra las cookies', async () => {
    const response = await refresh();
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'TOKEN_EXPIRED', correlationId: 'test' });
    expect(isCleared(response, 'access_token')).toBe(true);
    expect(isCleared(response, 'refresh_token')).toBe(true);
  });

  it('CA-4.2: un refresh_token desconocido responde 401 TOKEN_EXPIRED y borra las cookies', async () => {
    const response = await refresh('refresh_token=4b1f0a52-1c1d-4d0a-9d55-1f2f7d3f9a10');
    expect(response.status).toBe(401);
    expect((await response.json() as { code: string }).code).toBe('TOKEN_EXPIRED');
    expect(isCleared(response, 'refresh_token')).toBe(true);
  });

  it('CA-4.2: un refresh_token vencido responde 401 TOKEN_EXPIRED, borra las cookies y no cierra las otras sesiones', async () => {
    const { registration, account } = await verifiedAccount(h, 'refresh-expired');
    const old = await login(registration);
    await h.db.refreshToken.updateMany({ where: { accountId: account.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });
    const other = await login(registration);
    const response = await refresh(cookiePair(old, 'refresh_token'));
    expect(response.status).toBe(401);
    expect((await response.json() as { code: string }).code).toBe('TOKEN_EXPIRED');
    expect(isCleared(response, 'access_token')).toBe(true);
    expect(isCleared(response, 'refresh_token')).toBe(true);
    expect(setCookie(response, 'refresh_token')).toContain('Path=/auth/refresh');
    expect((await refresh(cookiePair(other, 'refresh_token'))).status).toBe(200);
  });

  it('CA-4.2: un refresh_token ya rotado responde 401 TOKEN_EXPIRED y borra las cookies', async () => {
    const { registration } = await verifiedAccount(h, 'refresh-rotated');
    const session = await login(registration);
    const cookie = cookiePair(session, 'refresh_token');
    expect((await refresh(cookie)).status).toBe(200);
    const reused = await refresh(cookie);
    expect(reused.status).toBe(401);
    expect((await reused.json() as { code: string }).code).toBe('TOKEN_EXPIRED');
    expect(isCleared(reused, 'access_token')).toBe(true);
    expect(isCleared(reused, 'refresh_token')).toBe(true);
  });

  it('CA-4.2 (ADR-0006): reutilizar un refresh_token rotado invalida todos los tokens de la cuenta, también los de otras sesiones', async () => {
    const { registration, account } = await verifiedAccount(h, 'refresh-reuse');
    const stolen = cookiePair(await login(registration), 'refresh_token');
    const otherDevice = cookiePair(await login(registration), 'refresh_token');
    const rotated = await refresh(stolen);
    expect(rotated.status).toBe(200);
    expect(await active(account.id)).toBe(2);
    expect((await refresh(stolen)).status).toBe(401);
    expect(await active(account.id)).toBe(0);
    expect((await refresh(cookiePair(rotated, 'refresh_token'))).status).toBe(401);
    expect((await refresh(otherDevice)).status).toBe(401);
  });

  it('CA-4.2 (ADR-0006): la reutilización en una cuenta no afecta las sesiones de otra', async () => {
    const victim = await verifiedAccount(h, 'refresh-victim');
    const bystander = await verifiedAccount(h, 'refresh-bystander');
    const cookie = cookiePair(await login(victim.registration), 'refresh_token');
    const other = cookiePair(await login(bystander.registration), 'refresh_token');
    await refresh(cookie);
    await refresh(cookie);
    expect(await active(bystander.account.id)).toBe(1);
    expect((await refresh(other)).status).toBe(200);
  });

  it('CA-4.2: el refresh_token de una cuenta desactivada no renueva la sesión', async () => {
    const { registration, account } = await verifiedAccount(h, 'refresh-inactive');
    const cookie = cookiePair(await login(registration), 'refresh_token');
    await h.db.account.update({ where: { id: account.id }, data: { isActive: false } });
    const response = await refresh(cookie);
    expect(response.status).toBe(401);
    expect(await active(account.id)).toBe(0);
  });

  it('CA-4.3: logout invalida solo el refresh_token de la sesión actual, borra las cookies y responde 200', async () => {
    const { registration, account } = await verifiedAccount(h, 'logout-one');
    const current = await login(registration);
    await login(registration);
    const response = await call(h, 'POST', '/auth/logout', { cookie: cookiePair(current, 'access_token') });
    expect(response.status).toBe(200);
    expect(isCleared(response, 'access_token')).toBe(true);
    expect(isCleared(response, 'refresh_token')).toBe(true);
    expect(setCookie(response, 'access_token')).toContain('Path=/;');
    expect(setCookie(response, 'refresh_token')).toContain('Path=/auth/refresh');
    expect(await active(account.id)).toBe(1);
    expect((await refresh(cookiePair(current, 'refresh_token'))).status).toBe(401);
  });

  it('CA-4.3: después de cerrar una sesión, la otra sigue pudiendo renovarse', async () => {
    const { registration } = await verifiedAccount(h, 'logout-keeps');
    const current = await login(registration);
    const other = await login(registration);
    expect((await call(h, 'POST', '/auth/logout', { cookie: cookiePair(current, 'access_token') })).status).toBe(200);
    expect((await refresh(cookiePair(other, 'refresh_token'))).status).toBe(200);
  });

  it('CA-4.3: logout después de renovar cierra la sesión renovada', async () => {
    const { registration, account } = await verifiedAccount(h, 'logout-rotated');
    const session = await login(registration);
    const renewed = await refresh(cookiePair(session, 'refresh_token'));
    expect((await call(h, 'POST', '/auth/logout', { cookie: cookiePair(renewed, 'access_token') })).status).toBe(200);
    expect(await active(account.id)).toBe(0);
    expect((await refresh(cookiePair(renewed, 'refresh_token'))).status).toBe(401);
  });

  it('CA-4.4: logout-all invalida todos los refresh_token del cliente, borra las cookies y responde 200', async () => {
    const { registration, account } = await verifiedAccount(h, 'logout-all');
    const first = await login(registration);
    const second = await login(registration);
    const third = await login(registration);
    const response = await call(h, 'POST', '/auth/logout-all', { cookie: cookiePair(third, 'access_token') });
    expect(response.status).toBe(200);
    expect(isCleared(response, 'access_token')).toBe(true);
    expect(isCleared(response, 'refresh_token')).toBe(true);
    expect(await active(account.id)).toBe(0);
    for (const session of [first, second, third]) expect((await refresh(cookiePair(session, 'refresh_token'))).status).toBe(401);
  });

  it('CA-4.4: logout-all no cierra las sesiones de otro cliente', async () => {
    const mine = await verifiedAccount(h, 'logout-all-mine');
    const theirs = await verifiedAccount(h, 'logout-all-theirs');
    const session = await login(mine.registration);
    const other = await login(theirs.registration);
    await call(h, 'POST', '/auth/logout-all', { cookie: cookiePair(session, 'access_token') });
    expect((await refresh(cookiePair(other, 'refresh_token'))).status).toBe(200);
  });

  it.each(['/auth/logout', '/auth/logout-all'])('CA-4.3 y CA-4.4: %s sin sesión responde 401 UNAUTHORIZED con el error estándar', async (path) => {
    const response = await call(h, 'POST', path);
    expect(response.status).toBe(401);
    const body = await response.json() as Record<string, unknown>;
    expect(body.code).toBe('UNAUTHORIZED');
    expect(typeof body.message).toBe('string');
    expect(body.correlationId).toBe('test');
  });

  it('CA-14.1: una ruta de otro módulo con SessionGuard devuelve 401 sin access_token y pasa con uno válido', async () => {
    const { registration } = await verifiedAccount(h, 'guard');
    const session = await login(registration);
    const denied = await call(h, 'GET', '/probe/me');
    expect(denied.status).toBe(401);
    expect((await denied.json() as { code: string }).code).toBe('UNAUTHORIZED');
    expect((await call(h, 'GET', '/probe/me', { cookie: cookiePair(session, 'access_token') })).status).toBe(200);
  });

  it('CA-14.1: el access_token solo se acepta desde la cookie, no desde la cabecera Authorization', async () => {
    const { registration } = await verifiedAccount(h, 'guard-header');
    const token = cookieValue(await login(registration), 'access_token');
    const response = await fetch(`${h.base}/probe/me`, { headers: { authorization: `Bearer ${token}` } });
    expect(response.status).toBe(401);
  });

  it('CA-14.1: rechaza access_token vencido, firmado con otra clave, sin firma o mal formado', async () => {
    const payload = { sub: 'cuenta', email: 'a@example.com', isEmailVerified: true, sessionId: 'sesion' };
    const unsigned = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url')}.`;
    const tokens = {
      vencido: signAccess(payload, { expiresIn: -60 }),
      'otra clave': signAccess(payload, { secret: 'otra-clave-distinta-de-al-menos-32-caracteres' }),
      'sin firma': unsigned,
      'mal formado': 'no-es-un-jwt',
    };
    for (const [name, token] of Object.entries(tokens)) {
      const response = await call(h, 'GET', '/probe/me', { cookie: `access_token=${token}` });
      expect(response.status, name).toBe(401);
    }
    expect((await call(h, 'GET', '/probe/me', { cookie: `access_token=${signAccess(payload)}` })).status).toBe(200);
  });

  it('CA-14.2: @CurrentClient() entrega id, email e isEmailVerified del cliente autenticado', async () => {
    const { registration, account } = await verifiedAccount(h, 'current-client');
    const session = await login(registration);
    const response = await call(h, 'GET', '/probe/me', { cookie: cookiePair(session, 'access_token') });
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ id: account.id, email: registration.email, isEmailVerified: true });
    expect(body.sessionId).toBe(decodeJwt(cookieValue(session, 'access_token')).sessionId);
    expect(body).not.toHaveProperty('passwordHash');
  });
});
