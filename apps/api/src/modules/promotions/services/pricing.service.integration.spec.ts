import { execFileSync } from 'node:child_process';
import { BadRequestException, Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CartPricingSchema, ProductPricingSchema } from '@aurora/contracts/promotions';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Environment } from '../../../config/env';
import type { PrismaService } from '../../../prisma/prisma.service';
import { PricingController } from '../controllers/pricing.controller';
import { CartPricingService } from './cart-pricing.service';
import { PricingService } from './pricing.service';
import type { PromotionsCacheService } from './promotions-cache.service';

const ADMIN_ID = '00000000-0000-4000-8000-0000000000ad';
const MISSING_ID = '00000000-0000-4000-8000-000000000099';
const BLACK_FRIDAY_START = new Date('2026-11-29T03:00:00Z'); // 00:00 en Argentina
const BATCH_SIZE = 50;
const P95_BUDGET_MS = 200;

/** Redis simulado: guarda en memoria, o falla siempre para probar la degradación. */
function redisMock(options: { down?: boolean } = {}) {
  const stored = new Map<string, string>();
  return {
    stored,
    get: vi.fn(async (key: string) => (options.down ? null : (stored.get(key) ?? null))),
    set: vi.fn(async (key: string, value: string) => {
      if (!options.down) stored.set(key, value);
    }),
    del: vi.fn(async (key: string) => {
      stored.delete(key);
    }),
  };
}

function configMock(threshold: number, shipping: number) {
  const values: Partial<Environment> = {
    PROMOTIONS_FREE_SHIPPING_THRESHOLD: threshold,
    PROMOTIONS_SHIPPING_AMOUNT: shipping,
  };
  return { get: (key: keyof Environment) => values[key] } as unknown as ConfigService<Environment, true>;
}

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? Number.POSITIVE_INFINITY;
}

describe('Motor de precios contra PostgreSQL (integración)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let categoryId: string;
  let productIds: string[];

  function engine(cache = redisMock(), threshold = 5_000_000, shipping = 150_000) {
    const pricing = new PricingService(prisma as unknown as PrismaService, cache as unknown as PromotionsCacheService);
    const cart = new CartPricingService(prisma as unknown as PrismaService, pricing, configMock(threshold, shipping));
    const metrics = { observePricingDuration: () => undefined } as never;
    return { pricing, cart, cache, controller: new PricingController(pricing, cart, metrics) };
  }

  function discount(data: { type?: 'percentage' | 'fixed_amount' | 'quantity_3x2'; value?: number; scope: 'product' | 'category'; scope_id: string; campaign_id?: string; non_combinable?: boolean }) {
    return prisma.discount.create({
      data: { type: 'percentage', value: 0, starts_at: new Date('2026-01-01T00:00:00Z'), created_by: ADMIN_ID, ...data },
    });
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
    await prisma.campaign.deleteMany();
    await prisma.coupon.deleteMany();
    await prisma.installment.deleteMany();
    await prisma.priceListHistory.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();

    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer' } });
    categoryId = category.id;
    await prisma.product.createMany({
      data: Array.from({ length: BATCH_SIZE }, (_, index) => ({
        name: `Producto ${index}`,
        slug: `producto-${index}`,
        price_list: 100_000 + index * 1_000,
        status: 'published' as const,
        category_id: categoryId,
      })),
    });
    const products = await prisma.product.findMany({ orderBy: { price_list: 'asc' }, select: { id: true } });
    productIds = products.map((product) => product.id);
  });

  it(`CA-1.5 batch de ${BATCH_SIZE} productos sin caché: ${BATCH_SIZE} precios y p95 < ${P95_BUDGET_MS} ms`, async () => {
    await discount({ value: 2000, scope: 'category', scope_id: categoryId });
    await prisma.installment.createMany({ data: [3, 6].map((count) => ({ count, created_by: ADMIN_ID })) });
    const { controller, cache } = engine(redisMock({ down: true }));
    const body = { items: productIds.map((product_id) => ({ product_id })) };

    await controller.products(body); // primera llamada: abre la conexión, no se mide
    const samples: number[] = [];
    for (let run = 0; run < 20; run += 1) {
      const started = performance.now();
      const result = await controller.products(body);
      samples.push(performance.now() - started);
      expect(result.items).toHaveLength(BATCH_SIZE);
    }

    expect(cache.stored.size).toBe(0);
    expect(p95(samples)).toBeLessThan(P95_BUDGET_MS);
  });

  it('CA-1.1 y CA-1.7 POST /pricing/products respeta el contrato y marca el producto inexistente', async () => {
    await discount({ value: 2000, scope: 'category', scope_id: categoryId });
    await prisma.installment.create({ data: { count: 3, created_by: ADMIN_ID } });
    const first = productIds[0] ?? MISSING_ID;

    const { items } = await engine().controller.products({ items: [{ product_id: first }, { product_id: MISSING_ID }] });

    for (const item of items) expect(ProductPricingSchema.safeParse(item).success).toBe(true);
    expect(items[0]).toMatchObject({
      price_list: 100_000,
      price_final: 80_000,
      discount_pct: 20,
      ribbon: '20 % OFF',
      installments: [{ count: 3, amount: 26_666 }],
    });
    expect(items[1]).toMatchObject({ product_id: MISSING_ID, error: 'NOT_FOUND' });
  });

  it('CA-1.2 y CA-4.2 la campaña Black Friday 30 % le gana al 20 % de categoría recién desde las 00:00 de Argentina', async () => {
    const campaign = await prisma.campaign.create({
      data: {
        name: 'Black Friday',
        slug: 'black-friday',
        starts_at: BLACK_FRIDAY_START,
        ends_at: new Date('2026-11-30T03:00:00Z'),
        theme: 'black_friday',
        created_by: ADMIN_ID,
      },
    });
    await discount({ value: 2000, scope: 'category', scope_id: categoryId });
    await discount({ value: 3000, scope: 'category', scope_id: categoryId, campaign_id: campaign.id });
    const items = [{ product_id: productIds[0] ?? MISSING_ID }];
    const { pricing } = engine();

    const before = await pricing.priceProducts(items, { at: new Date(BLACK_FRIDAY_START.getTime() - 1000) });
    const during = await pricing.priceProducts(items, { at: BLACK_FRIDAY_START });

    expect(before.items[0]).toMatchObject({ price_final: 80_000, discount_pct: 20 });
    expect(during.items[0]).toMatchObject({ price_final: 70_000, discount_pct: 30 });
    expect(during.items[0]?.breakdown).toEqual([
      { type: 'campaign_discount', label: 'Black Friday', discount_pct: 30, applied: true },
      expect.objectContaining({ type: 'category_discount', discount_pct: 20, applied: false, reason: 'superado por campaña' }),
    ]);
  });

  it('CA-1.6 price_before aparece solo si el precio de lista estuvo vigente en los últimos 30 días', async () => {
    await discount({ value: 2000, scope: 'category', scope_id: categoryId });
    const [recent, old, superseded] = productIds;
    const now = new Date('2026-12-01T12:00:00Z');
    const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
    await prisma.priceListHistory.createMany({
      data: [
        { product_id: recent ?? MISSING_ID, price_list: 100_000, recorded_at: daysAgo(5) },
        // Registrado hace 90 días y nunca reemplazado: seguía vigente dentro de la ventana.
        { product_id: old ?? MISSING_ID, price_list: 101_000, recorded_at: daysAgo(90) },
        // Reemplazado hace 60 días por otro precio: ya no estuvo vigente en la ventana.
        { product_id: superseded ?? MISSING_ID, price_list: 102_000, recorded_at: daysAgo(90) },
        { product_id: superseded ?? MISSING_ID, price_list: 250_000, recorded_at: daysAgo(60) },
      ],
    });

    const { items } = await engine().pricing.priceProducts(
      productIds.slice(0, 4).map((product_id) => ({ product_id })),
      { at: now },
    );

    expect(items.map((item) => item.price_before)).toEqual([100_000, 101_000, null, null]);
  });

  it('CA-2.8 y CA-5.2 la oferta relámpago se agota y el producto vuelve al precio de lista', async () => {
    const productId = productIds[0] ?? MISSING_ID;
    const flashDiscount = await discount({ value: 4000, scope: 'product', scope_id: productId });
    const offer = await prisma.flashOffer.create({
      data: {
        product_id: productId,
        discount_id: flashDiscount.id,
        stock: 5,
        stock_sold: 4,
        starts_at: new Date(Date.now() - 60_000),
        ends_at: new Date(Date.now() + 60_000),
        status: 'active',
        created_by: ADMIN_ID,
      },
    });
    const { pricing } = engine(redisMock({ down: true }));

    const live = await pricing.priceProducts([{ product_id: productId }]);
    await prisma.flashOffer.update({ where: { id: offer.id }, data: { stock_sold: 5, status: 'sold_out' } });
    const soldOut = await pricing.priceProducts([{ product_id: productId }]);

    expect(live.items[0]).toMatchObject({ price_final: 60_000, flash: { units_left: 1 } });
    expect(soldOut.items[0]).toMatchObject({ price_final: 100_000, discount_pct: 0, flash: null });
  });

  it('CA-TASK-29 #5 la segunda llamada sale de la caché y Redis caído no cambia el resultado', async () => {
    await discount({ value: 2000, scope: 'category', scope_id: categoryId });
    const body = { items: [{ product_id: productIds[0] ?? MISSING_ID }] };
    const warm = engine();
    const cold = engine(redisMock({ down: true }));

    const first = await warm.controller.products(body);
    await prisma.discount.deleteMany();
    const cached = await warm.controller.products(body);
    const fresh = await cold.controller.products(body);

    expect([...warm.cache.stored.keys()]).toEqual([`pricing:product:${productIds[0]}:_`]);
    expect(cached).toEqual(first);
    expect(fresh.items[0]).toMatchObject({ price_final: 100_000 });
  });

  it('POST /pricing/products rechaza items vacío y más de 50 con 400', async () => {
    const { controller } = engine();
    const tooMany = Array.from({ length: BATCH_SIZE + 1 }, () => ({ product_id: MISSING_ID }));

    await expect(controller.products({ items: [] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.products({ items: tooMany })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.products({ items: [{ product_id: 'no-es-uuid' }] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('CA-2.1, CA-2.3 y CA-2.4 POST /pricing/cart: 3x2, cupón sobre el subtotal descontado y envío gratis', async () => {
    const [shirt, jacket] = productIds;
    await discount({ type: 'quantity_3x2', scope: 'product', scope_id: shirt ?? MISSING_ID });
    await discount({ value: 2000, scope: 'product', scope_id: jacket ?? MISSING_ID });
    await prisma.coupon.create({
      data: { code: 'SAVE15', type: 'percentage', value: 1500, starts_at: new Date('2026-01-01T00:00:00Z'), created_by: ADMIN_ID },
    });
    await prisma.installment.create({ data: { count: 3, created_by: ADMIN_ID } });

    const result = await engine(redisMock(), 250_000, 150_000).controller.cartPrice({
      items: [
        { product_id: shirt, quantity: 3 },
        { product_id: jacket, quantity: 1 },
      ],
      coupon_code: 'SAVE15',
      postal_code: '1001',
    });

    expect(CartPricingSchema.safeParse(result).success).toBe(true);
    expect(result.line_items[0]).toMatchObject({ qty_charged: 2, price_unit: 100_000, price_line: 200_000 });
    expect(result.line_items[1]).toMatchObject({ price_unit: 80_800, price_line: 80_800 });
    expect(result.promotions).toEqual([{ type: '3x2', label: '3x2', saved: 100_000 }]);
    expect(result.subtotal).toBe(280_800);
    expect(result.coupon).toEqual({ code: 'SAVE15', applied: true, discount_amount: 42_120 });
    expect(result.shipping).toEqual({ free: true, amount: 0, missing_for_free: 0 });
    expect(result.total).toBe(238_680);
    expect(result.installments).toEqual([{ count: 3, amount: 79_560 }]);
  });

  it('CA-2.2, CA-2.5 y CA-2.6 POST /pricing/cart: cupón bajo el mínimo, envío pago y campaña no acumulable', async () => {
    const productId = productIds[0] ?? MISSING_ID;
    await prisma.coupon.create({
      data: { code: 'MIN10K', type: 'percentage', value: 1000, min_amount: 1_000_000, starts_at: new Date('2026-01-01T00:00:00Z'), created_by: ADMIN_ID },
    });
    const { controller } = engine(redisMock({ down: true }), 1_000_000, 150_000);
    const body = { items: [{ product_id: productId, quantity: 7 }], coupon_code: 'MIN10K' };

    const belowMinimum = await controller.cartPrice(body);
    const campaign = await prisma.campaign.create({
      data: {
        name: 'Black Friday',
        slug: 'black-friday',
        starts_at: new Date(Date.now() - 60_000),
        ends_at: new Date(Date.now() + 60_000),
        non_combinable: true,
        status: 'active',
        created_by: ADMIN_ID,
      },
    });
    await discount({ value: 3000, scope: 'category', scope_id: categoryId, campaign_id: campaign.id });
    const notCombinable = await controller.cartPrice(body);

    expect(belowMinimum.coupon).toEqual({ code: 'MIN10K', applied: false, reason: 'BELOW_MINIMUM', missing_amount: 300_000 });
    expect(belowMinimum.shipping).toEqual({ free: false, amount: 150_000, missing_for_free: 300_000 });
    expect(belowMinimum.total).toBe(850_000);
    expect(notCombinable.coupon).toEqual({ code: 'MIN10K', applied: false, reason: 'NOT_COMBINABLE' });
    expect(notCombinable.subtotal).toBe(490_000);
  });

  it('seguridad: price_list manipulado se ignora y un producto no publicado no se precia', async () => {
    const [published, draft] = productIds;
    await prisma.product.update({ where: { id: draft ?? MISSING_ID }, data: { status: 'draft' } });
    const { controller } = engine(redisMock(), 0, 0);

    const cart = await controller.cartPrice({ items: [{ product_id: published, quantity: 1, price_list: 1 }] });
    const products = await controller.products({
      items: [
        { product_id: published, price_list: 1 },
        { product_id: draft, price_list: 1 },
      ],
    });

    expect(cart.line_items[0]).toMatchObject({ price_list: 100_000, price_unit: 100_000 });
    expect(cart.total).toBe(100_000);
    expect(products.items[0]).toMatchObject({ price_list: 100_000, price_final: 100_000 });
    expect(products.items[1]).toMatchObject({ error: 'NOT_FOUND', price_list: 0, price_final: 0 });
    await expect(controller.cartPrice({ items: [{ product_id: draft, quantity: 1 }] })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('seguridad: cupón vencido responde igual que uno inexistente y el carrito tiene topes', async () => {
    const productId = productIds[0] ?? MISSING_ID;
    await prisma.coupon.create({
      data: { code: 'VENCIDO', type: 'percentage', value: 1000, starts_at: new Date('2026-01-01T00:00:00Z'), expires_at: new Date('2026-01-02T00:00:00Z'), created_by: ADMIN_ID },
    });
    const { controller } = engine();
    const item = { product_id: productId, quantity: 1 };

    const expired = await controller.cartPrice({ items: [item], coupon_code: 'VENCIDO' });
    const missing = await controller.cartPrice({ items: [item], coupon_code: 'NOEXISTE' });

    expect(expired.coupon).toEqual({ code: 'VENCIDO', applied: false, reason: 'NOT_FOUND' });
    expect(missing.coupon).toEqual({ code: 'NOEXISTE', applied: false, reason: 'NOT_FOUND' });
    await expect(controller.cartPrice({ items: Array.from({ length: 101 }, () => item) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.cartPrice({ items: [{ ...item, quantity: 1000 }] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.cartPrice({ items: [item], coupon_code: 'X'.repeat(65) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.cartPrice({ items: [item], postal_code: '<script>' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('CA-2.7 POST /pricing/cart con items vacío → 400 EMPTY_CART; producto inexistente → 400', async () => {
    const { controller } = engine();

    const emptyCart = await controller.cartPrice({ items: [] }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(emptyCart).toBeInstanceOf(BadRequestException);
    expect((emptyCart as BadRequestException).getResponse()).toMatchObject({ code: 'EMPTY_CART' });
    await expect(controller.cartPrice({ items: [{ product_id: MISSING_ID, quantity: 1 }] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
