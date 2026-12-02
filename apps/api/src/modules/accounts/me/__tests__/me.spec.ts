import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../../auth/__tests__/harness';
import type { Harness } from '../../auth/__tests__/session-helpers';
import { cookiePair, verifiedAccount } from '../../auth/__tests__/session-helpers';

type OpenApiDocument = { paths: Record<string, { get?: { responses?: Record<string, unknown> } } | undefined> };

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

  it('CA-7.1: no devuelve datos de otra cuenta', async () => {
    const first = await verifiedAccount(h, 'me-other-a');
    const second = await verifiedAccount(h, 'me-other-b');
    const cookie = await login(first.registration.email, first.registration.password);
    const response = await fetch(`${h.base}/me`, { headers: { cookie, 'x-correlation-id': 'test' } });
    expect(response.status).toBe(200);
    const raw = JSON.stringify(await response.json());
    expect(raw).toContain(first.registration.email);
    expect(raw).toContain(first.account.id);
    expect(raw).not.toContain(second.registration.email);
    expect(raw).not.toContain(second.account.id);
  });

  it('CA-7.3: rechaza un birthDate de menor de 13 años', async () => {
    const { registration } = await verifiedAccount(h, 'me-minor');
    const cookie = await login(registration.email, registration.password);
    const response = await fetch(`${h.base}/me`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: JSON.stringify({ birthDate: '2020-01-01' }) });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('CA-7.2: PATCH con payload vacío responde 200 sin cambios', async () => {
    const { registration } = await verifiedAccount(h, 'me-empty-patch');
    const cookie = await login(registration.email, registration.password);
    const response = await fetch(`${h.base}/me`, { method: 'PATCH', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: '{}' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ email: registration.email, firstName: 'Ana' });
  });

  it('CA-7.4: sin cookie responde 401', async () => {
    for (const path of ['/me', '/me/password', '/me/email', '/me/addresses', '/me/preferences']) {
      const response = await fetch(`${h.base}${path}`, { method: path === '/me' || path.endsWith('addresses') || path.endsWith('preferences') ? 'GET' : 'POST', headers: { 'content-type': 'application/json' } });
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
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
    const staleGet = await fetch(`${h.base}/me`, { headers: { cookie, 'x-correlation-id': 'test' } });
    expect(staleGet.status).toBe(401);
    expect(await staleGet.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('CA-14: las rutas /me están incluidas en OpenAPI', () => {
    expect(h.openapi.paths['/me']).toBeTruthy();
    expect(h.openapi.paths['/me']?.get).toBeTruthy();
    expect(h.openapi.paths['/me']?.patch).toBeTruthy();
    expect(h.openapi.paths['/me']?.delete).toBeTruthy();
    expect(h.openapi.paths['/me/password']?.post).toBeTruthy();
    expect(h.openapi.paths['/me/email']?.post).toBeTruthy();
    expect(h.openapi.paths['/me/addresses']?.get).toBeTruthy();
    expect(h.openapi.paths['/me/addresses']?.post).toBeTruthy();
    expect(h.openapi.paths['/me/addresses/{id}']?.patch).toBeTruthy();
    expect(h.openapi.paths['/me/addresses/{id}']?.delete).toBeTruthy();
    expect(h.openapi.paths['/me/preferences']?.get).toBeTruthy();
    expect(h.openapi.paths['/me/preferences']?.patch).toBeTruthy();
  });

  it('CA-14: el 200 de GET /me declara content.schema en el documento versionado', () => {
    const okSchema = (document: OpenApiDocument): unknown => {
      const response = document.paths['/me']?.get?.responses?.['200'] as { content?: Record<string, { schema?: unknown }> } | undefined;
      return response?.content?.['application/json']?.schema;
    };
    expect(okSchema(h.openapi as unknown as OpenApiDocument)).toBeTruthy();
    const versioned = JSON.parse(readFileSync(resolve(process.cwd(), 'openapi.json'), 'utf8')) as OpenApiDocument;
    expect(okSchema(versioned)).toBeTruthy();
  });
});
