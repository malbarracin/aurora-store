import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PricingClient } from './pricing.client';

describe('PricingClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('CA-3.3 returns price_final null for every product when E4_API_URL is empty', async () => {
    const config = {
      get: () => '',
    } as unknown as ConfigService;
    const client = new PricingClient(config);

    const prices = await client.getFinalPrices(['p1', 'p2']);

    expect(prices.get('p1')).toBeNull();
    expect(prices.get('p2')).toBeNull();
  });

  it('CA-3.3 returns price_final null with graceful degradation when E4 throws', async () => {
    const config = {
      get: () => 'http://localhost:4100',
    } as unknown as ConfigService;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('E4 down')),
    );
    const client = new PricingClient(config);

    const prices = await client.getFinalPrices(['p1']);

    expect(prices.get('p1')).toBeNull();
  });

  it('maps price_final from E4 items payload when available', async () => {
    const config = {
      get: () => 'http://localhost:4100',
    } as unknown as ConfigService;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ items: [{ product_id: 'p1', price_final: 999 }] }),
      }),
    );
    const client = new PricingClient(config);

    const prices = await client.getFinalPrices(['p1', 'p2']);

    expect(prices.get('p1')).toBe(999);
    expect(prices.get('p2')).toBeNull();
  });
});
