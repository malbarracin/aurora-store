import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from './harness';
import { call, cookiePair, cookieValue, loggedInEvents, ProbeController, setCookie, UUID_V4, verifiedAccount } from './session-helpers';
import type { Harness } from './session-helpers';

const NINETY_DAYS = 90 * 24 * 60 * 60;

describe('sesión de invitado', () => {
  let h: Harness;
  let redis: Redis;
  beforeAll(async () => { h = await startHarness([ProbeController]); redis = new Redis(h.redisUrl); }, 120_000);
  afterAll(async () => { if (redis) await redis.quit(); if (h) await h.close(); }, 120_000);

  it('CA-13.1: la primera petición sin cookie crea guestId (UUID v4) httpOnly, Secure, SameSite=Lax por 90 días', async () => {
    const response = await call(h, 'GET', '/probe/guest');
    const header = setCookie(response, 'guestId')!;
    expect(header).toBeDefined();
    expect(cookieValue(response, 'guestId')).toMatch(UUID_V4);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=Lax');
    expect(header).toContain('Path=/;');
    expect(header).toContain(`Max-Age=${NINETY_DAYS}`);
  });

  it('CA-13.1: el identificador queda guardado en Redis con TTL de 90 días', async () => {
    const id = cookieValue(await call(h, 'GET', '/probe/guest'), 'guestId');
    expect(await redis.exists(`guest:${id}`)).toBe(1);
    const ttl = await redis.ttl(`guest:${id}`);
    expect(ttl).toBeGreaterThan(NINETY_DAYS - 60);
    expect(ttl).toBeLessThanOrEqual(NINETY_DAYS);
  });

  it('CA-13.1: cada visitante nuevo recibe un identificador distinto', async () => {
    const first = cookieValue(await call(h, 'GET', '/probe/guest'), 'guestId');
    const second = cookieValue(await call(h, 'GET', '/probe/guest'), 'guestId');
    expect(first).not.toBe(second);
  });

  it('CA-13.1: la ruta que atiende la primera petición ya recibe el guestId recién creado', async () => {
    const response = await call(h, 'GET', '/probe/guest');
    const body = await response.json() as { guestId: string | null };
    expect(body.guestId).toBe(cookieValue(response, 'guestId'));
  });

  it('CA-13.1: también se crea en rutas que responden con error', async () => {
    const response = await call(h, 'POST', '/auth/logout');
    expect(response.status).toBe(401);
    expect(setCookie(response, 'guestId')).toBeDefined();
  });

  it('CA-13.2: con cookie guestId existente no se crea otra ni se renueva su TTL', async () => {
    const first = await call(h, 'GET', '/probe/guest');
    const id = cookieValue(first, 'guestId');
    await redis.expire(`guest:${id}`, 1_000);
    const second = await call(h, 'GET', '/probe/guest', { cookie: cookiePair(first, 'guestId') });
    expect(second.status).toBe(200);
    expect(setCookie(second, 'guestId')).toBeUndefined();
    expect(await redis.ttl(`guest:${id}`)).toBeLessThanOrEqual(1_000);
  });

  it('CA-13.2: una cookie guestId que no existe en Redis o no es un UUID se reemplaza por una nueva', async () => {
    for (const forged of [randomUUID(), 'no-es-un-uuid', '*']) {
      const response = await call(h, 'GET', '/probe/guest', { cookie: `guestId=${forged}` });
      const issued = cookieValue(response, 'guestId');
      expect(issued).toMatch(UUID_V4);
      expect(issued).not.toBe(forged);
      expect((await response.json() as { guestId: string | null }).guestId).not.toBe(forged);
    }
  });

  it('CA-13.3: login con cookie guestId activa incluye el guestId en account.logged_in', async () => {
    const { registration, account } = await verifiedAccount(h, 'guest-login');
    const guest = await call(h, 'GET', '/probe/guest');
    const response = await call(h, 'POST', '/auth/login', { cookie: cookiePair(guest, 'guestId'), body: { email: registration.email, password: registration.password } });
    expect(response.status).toBe(200);
    expect(setCookie(response, 'guestId')).toBeUndefined();
    const events = await loggedInEvents(h, account.id);
    expect(events).toHaveLength(1);
    expect(events[0]!.guestId).toBe(cookieValue(guest, 'guestId'));
  });

  it('CA-13.3: login con una cookie guestId falsificada no propaga ese valor en el evento', async () => {
    const { registration, account } = await verifiedAccount(h, 'guest-forged');
    const forged = randomUUID();
    await call(h, 'POST', '/auth/login', { cookie: `guestId=${forged}`, body: { email: registration.email, password: registration.password } });
    const events = await loggedInEvents(h, account.id);
    expect(events).toHaveLength(1);
    expect(events[0]!.guestId).not.toBe(forged);
  });

  it('CA-14.3: GuestIdParam entrega el guestId de la cookie a una ruta de otro módulo', async () => {
    const first = await call(h, 'GET', '/probe/guest');
    const response = await call(h, 'GET', '/probe/guest', { cookie: cookiePair(first, 'guestId') });
    expect(await response.json()).toEqual({ guestId: cookieValue(first, 'guestId') });
  });
});
