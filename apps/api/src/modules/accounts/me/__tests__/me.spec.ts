import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../../auth/__tests__/harness';
import type { Harness } from '../../auth/__tests__/session-helpers';
import { cookiePair, verifiedAccount } from '../../auth/__tests__/session-helpers';

describe('GET/PATCH /me', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { await h.close(); }, 120_000);

  const login = async (email: string, password: string) => {
    const response = await h.post('/auth/login', { email, password });
    return cookiePair(response, 'access_token');
  };

  it('CA-7.1: devuelve solo el perfil del cliente autenticado', async () => {
    const { registration } = await verifiedAccount(h, 'me-get');
    const cookie = await login(registration.email, registration.password);
    const response = await fetch(`${h.base}/me`, { headers: { cookie, 'x-correlation-id': 'test' } });
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, unknown>;
    expect(body).toMatchObject({ firstName: 'Ana', lastName: 'Paz', email: registration.email, isEmailVerified: true });
    expect(JSON.stringify(body)).not.toContain('passwordHash');
  });

  it('CA-7.2/7.3: actualiza datos válidos y rechaza datos inválidos', async () => {
    const { registration } = await verifiedAccount(h, 'me-patch');
    const cookie = await login(registration.email, registration.password);
    const valid = await fetch(`${h.base}/me`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: JSON.stringify({ dni: '12345678', phone: '+5491112345678', birthDate: '2000-01-01' }) });
    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({ dni: '12345678', phone: '+5491112345678', birthDate: '2000-01-01' });
    const invalid = await fetch(`${h.base}/me`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: JSON.stringify({ dni: 'abc', phone: '123', birthDate: '2018-02-30' }) });
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('CA-7.4: sin cookie responde 401', async () => {
    for (const path of ['/me', '/me/password', '/me/email']) {
      const response = await fetch(`${h.base}${path}`, { method: path === '/me' ? 'GET' : 'POST', headers: { 'content-type': 'application/json' } });
      expect(response.status).toBe(401);
    }
  });

  it('rechaza PATCH con un access token obsoleto después de anonimizar', async () => {
    const { registration } = await verifiedAccount(h, 'me-stale-patch');
    const cookie = await login(registration.email, registration.password);
    const removed = await fetch(`${h.base}/me`, { method: 'DELETE', headers: { cookie, 'x-correlation-id': 'test' } });
    expect(removed.status).toBe(200);
    const stale = await fetch(`${h.base}/me`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: JSON.stringify({ firstName: 'Cambio' }) });
    expect(stale.status).toBe(401);
    expect(await stale.json()).toMatchObject({ code: 'UNAUTHORIZED', correlationId: 'test' });
  });

  it('CA-14: las rutas /me están incluidas en OpenAPI', () => {
    expect(h.openapi.paths['/me']).toBeTruthy();
    expect(h.openapi.paths['/me']?.get).toBeTruthy();
    expect(h.openapi.paths['/me']?.patch).toBeTruthy();
    expect(h.openapi.paths['/me']?.delete).toBeTruthy();
    expect(h.openapi.paths['/me/password']?.post).toBeTruthy();
    expect(h.openapi.paths['/me/email']?.post).toBeTruthy();
  });
});
