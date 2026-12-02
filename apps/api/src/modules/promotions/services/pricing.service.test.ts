import { Logger } from '@nestjs/common';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PricingService } from './pricing.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import { productPricingCacheKey } from '../promotions.constants';
import type { PromotionsCacheService } from './promotions-cache.service';

// El detalle de cada cálculo (nivel debug) no aporta en la salida de las pruebas.
beforeAll(() => Logger.overrideLogger(['warn', 'error']));

const productId = '00000000-0000-4000-8000-000000000001';
const missingId = '00000000-0000-4000-8000-000000000099';
const categoryId = '00000000-0000-4000-8000-000000000002';
const product = {
  id: productId,
  price_list: 100000,
  category_id: categoryId,
  collections: [],
  variants: [],
};

function categoryDiscount(value: number, campaign: object | null = null) {
  return {
    type: 'percentage',
    value,
    scope: 'category',
    scope_id: categoryId,
    campaign,
    flash_offers: [],
  };
}

function fakeCache(stored: Record<string, string> = {}) {
  return {
    get: vi.fn(async (key: string) => stored[key] ?? null),
    set: vi.fn(async (key: string, value: string) => {
      stored[key] = value;
    }),
    del: vi.fn(),
  };
}

function fakePrisma(discounts: object[] = [], histories: object[] = [], installments: object[] = [], products: object[] = [product]) {
  return {
    product: { findMany: vi.fn().mockResolvedValue(products) },
    discount: { findMany: vi.fn().mockResolvedValue(discounts) },
    priceListHistory: { findMany: vi.fn().mockResolvedValue(histories) },
    installment: { findMany: vi.fn().mockResolvedValue(installments) },
  };
}

function build(prisma: ReturnType<typeof fakePrisma>, cache: ReturnType<typeof fakeCache> = fakeCache()) {
  return new PricingService(prisma as unknown as PrismaService, cache as unknown as PromotionsCacheService);
}

function createService(discounts: object[] = [], histories: object[] = [], installments: object[] = []) {
  return build(fakePrisma(discounts, histories, installments));
}

describe('PricingService — CA-1.*', () => {
  it('CA-1.1 aplica descuento de categoría 20 % con ribbon y breakdown', async () => {
    const item = (await createService([categoryDiscount(2000)]).priceProducts([{ product_id: productId }])).items[0];
    expect(item).toMatchObject({
      price_final: 80000,
      price_before: null,
      discount_pct: 20,
      ribbon: '20 % OFF',
    });
    expect(item?.breakdown.some((entry) => entry.applied)).toBe(true);
  });

  it('CA-1.2 elige el mayor entre categoría 20 % y campaña 30 %', async () => {
    const campaign = {
      name: 'Black Friday',
      starts_at: new Date(Date.now() - 60_000),
      ends_at: new Date(Date.now() + 60_000),
      status: 'active',
    };
    const item = (
      await createService([
        categoryDiscount(2000),
        { ...categoryDiscount(3000, campaign), scope: 'category' },
      ]).priceProducts([{ product_id: productId }])
    ).items[0];
    expect(item?.discount_pct).toBe(30);
    expect(item?.price_final).toBe(70000);
    expect(item?.breakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ applied: true, discount_pct: 30 }),
        expect.objectContaining({ applied: false, reason: expect.any(String) }),
      ]),
    );
  });

  it('CA-1.3 sin descuentos deja price_final = price_list', async () => {
    const item = (await createService().priceProducts([{ product_id: productId }])).items[0];
    expect(item).toMatchObject({ price_final: 100000, discount_pct: 0, breakdown: [] });
  });

  it('CA-1.4 aplica tope 10 % (cap) cuando el descuento supera el piso', async () => {
    const item = (await createService([categoryDiscount(9500)]).priceProducts([{ product_id: productId }])).items[0];
    expect(item?.price_final).toBe(10000);
    expect(item?.breakdown).toContainEqual({ type: 'cap', label: 'tope 90 %', applied: true });
  });

  it('CA-1.5 batch de 50 ítems responde 50 precios', async () => {
    const items = Array.from({ length: 50 }, () => ({ product_id: productId, price_list: 100000 }));
    expect((await createService().priceProducts(items)).items).toHaveLength(50);
  });

  it('CA-1.6 price_before es null sin historial de 30 días', async () => {
    const item = (await createService([categoryDiscount(2000)]).priceProducts([{ product_id: productId }])).items[0];
    expect(item?.price_before).toBeNull();
  });

  it('CA-1.7 product_id inexistente devuelve error NOT_FOUND sin cortar el batch', async () => {
    const items = (
      await createService().priceProducts([{ product_id: productId }, { product_id: missingId, price_list: 50000 }])
    ).items;
    expect(items[0]?.error).toBeUndefined();
    expect(items[0]?.price_final).toBe(100000);
    expect(items[1]).toMatchObject({ product_id: missingId, error: 'NOT_FOUND' });
  });

  it('CA-2.8 oferta relámpago agotada no aplica descuento flash', async () => {
    const flashDiscount = {
      type: 'percentage',
      value: 4000,
      scope: 'product',
      scope_id: productId,
      campaign: null,
      flash_offers: [
        {
          product_id: productId,
          variant_id: null,
          starts_at: new Date(Date.now() - 60_000),
          ends_at: new Date(Date.now() + 60_000),
          status: 'sold_out',
          stock: 5,
          stock_sold: 5,
        },
      ],
    };
    const item = (await createService([flashDiscount]).priceProducts([{ product_id: productId }])).items[0];
    expect(item).toMatchObject({ price_final: 100000, flash: null });
  });

  it('CA-1.6 price_before es el precio de lista si estuvo vigente en los últimos 30 días', async () => {
    const history = [{ product_id: productId, variant_id: null, price_list: 100000 }];
    const item = (await createService([categoryDiscount(2000)], history).priceProducts([{ product_id: productId }])).items[0];
    expect(item).toMatchObject({ price_final: 80000, price_before: 100000 });
  });

  it('CA-1.6 un precio de lista distinto al del historial no se muestra como anterior', async () => {
    const history = [{ product_id: productId, variant_id: null, price_list: 150000 }];
    const item = (await createService([categoryDiscount(2000)], history).priceProducts([{ product_id: productId }])).items[0];
    expect(item?.price_before).toBeNull();
  });

  it('CA-1.2 un monto fijo mayor le gana a un porcentaje menor', async () => {
    const fixed = { ...categoryDiscount(25000), type: 'fixed_amount', scope: 'product', scope_id: productId };
    const item = (await createService([categoryDiscount(2000), fixed]).priceProducts([{ product_id: productId }])).items[0];
    expect(item).toMatchObject({ price_final: 75000, discount_pct: 25 });
    expect(item?.breakdown[0]).toMatchObject({ type: 'product_discount', applied: true });
  });

  it('RN-9 redondea hacia abajo el descuento porcentual', async () => {
    const item = (
      await build(fakePrisma([categoryDiscount(3333)], [], [], [{ ...product, price_list: 99999 }])).priceProducts([
        { product_id: productId },
      ])
    ).items[0];
    expect(item?.price_final).toBe(99999 - 33329);
  });

  it('CA-4.2 el descuento de campaña empieza a valer justo a las 00:00 de Argentina (reloj simulado)', async () => {
    const campaign = {
      name: 'Black Friday',
      starts_at: new Date('2026-11-29T03:00:00Z'),
      ends_at: new Date('2026-11-30T03:00:00Z'),
      status: 'upcoming',
    };
    const service = createService([categoryDiscount(3000, campaign)]);
    const before = await service.priceProducts([{ product_id: productId }], { at: new Date('2026-11-29T02:59:59Z') });
    const after = await service.priceProducts([{ product_id: productId }], { at: new Date('2026-11-29T03:00:00Z') });
    expect(before.items[0]?.price_final).toBe(100000);
    expect(after.items[0]?.price_final).toBe(70000);
  });

  it('CA-5.1 oferta relámpago viva informa unidades y hora de fin', async () => {
    const endsAt = new Date(Date.now() + 60_000);
    const flashDiscount = {
      ...categoryDiscount(4000),
      scope: 'product',
      scope_id: productId,
      flash_offers: [
        {
          product_id: productId,
          variant_id: null,
          starts_at: new Date(Date.now() - 60_000),
          ends_at: endsAt,
          status: 'active',
          stock: 8,
          stock_sold: 3,
        },
      ],
    };
    const item = (await createService([flashDiscount]).priceProducts([{ product_id: productId }])).items[0];
    expect(item).toMatchObject({ price_final: 60000, flash: { units_left: 5, ends_at: endsAt.toISOString() } });
  });

  it('CA-7.1 calcula cuotas con floor y respeta el monto mínimo', async () => {
    const plans = [
      { count: 3, min_amount: null },
      { count: 6, min_amount: 50000 },
      { count: 12, min_amount: 500000 },
    ];
    const item = (await createService([], [], plans).priceProducts([{ product_id: productId }])).items[0];
    expect(item?.installments).toEqual([
      { count: 3, amount: 33333 },
      { count: 6, amount: 16666 },
    ]);
  });

  it('CA-7.2 sin cuotas configuradas installments queda vacío', async () => {
    const item = (await createService().priceProducts([{ product_id: productId }])).items[0];
    expect(item?.installments).toEqual([]);
  });
});

describe('PricingService — caché de precios', () => {
  const key = productPricingCacheKey(productId, null);

  it('CA-TASK-29 #5 guarda el precio calculado con la clave pricing:product:<id>:_', async () => {
    const cache = fakeCache();
    await build(fakePrisma([categoryDiscount(2000)]), cache).priceProducts([{ product_id: productId }]);
    expect(cache.get).toHaveBeenCalledWith('pricing:product:00000000-0000-4000-8000-000000000001:_');
    expect(cache.set).toHaveBeenCalledTimes(1);
    expect(JSON.parse(cache.set.mock.calls[0]?.[1] ?? '{}')).toMatchObject({ price_final: 80000 });
  });

  it('CA-TASK-29 #5 con el precio en caché no consulta la base', async () => {
    const prisma = fakePrisma([categoryDiscount(2000)]);
    const service = build(prisma);
    const first = await service.priceProducts([{ product_id: productId }]);
    const second = await service.priceProducts([{ product_id: productId }]);
    expect(second).toEqual(first);
    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
  });

  it('CA-TASK-29 #5 si la caché no responde calcula en frío', async () => {
    const cache = fakeCache();
    cache.get.mockResolvedValue(null);
    cache.set.mockResolvedValue(undefined);
    const service = build(fakePrisma([categoryDiscount(2000)]), cache);
    await service.priceProducts([{ product_id: productId }]);
    const item = (await service.priceProducts([{ product_id: productId }])).items[0];
    expect(item?.price_final).toBe(80000);
  });

  it('una entrada de caché ilegible se ignora y se recalcula', async () => {
    const service = build(fakePrisma(), fakeCache({ [key]: '{no es json' }));
    expect((await service.priceProducts([{ product_id: productId }])).items[0]?.price_final).toBe(100000);
  });

  it('un price_list manipulado en el pedido se ignora: calcula con el del catálogo y sirve desde la caché', async () => {
    const cache = fakeCache();
    const prisma = fakePrisma([categoryDiscount(2000)]);
    const service = build(prisma, cache);
    const cold = (await service.priceProducts([{ product_id: productId, price_list: 1 }])).items[0];
    const warm = (await service.priceProducts([{ product_id: productId, price_list: 1 }])).items[0];
    expect(cold).toMatchObject({ price_list: 100000, price_final: 80000 });
    expect(warm).toEqual(cold);
    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
  });

  it('solo precia productos publicados: un borrador o archivado sale como NOT_FOUND sin eco del precio enviado', async () => {
    const prisma = fakePrisma([], [], [], []);
    const item = (await build(prisma).priceProducts([{ product_id: productId, price_list: 50000 }])).items[0];
    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: 'published' }) }),
    );
    expect(item).toMatchObject({ error: 'NOT_FOUND', price_list: 0, price_final: 0 });
  });

  it('un producto inexistente no se guarda en caché', async () => {
    const cache = fakeCache();
    await build(fakePrisma(), cache).priceProducts([{ product_id: missingId }]);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('con fecha simulada no lee ni escribe la caché', async () => {
    const cache = fakeCache();
    await build(fakePrisma(), cache).priceProducts([{ product_id: productId }], { at: new Date('2026-11-29T03:00:00Z') });
    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.set).not.toHaveBeenCalled();
  });
});

describe('PricingService — observabilidad (CA-TASK-33)', () => {
  it('CA-TASK-33 #6 el debug de cada cálculo incluye product_id, variant_id, discount_applied, price_final y cache_hit', async () => {
    const debug = vi.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    const cache = fakeCache();
    const service = build(fakePrisma([categoryDiscount(2000)]), cache);

    await service.priceProducts([{ product_id: productId }]);
    await service.priceProducts([{ product_id: productId }]);

    const payloads = debug.mock.calls
      .map(([message]) => message)
      .filter((message): message is Record<string, unknown> => typeof message === 'object' && message !== null && 'msg' in message);

    expect(payloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          msg: 'Precio calculado',
          product_id: productId,
          variant_id: null,
          discount_applied: expect.any(String),
          price_final: 80000,
          cache_hit: false,
        }),
        expect.objectContaining({
          msg: 'Precio calculado',
          product_id: productId,
          variant_id: null,
          price_final: 80000,
          cache_hit: true,
        }),
      ]),
    );

    const logged = JSON.stringify(payloads);
    expect(logged).not.toContain('coupon_code');
    expect(logged).not.toContain('customer_id');
    debug.mockRestore();
  });
});
