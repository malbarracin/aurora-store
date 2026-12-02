import { execFileSync } from 'node:child_process';
import { HttpException, Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { Queue } from 'bullmq';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../prisma/prisma.service';
import { PROMOTIONS_JOBS } from '../promotions.constants';
import { AuditService } from './audit.service';
import { FlashOfferService } from './flash-offer.service';
import { PricingInvalidationService } from './pricing-invalidation.service';
import type { PromotionsCacheService } from './promotions-cache.service';

type Httpish = { status: number; body?: unknown; code?: string };

async function asHttp(fn: () => Promise<unknown>): Promise<Httpish> {
  try {
    const body = await fn();
    return { status: 200, body };
  } catch (error) {
    if (error instanceof HttpException) {
      const response = error.getResponse();
      const code =
        typeof response === 'object' && response !== null && 'code' in response
          ? String((response as { code: string }).code)
          : undefined;
      return { status: error.getStatus(), code };
    }
    throw error;
  }
}

describe('FlashOfferService.decrementStock (integración Testcontainers)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let productId: string;
  let discountId: string;
  let queueAdd: ReturnType<typeof vi.fn>;

  function service(): FlashOfferService {
    const cache = {
      get: vi.fn(),
      set: vi.fn(),
      del: vi.fn(),
    } as unknown as PromotionsCacheService;
    const invalidation = new PricingInvalidationService(prisma as unknown as PrismaService, cache);
    queueAdd = vi.fn().mockResolvedValue({ id: 'job-1' });
    const queue = { add: queueAdd } as unknown as Queue;
    return new FlashOfferService(prisma as unknown as PrismaService, new AuditService(), invalidation, queue);
  }

  beforeAll(async () => {
    Logger.overrideLogger(['warn', 'error']);
    container = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();

    const url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  beforeEach(async () => {
    await prisma.flashOffer.deleteMany();
    await prisma.discount.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();

    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer-flash' } });
    const product = await prisma.product.create({
      data: {
        name: 'Zapatilla flash',
        slug: 'zapatilla-flash',
        price_list: 1_000_000,
        status: 'published',
        category_id: category.id,
      },
    });
    productId = product.id;
    const discount = await prisma.discount.create({
      data: {
        type: 'percentage',
        value: 4000,
        scope: 'product',
        scope_id: productId,
        starts_at: new Date('2026-11-29T03:00:00.000Z'),
        ends_at: new Date('2026-11-30T03:00:00.000Z'),
        created_by: '00000000-0000-4000-8000-0000000000ad',
      },
    });
    discountId = discount.id;
  });

  async function createOffer(stock: number, stockSold = 0) {
    return prisma.flashOffer.create({
      data: {
        product_id: productId,
        discount_id: discountId,
        stock,
        stock_sold: stockSold,
        starts_at: new Date('2026-11-29T03:00:00.000Z'),
        ends_at: new Date('2026-11-29T06:00:00.000Z'),
        status: 'active',
        created_by: '00000000-0000-4000-8000-0000000000ad',
      },
    });
  }

  it('CA-TASK-32 #7 decremento feliz deja stock_remaining > 0 y no encola sold_out', async () => {
    const offer = await createOffer(5, 1);
    const flash = service();

    await expect(
      flash.decrementStock({
        flash_offer_id: offer.id,
        quantity: 2,
        order_id: '00000000-0000-4000-8000-000000000030',
      }),
    ).resolves.toEqual({ stock_remaining: 2 });

    const updated = await prisma.flashOffer.findUniqueOrThrow({ where: { id: offer.id } });
    expect(updated).toMatchObject({ stock_sold: 3, status: 'active' });
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('CA-5.2 / CA-TASK-32 #7 dos decrementos concurrentes de la última unidad: uno 200 y uno 409', async () => {
    const offer = await createOffer(1, 0);
    const flash = service();
    const payload = { flash_offer_id: offer.id, quantity: 1 };

    const [a, b] = await Promise.all([
      asHttp(() => flash.decrementStock({ ...payload, order_id: '00000000-0000-4000-8000-000000000001' })),
      asHttp(() => flash.decrementStock({ ...payload, order_id: '00000000-0000-4000-8000-000000000002' })),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    expect([a.code, b.code].filter(Boolean)).toContain('FLASH_OFFER_SOLD_OUT');

    const updated = await prisma.flashOffer.findUniqueOrThrow({ where: { id: offer.id } });
    expect(updated.stock_sold).toBe(1);
    expect(updated.status).toBe('sold_out');
    expect(queueAdd).toHaveBeenCalledWith(
      PROMOTIONS_JOBS.EVENT,
      expect.objectContaining({
        event: 'flash_offer.sold_out',
        flash_offer_id: offer.id,
        product_id: productId,
      }),
    );
  });

  it('CA-5.2 última unidad: stock_remaining 0 y encola flash_offer.sold_out', async () => {
    const offer = await createOffer(3, 2);
    const flash = service();

    await expect(
      flash.decrementStock({
        flash_offer_id: offer.id,
        quantity: 1,
        order_id: '00000000-0000-4000-8000-000000000010',
      }),
    ).resolves.toEqual({ stock_remaining: 0 });

    const updated = await prisma.flashOffer.findUniqueOrThrow({ where: { id: offer.id } });
    expect(updated).toMatchObject({ stock_sold: 3, status: 'sold_out' });
    expect(queueAdd).toHaveBeenCalledWith(
      PROMOTIONS_JOBS.EVENT,
      expect.objectContaining({ event: 'flash_offer.sold_out', flash_offer_id: offer.id }),
    );
  });

  it('CA-TASK-32 #7 stock insuficiente → 409 FLASH_OFFER_SOLD_OUT', async () => {
    const offer = await createOffer(2, 2);
    const flash = service();

    const result = await asHttp(() =>
      flash.decrementStock({
        flash_offer_id: offer.id,
        quantity: 1,
        order_id: '00000000-0000-4000-8000-000000000020',
      }),
    );

    expect(result).toMatchObject({ status: 409, code: 'FLASH_OFFER_SOLD_OUT' });
    expect(queueAdd).not.toHaveBeenCalled();
  });
});
