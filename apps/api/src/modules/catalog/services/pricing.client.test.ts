import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PricingClient } from './pricing.client';

describe('PricingClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('CA-3.3 returns null when E4_API_URL is empty', async () => {
    const config = {
      get: () => '',
    } as unknown as ConfigService;
    const client = new PricingClient(config);
    await expect(client.getPriceFinal('prod-1')).resolves.toBeNull();
  });

  it('CA-3.3 returns null when E4 fetch fails (graceful degradation)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('E4 down')),
    );
    const config = {
      get: () => 'http://e4.local',
    } as unknown as ConfigService;
    const client = new PricingClient(config);
    await expect(client.getPriceFinal('prod-1')).resolves.toBeNull();
  });

  it('returns price_final when E4 responds ok', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ price_final: 99900 }),
      }),
    );
    const config = {
      get: () => 'http://e4.local/',
    } as unknown as ConfigService;
    const client = new PricingClient(config);
    await expect(client.getPriceFinal('prod-1')).resolves.toBe(99900);
  });

  it('ADR-004 uses 500 ms AbortSignal timeout', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ price_final: 100 }),
      }),
    );
    const config = {
      get: () => 'http://e4.local',
    } as unknown as ConfigService;
    const client = new PricingClient(config);
    await client.getPriceFinal('prod-1');
    expect(timeoutSpy).toHaveBeenCalledWith(500);
    timeoutSpy.mockRestore();
  });
});
