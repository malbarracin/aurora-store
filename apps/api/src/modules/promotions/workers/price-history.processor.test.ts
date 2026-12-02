import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { PriceHistoryProcessor } from './price-history.processor';

describe('PriceHistoryProcessor', () => {
  it('records a changed price and invalidates all product keys', async () => {
    const prisma = {
      product: { findUnique: vi.fn().mockResolvedValue({ id: 'p', price_list: 200, variants: [{ id: 'v' }] }) },
      priceListHistory: { findFirst: vi.fn().mockResolvedValue({ price_list: 100 }), create: vi.fn() },
    };
    const cache = { del: vi.fn() };
    const worker = new PriceHistoryProcessor(prisma as never, cache as never);
    await worker.process({ name: 'promotions.catalog-event', data: { event: 'product.updated', product_id: 'p' } } as Job);
    expect(prisma.priceListHistory.create).toHaveBeenCalledWith({ data: { product_id: 'p', price_list: 200 } });
    expect(cache.del).toHaveBeenCalledWith('pricing:product:p:_');
    expect(cache.del).toHaveBeenCalledWith('pricing:product:p:v');
  });

  it('does not duplicate the latest price on retry', async () => {
    const prisma = {
      product: { findUnique: vi.fn().mockResolvedValue({ id: 'p', price_list: 200, variants: [] }) },
      priceListHistory: { findFirst: vi.fn().mockResolvedValue({ price_list: 200 }), create: vi.fn() },
    };
    const worker = new PriceHistoryProcessor(prisma as never, { del: vi.fn() } as never);
    await worker.process({ name: 'promotions.catalog-event', data: { event: 'product.updated', product_id: 'p' } } as Job);
    expect(prisma.priceListHistory.create).not.toHaveBeenCalled();
  });
});
