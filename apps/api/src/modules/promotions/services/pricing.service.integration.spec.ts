import { describe, expect, it, vi } from 'vitest';
import { PricingService } from './pricing.service';
import type { PrismaService } from '../../../prisma/prisma.service';

/**
 * CA-1.5 / CA-TASK-29 #9: batch de 50 ítems con p95 < 200 ms.
 * Usa Prisma mock (Redis mock implícito: el motor aún no consulta caché).
 * Cuando el motor integre PG real + caché, este caso debe moverse a Testcontainers.
 */
describe('PricingService integración CA-1.5', () => {
  it('CA-1.5 batch de 50 items p95 < 200 ms', async () => {
    const productId = '00000000-0000-4000-8000-000000000001';
    const product = {
      id: productId,
      price_list: 100000,
      category_id: '00000000-0000-4000-8000-000000000002',
      collections: [],
      variants: [],
    };
    const service = new PricingService({
      product: { findMany: vi.fn().mockResolvedValue([product]) },
      discount: { findMany: vi.fn().mockResolvedValue([]) },
      priceListHistory: { findMany: vi.fn().mockResolvedValue([]) },
      installment: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService);

    const samples: number[] = [];
    for (let run = 0; run < 20; run += 1) {
      const started = performance.now();
      const result = await service.priceProducts(
        Array.from({ length: 50 }, () => ({ product_id: productId, price_list: 100000 })),
      );
      samples.push(performance.now() - started);
      expect(result.items).toHaveLength(50);
    }

    const sorted = [...samples].sort((a, b) => a - b);
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1] ?? sorted.at(-1) ?? Number.POSITIVE_INFINITY;
    expect(p95).toBeLessThan(200);
  });
});
