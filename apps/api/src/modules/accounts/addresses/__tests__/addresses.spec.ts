import 'reflect-metadata';
import { AddressSchema, type AddressDto } from '@aurora/contracts/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AccountsModule } from '../../accounts.module';
import { SessionGuard, CurrentClient, GuestIdParam } from '../../index';
import { AuthController } from '../../auth/auth.controller';
import { startHarness } from '../../auth/__tests__/harness';
import { cookiePair, verifiedAccount, type Harness } from '../../auth/__tests__/session-helpers';
import { AddressesController } from '../addresses.controller';
import { PreferencesController } from '../../preferences/preferences.controller';

type Json = Record<string, unknown>;
type Operation = { requestBody?: unknown; responses: Record<string, unknown> };

const request = (h: Harness, method: string, path: string, options: { cookie?: string; body?: unknown } = {}) =>
  fetch(`${h.base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-correlation-id': 'test', ...(options.cookie ? { cookie: options.cookie } : {}) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });

async function signIn(h: Harness, prefix: string) {
  const { account, registration } = await verifiedAccount(h, prefix);
  const login = await h.post('/auth/login', registration);
  return { account, cookie: cookiePair(login, 'access_token') };
}

const payload = (overrides: Json = {}) => ({
  street: 'Av. Córdoba',
  number: '1234',
  floor: '5',
  apartment: 'B',
  city: 'Rosario',
  province: 'Santa Fe',
  postalCode: '2000',
  country: 'AR',
  label: 'Casa',
  ...overrides,
});

async function createdAddress(h: Harness, cookie: string, overrides: Json = {}): Promise<AddressDto> {
  const response = await request(h, 'POST', '/me/addresses', { cookie, body: payload(overrides) });
  if (response.status !== 201) throw new Error(`POST /me/addresses falló: ${response.status} ${await response.text()}`);
  return (await response.json()) as AddressDto;
}

describe('GET/POST/PATCH/DELETE /me/addresses', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { if (h) await h.close(); }, 120_000);

  it('CA-11.1: GET /me/addresses responde 200 con la lista vacía del cliente y nunca la de otro', async () => {
    const a = await signIn(h, 'addr-list-a');
    const b = await signIn(h, 'addr-list-b');

    const empty = await request(h, 'GET', '/me/addresses', { cookie: a.cookie });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual([]);

    await createdAddress(h, b.cookie);
    await createdAddress(h, b.cookie, { street: 'Mitre', apartment: 'C' });

    const mine = await request(h, 'GET', '/me/addresses', { cookie: a.cookie });
    expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual([]);

    const theirs = await request(h, 'GET', '/me/addresses', { cookie: b.cookie });
    expect(await theirs.json()).toHaveLength(2);

    const anonymous = await request(h, 'GET', '/me/addresses');
    expect(anonymous.status).toBe(401);
    expect((await anonymous.json() as Json).code).toBe('UNAUTHORIZED');
  });

  it('CA-11.2: POST /me/addresses con datos válidos responde 201 con AddressDto', async () => {
    const a = await signIn(h, 'addr-create');
    const response = await request(h, 'POST', '/me/addresses', { cookie: a.cookie, body: payload() });
    expect(response.status).toBe(201);

    const created = (await response.json()) as AddressDto;
    expect(AddressSchema.parse(created)).toEqual(created);
    expect(created).toMatchObject({
      street: 'Av. Córdoba',
      number: '1234',
      floor: '5',
      apartment: 'B',
      city: 'Rosario',
      province: 'Santa Fe',
      postalCode: '2000',
      country: 'AR',
      label: 'Casa',
      isDefault: false,
    });
    expect(created.id).toBeTruthy();
    expect(Number.isNaN(Date.parse(created.createdAt))).toBe(false);

    const minimal = await request(h, 'POST', '/me/addresses', {
      cookie: a.cookie,
      body: { street: 'Mitre', number: '9', city: 'Rosario', province: 'Santa Fe', postalCode: '2001' },
    });
    expect(minimal.status).toBe(201);
    const minimalBody = (await minimal.json()) as AddressDto;
    expect(minimalBody).toMatchObject({ country: 'AR', isDefault: false });
    expect(AddressSchema.parse(minimalBody)).toEqual(minimalBody);
  });

  it('CA-11.3: PATCH /me/addresses/:id propio responde 200 con los datos actualizados', async () => {
    const a = await signIn(h, 'addr-update');
    const created = await createdAddress(h, a.cookie);

    const response = await request(h, 'PATCH', `/me/addresses/${created.id}`, {
      cookie: a.cookie,
      body: { street: 'San Martín', number: '99', label: 'Trabajo' },
    });
    expect(response.status).toBe(200);

    const updated = (await response.json()) as AddressDto;
    expect(updated).toMatchObject({ id: created.id, street: 'San Martín', number: '99', label: 'Trabajo', city: 'Rosario' });
    expect(AddressSchema.parse(updated)).toEqual(updated);

    const stored = await h.db.address.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.street).toBe('San Martín');
    expect(stored.label).toBe('Trabajo');
  });

  it('CA-11.4: PATCH o DELETE sobre una dirección de otro cliente responde 404', async () => {
    const owner = await signIn(h, 'addr-owner');
    const intruder = await signIn(h, 'addr-intruder');
    const created = await createdAddress(h, owner.cookie);

    const patch = await request(h, 'PATCH', `/me/addresses/${created.id}`, { cookie: intruder.cookie, body: { street: 'Hackeada' } });
    expect(patch.status).toBe(404);
    expect(await patch.json()).toMatchObject({ code: 'NOT_FOUND', message: 'La dirección no existe', correlationId: 'test' });

    const remove = await request(h, 'DELETE', `/me/addresses/${created.id}`, { cookie: intruder.cookie });
    expect(remove.status).toBe(404);
    expect((await remove.json() as Json).code).toBe('NOT_FOUND');

    const stored = await h.db.address.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.street).toBe('Av. Córdoba');

    const ghost = await request(h, 'PATCH', '/me/addresses/no-existe', { cookie: owner.cookie, body: { street: 'x' } });
    expect(ghost.status).toBe(404);
  });

  it('CA-11.5: PATCH con isDefault true deja esa como principal y quita el flag de las demás', async () => {
    const a = await signIn(h, 'addr-default');
    const first = await createdAddress(h, a.cookie);
    const second = await createdAddress(h, a.cookie, { street: 'Uruguay' });

    const promote = await request(h, 'PATCH', `/me/addresses/${second.id}`, { cookie: a.cookie, body: { isDefault: true } });
    expect(promote.status).toBe(200);
    expect(((await promote.json()) as AddressDto).isDefault).toBe(true);

    const rows = await h.db.address.findMany({ where: { accountId: a.account.id } });
    expect(rows.find((row) => row.id === second.id)?.isDefault).toBe(true);
    expect(rows.find((row) => row.id === first.id)?.isDefault).toBe(false);

    const third = await createdAddress(h, a.cookie, { street: 'Cochabamba', isDefault: true });
    expect(third.isDefault).toBe(true);
    const afterCreate = await h.db.address.findMany({ where: { accountId: a.account.id } });
    expect(afterCreate.find((row) => row.id === third.id)?.isDefault).toBe(true);
    expect(afterCreate.find((row) => row.id === second.id)?.isDefault).toBe(false);
  });

  it('CA-11.5: solicitudes simultáneas conservan una sola dirección principal', async () => {
    const a = await signIn(h, 'addr-concurrent');
    const first = await createdAddress(h, a.cookie);
    const second = await createdAddress(h, a.cookie);
    const responses = await Promise.all([first, second].map((address) =>
      request(h, 'PATCH', `/me/addresses/${address.id}`, { cookie: a.cookie, body: { isDefault: true } }),
    ));
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(await h.db.address.count({ where: { accountId: a.account.id, isDefault: true } })).toBe(1);
  });

  it('CA-11.6: DELETE /me/addresses/:id propio responde 200 y la borra para siempre', async () => {
    const a = await signIn(h, 'addr-delete');
    const created = await createdAddress(h, a.cookie);
    const other = await createdAddress(h, a.cookie, { street: 'Pellegrini' });

    const response = await request(h, 'DELETE', `/me/addresses/${created.id}`, { cookie: a.cookie });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: 'Dirección eliminada' });

    const list = await request(h, 'GET', '/me/addresses', { cookie: a.cookie });
    const remaining = (await list.json()) as AddressDto[];
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.id).toBe(other.id);
    expect(await h.db.address.findUnique({ where: { id: created.id } })).toBeNull();

    const again = await request(h, 'DELETE', `/me/addresses/${created.id}`, { cookie: a.cookie });
    expect(again.status).toBe(404);
  });

  it('CA-11.7: POST con datos inválidos responde 422 VALIDATION_ERROR con el campo en details', async () => {
    const a = await signIn(h, 'addr-invalid');

    const missingStreet = await request(h, 'POST', '/me/addresses', { cookie: a.cookie, body: { number: '1', city: 'Rosario', province: 'Santa Fe', postalCode: '2000' } });
    expect(missingStreet.status).toBe(422);
    const missingBody = (await missingStreet.json()) as { code: string; message: string; details: Json[] };
    expect(missingBody).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Datos inválidos' });
    expect(missingBody.details.some((detail) => detail.field === 'street')).toBe(true);

    const badPostalCode = await request(h, 'POST', '/me/addresses', { cookie: a.cookie, body: payload({ postalCode: 'abc' }) });
    expect(badPostalCode.status).toBe(422);
    expect(((await badPostalCode.json()) as { details: Json[] }).details.some((detail) => detail.field === 'postalCode')).toBe(true);

    const badPatch = await request(h, 'PATCH', '/me/addresses/otro-id', { cookie: a.cookie, body: { number: '12345678901' } });
    expect(badPatch.status).toBe(422);
    expect(((await badPatch.json()) as { details: Json[] }).details.some((detail) => detail.field === 'number')).toBe(true);
  });

  it('CA-7.4: POST/PATCH/DELETE /me/addresses sin sesión responden 401 UNAUTHORIZED', async () => {
    const post = await request(h, 'POST', '/me/addresses', { body: payload() });
    expect(post.status).toBe(401);
    expect((await post.json() as Json).code).toBe('UNAUTHORIZED');

    const patch = await request(h, 'PATCH', '/me/addresses/cualquier-id', { body: { street: 'x' } });
    expect(patch.status).toBe(401);
    expect((await patch.json() as Json).code).toBe('UNAUTHORIZED');

    const remove = await request(h, 'DELETE', '/me/addresses/cualquier-id');
    expect(remove.status).toBe(401);
    expect((await remove.json() as Json).code).toBe('UNAUTHORIZED');
  });

  it('borrar la dirección principal no elige otra automáticamente', async () => {
    const a = await signIn(h, 'addr-delete-default');
    const main = await createdAddress(h, a.cookie, { isDefault: true });
    const secondary = await createdAddress(h, a.cookie, { street: 'Pellegrini' });

    const response = await request(h, 'DELETE', `/me/addresses/${main.id}`, { cookie: a.cookie });
    expect(response.status).toBe(200);

    const remaining = await h.db.address.findMany({ where: { accountId: a.account.id } });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.id).toBe(secondary.id);
    expect(remaining[0]!.isDefault).toBe(false);
  });

  it('#10: AccountsModule registra los controladores y exporta SessionGuard, CurrentClient y GuestIdParam', () => {
    const controllers = Reflect.getMetadata('controllers', AccountsModule) as unknown[];
    expect(controllers).toEqual(expect.arrayContaining([AuthController, AddressesController, PreferencesController]));

    const exported = Reflect.getMetadata('exports', AccountsModule) as unknown[];
    expect(exported).toContain(SessionGuard);
    expect(SessionGuard).toBeDefined();
    expect(CurrentClient).toBeDefined();
    expect(GuestIdParam).toBeDefined();
  });

  it('#11: el middleware de invitado sigue respondiendo en /me/addresses sin sesión de invitado', async () => {
    const a = await signIn(h, 'addr-guest');
    const response = await request(h, 'GET', '/me/addresses', { cookie: a.cookie });

    expect(response.status).toBe(200);
    const guest = response.headers.getSetCookie().find((cookie) => cookie.startsWith('guestId='));
    expect(guest).toBeDefined();
    expect(guest).toContain('HttpOnly');
  });

  it('#12: todas las rutas de direcciones y preferencias están en OpenAPI con pedido, respuestas y errores', () => {
    const paths = h.openapi.paths as unknown as Record<string, Record<string, Operation>>;

    expect(Object.keys(paths['/me/addresses'] ?? {}).sort()).toEqual(['get', 'post']);
    expect(paths['/me/addresses']!.get!.responses).toMatchObject({ '200': {}, '401': {} });
    expect(paths['/me/addresses']!.post!.requestBody).toBeDefined();
    expect(paths['/me/addresses']!.post!.responses).toMatchObject({ '201': {}, '401': {}, '422': {} });

    const byId = paths['/me/addresses/{id}']!;
    expect(Object.keys(byId).sort()).toEqual(['delete', 'patch']);
    expect(byId.patch!.requestBody).toBeDefined();
    expect(byId.patch!.responses).toMatchObject({ '200': {}, '401': {}, '404': {}, '422': {} });
    expect(byId.delete!.responses).toMatchObject({ '200': {}, '401': {}, '404': {} });

    expect(Object.keys(paths['/me/preferences'] ?? {}).sort()).toEqual(['get', 'patch']);
    expect(paths['/me/preferences']!.get!.responses).toMatchObject({ '200': {}, '401': {} });
    expect(paths['/me/preferences']!.patch!.requestBody).toBeDefined();
    expect(paths['/me/preferences']!.patch!.responses).toMatchObject({ '200': {}, '401': {}, '422': {} });
  });
});
