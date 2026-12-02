import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { EventsProcessor, type CatalogEventJobData } from './events.processor';

describe('EventsProcessor', () => {
  it('forwards product updates to promotions with retries', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const processor = new EventsProcessor({ add } as never);
    const data: CatalogEventJobData = { event: 'product.updated', product_id: 'p', status: 'published', updated_at: '2026-01-01T00:00:00Z' };
    await processor.handle({ id: '1', data } as Job<CatalogEventJobData>);
    expect(add).toHaveBeenCalledWith('promotions.catalog-event', data, expect.objectContaining({ attempts: 3, jobId: 'catalog-1' }));
  });

  it('propagates queue errors so the catalog job can retry', async () => {
    const processor = new EventsProcessor({ add: vi.fn().mockRejectedValue(new Error('Redis unavailable')) } as never);
    const data: CatalogEventJobData = { event: 'product.updated', product_id: 'p', status: 'published', updated_at: '2026-01-01T00:00:00Z' };
    await expect(processor.handle({ id: '1', data } as Job<CatalogEventJobData>)).rejects.toThrow('Redis unavailable');
  });
});
