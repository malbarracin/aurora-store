import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from '../../auth/__tests__/harness';
import type { Harness } from '../../auth/__tests__/session-helpers';
import { cookiePair, uniqueEmail, verifiedAccount } from '../../auth/__tests__/session-helpers';

describe('límite de pedidos en /me/password y /me/email', () => {
  let h: Harness;
  let cookie: string;
  beforeAll(async () => {
    h = await startHarness();
    const { registration } = await verifiedAccount(h, 'me-rate');
    cookie = cookiePair(await h.post('/auth/login', { email: registration.email, password: registration.password }), 'access_token');
  }, 120_000);
  afterAll(async () => { await h.close(); }, 120_000);

  const send = (path: string, body: unknown) => fetch(`${h.base}${path}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-correlation-id': 'test' }, body: JSON.stringify(body) });

  it('seguridad: el sexto intento de contraseña actual en un minuto responde 429', async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await send('/me/password', { currentPassword: `incorrecta-${attempt}`, newPassword: 'Nueva!clave2026-rio' });
      expect(response.status).toBe(401);
    }
    const blocked = await send('/me/password', { currentPassword: 'incorrecta-6', newPassword: 'Nueva!clave2026-rio' });
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS', correlationId: 'test' });
  });

  it('seguridad: el sexto pedido de cambio de email en un minuto responde 429', async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await send('/me/email', { newEmail: uniqueEmail(`me-rate-${attempt}`) })).status).toBe(200);
    }
    const blocked = await send('/me/email', { newEmail: uniqueEmail('me-rate-6') });
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS', correlationId: 'test' });
  });
});
