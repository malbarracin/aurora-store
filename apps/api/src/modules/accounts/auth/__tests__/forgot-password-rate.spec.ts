import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness } from './harness';
import type { Harness } from './session-helpers';
import { uniqueEmail } from './session-helpers';

describe('límite de recuperación', () => {
  let h: Harness;
  beforeAll(async () => { h = await startHarness(); }, 120_000);
  afterAll(async () => { await h?.close(); }, 120_000);

  it('CA-6.1: acepta cinco pedidos por IP en 60 segundos y rechaza el sexto', async () => {
    const email = uniqueEmail('forgot-rate');
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await h.post('/auth/forgot-password', { email })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});
