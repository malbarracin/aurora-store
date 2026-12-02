import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from './harness';

describe('límites por IP de registro y reenvío', () => {
  let h: Awaited<ReturnType<typeof startHarness>>;
  beforeAll(async () => {
    process.env.THROTTLE_REGISTER_LIMIT = '10';
    process.env.THROTTLE_TTL = '60';
    h = await startHarness();
  });
  afterAll(async () => { await h?.close(); });

  it('el reenvío acepta cinco pedidos y rechaza el sexto con 429 en el formato de error estándar', async () => {
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let index = 0; index < 6; index += 1) {
      last = await h.post('/auth/verify-email/resend', { email: `${randomUUID()}@example.com` });
      statuses.push(last.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    expect(await last!.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS', message: expect.any(String), correlationId: 'test' });
  });

  it('el registro acepta diez pedidos por IP en la ventana y rechaza el undécimo con 429 (RN-14)', async () => {
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let index = 0; index < 11; index += 1) {
      last = await h.post('/auth/register', {});
      statuses.push(last.status);
    }
    expect(statuses.slice(0, 10).every((status) => status === 422)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(await last!.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  });

  it('el límite del reenvío no consume el de la verificación', async () => {
    const response = await h.post('/auth/verify-email', { token: randomUUID() });
    expect(response.status).toBe(400);
  });
});
