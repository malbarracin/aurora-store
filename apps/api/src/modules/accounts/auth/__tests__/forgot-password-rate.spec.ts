import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from './harness';
import type { Harness } from './session-helpers';
import { uniqueEmail } from './session-helpers';

describe('límite de recuperación', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { await h?.close(); }, 120_000);

  it('forgot-password: cinco pedidos por IP en 60 s pasan y el sexto responde 429 RATE_LIMIT_EXCEEDED', async () => {
    const email = uniqueEmail('forgot-rate');
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const response = await h.post('/auth/forgot-password', { email });
      statuses.push(response.status);
      if (i === 5) expect(await response.json()).toMatchObject({ code: 'RATE_LIMIT_EXCEEDED', correlationId: 'test' });
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

