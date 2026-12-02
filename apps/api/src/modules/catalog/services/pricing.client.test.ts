import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PricingClient } from './pricing.client';

describe('PricingClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('CA-3.3 returns null when E4_API_URL is empty', async () => {
    const config = {
      get: () => '',
    } as unknown as ConfigService;
    const client = new PricingClient(config);
    await expect(client.getPriceFinal('prod-1')).resolves.toBeNull();

    const prices = await client.getFinalPrices(['p1', 'p2']);
    expect(prices.get('p1')).toBeNull();
    expect(prices.get('p2')).toBeNull();
  });

  it('CA-3.3 returns null when E4 fetch fails (graceful degradation)', async () => {
    const config = {
      get: () => 'http://localhost:4100',
    } as unknown as ConfigService;
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('E4 down')));
    const client = new PricingClient(config);

    await expect(client.getPriceFinal('prod-1')).resolves.toBeNull();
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

  it('maps price_final from E4 prices record payload in one batch request', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ prices: { p1: 111, p2: 222 } }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const config = {
      get: () => 'http://localhost:4100',
    } as unknown as ConfigService;
    const client = new PricingClient(config);

    const prices = await client.getFinalPrices(['p1', 'p2']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(calledUrl).toContain('product_ids=p1%2Cp2');
    expect(prices.get('p1')).toBe(111);
    expect(prices.get('p2')).toBe(222);
  });

  it('returns price_final when E4 responds ok for a single product', async () => {
    const config = {
      get: () => 'http://e4.local/',
    } as unknown as ConfigService;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ price_final: 99900 }),
      }),
    );
    const client = new PricingClient(config);
    await expect(client.getPriceFinal('prod-1')).resolves.toBe(99900);
  });

  it('ADR-004 uses 500 ms AbortSignal timeout', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ items: [{ product_id: 'prod-1', price_final: 100 }] }),
      }),
    );
    const config = {
      get: () => 'http://e4.local',
    } as unknown as ConfigService;
    const client = new PricingClient(config);
    await client.getPriceFinal('prod-1');
    expect(timeoutSpy).toHaveBeenCalledWith(500);
  });
});
