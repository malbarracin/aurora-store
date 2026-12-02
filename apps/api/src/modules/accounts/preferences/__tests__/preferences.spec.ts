import { PreferencesSchema, type PreferencesDto } from '@aurora/contracts/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, validRegistration } from '../../auth/__tests__/harness';
import { cookiePair, uniqueEmail, type Harness } from '../../auth/__tests__/session-helpers';

type Json = Record<string, unknown>;
type Operation = { requestBody?: unknown; responses: Record<string, unknown> };

const request = (h: Harness, method: string, path: string, options: { cookie?: string; body?: unknown } = {}) =>
  fetch(`${h.base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'test', ...(options.cookie ? { cookie: options.cookie } : {}) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });

async function signIn(h: Harness, prefix: string, newsletter = false) {
  const registration = { ...validRegistration(uniqueEmail(prefix)), newsletter };
  const created = await h.post('/auth/register', registration);
  if (created.status !== 201) throw new Error(`Registro falló: ${created.status}`);
  const token = (await h.events()).find((event) => event.event === 'account.email_verification_requested' && event.email === registration.email)?.token;
  const verified = await h.post('/auth/verify-email', { token });
  if (verified.status !== 200) throw new Error(`Verificación falló: ${verified.status}`);
  const login = await h.post('/auth/login', registration);
  const account = await h.db.account.findUniqueOrThrow({ where: { email: registration.email } });
  return { account, cookie: cookiePair(login, 'access_token') };
}

describe('GET/PATCH /me/preferences', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { if (h) await h.close(); }, 120_000);

  it('CA-12.1: GET /me/preferences responde 200 con las preferencias del cliente', async () => {
    const off = await signIn(h, 'pref-off', false);
    const on = await signIn(h, 'pref-on', true);

    const defaults = await request(h, 'GET', '/me/preferences', { cookie: off.cookie });
    expect(defaults.status).toBe(200);
    expect(await defaults.json()).toEqual({ newsletter: false, defaultSize: null });

    const subscribed = await request(h, 'GET', '/me/preferences', { cookie: on.cookie });
    const body = (await subscribed.json()) as PreferencesDto;
    expect(PreferencesSchema.parse(body)).toEqual(body);
    expect(body.newsletter).toBe(true);
    expect(body.defaultSize).toBeNull();

    const anonymous = await request(h, 'GET', '/me/preferences');
    expect(anonymous.status).toBe(401);
    expect((await anonymous.json() as Json).code).toBe('UNAUTHORIZED');
  });

  it('CA-12.2: PATCH /me/preferences actualiza y el GET posterior refleja los cambios', async () => {
    const a = await signIn(h, 'pref-update');

    const patch = await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: { newsletter: true, defaultSize: 'M' } });
    expect(patch.status).toBe(200);
    expect(await patch.json()).toEqual({ newsletter: true, defaultSize: 'M' });

    const again = await request(h, 'GET', '/me/preferences', { cookie: a.cookie });
    expect(await again.json()).toEqual({ newsletter: true, defaultSize: 'M' });

    const single = await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: { defaultSize: '42' } });
    expect(single.status).toBe(200);
    expect(await single.json()).toEqual({ newsletter: true, defaultSize: '42' });

    const cleared = await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: { defaultSize: null } });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ newsletter: true, defaultSize: null });

    const unchanged = await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: {} });
    expect(unchanged.status).toBe(200);
    expect(await unchanged.json()).toEqual({ newsletter: true, defaultSize: null });

    const stored = await h.db.preference.findUniqueOrThrow({ where: { accountId: a.account.id } });
    expect(stored.newsletter).toBe(true);
    expect(stored.defaultSize).toBeNull();
  });

  it('PATCH /me/preferences rechaza valores fuera del contrato con 422 VALIDATION_ERROR', async () => {
    const a = await signIn(h, 'pref-invalid');

    const badSize = await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: { defaultSize: 'HUGE' } });
    expect(badSize.status).toBe(422);
    const sizeBody = (await badSize.json()) as { code: string; details: Json[] };
    expect(sizeBody.code).toBe('VALIDATION_ERROR');
    expect(sizeBody.details.some((detail) => detail.field === 'defaultSize')).toBe(true);

    const badNewsletter = await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: { newsletter: 'si' } });
    expect(badNewsletter.status).toBe(422);
    expect(((await badNewsletter.json()) as { details: Json[] }).details.some((detail) => detail.field === 'newsletter')).toBe(true);

    for (const size of ['35', '47', 'XXXL', '']) {
      const edge = await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: { defaultSize: size } });
      expect(edge.status).toBe(422);
      expect(((await edge.json()) as { details: Json[] }).details.some((detail) => detail.field === 'defaultSize')).toBe(true);
    }
  });

  it('CA-12.2: defaultSize acepta XS–XXL y calzado 36–46', async () => {
    const a = await signIn(h, 'pref-sizes');
    for (const size of ['XS', 'XXL', '36', '46']) {
      const response = await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: { defaultSize: size } });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ defaultSize: size });
    }
  });

  it('CA-7.4: PATCH /me/preferences sin sesión responde 401 UNAUTHORIZED', async () => {
    const response = await request(h, 'PATCH', '/me/preferences', { body: { newsletter: true } });
    expect(response.status).toBe(401);
    expect((await response.json() as Json).code).toBe('UNAUTHORIZED');
  });

  it('las preferencias del cliente autenticado son las únicas que se tocan', async () => {
    const a = await signIn(h, 'pref-isolated-a');
    const b = await signIn(h, 'pref-isolated-b');

    await request(h, 'PATCH', '/me/preferences', { cookie: a.cookie, body: { newsletter: true, defaultSize: 'L' } });

    const other = await request(h, 'GET', '/me/preferences', { cookie: b.cookie });
    expect(await other.json()).toEqual({ newsletter: false, defaultSize: null });
  });

  it('#12: las rutas de preferencias están en OpenAPI con pedido, respuestas y errores', () => {
    const paths = h.openapi.paths as unknown as Record<string, Record<string, Operation>>;
    expect(Object.keys(paths['/me/preferences'] ?? {}).sort()).toEqual(['get', 'patch']);
    expect(paths['/me/preferences']!.get!.responses).toMatchObject({ '200': {}, '401': {} });
    expect(paths['/me/preferences']!.patch!.requestBody).toBeDefined();
    expect(paths['/me/preferences']!.patch!.responses).toMatchObject({ '200': {}, '401': {}, '422': {} });
  });
});
