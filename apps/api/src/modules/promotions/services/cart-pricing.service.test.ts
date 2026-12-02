import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CartPricingService } from './cart-pricing.service';
import type { PricingService } from './pricing.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { ConfigService } from '@nestjs/config';
import type { Environment } from '../../../config/env';

const productId = '00000000-0000-4000-8000-000000000001';
const categoryId = '00000000-0000-4000-8000-000000000002';
const now = new Date();

const product = {
  id: productId,
  category_id: categoryId,
  collections: [],
};

const pricedItem = {
  product_id: productId,
  variant_id: null,
  price_list: 500000,
  price_final: 500000,
  price_before: null,
  discount_pct: 0,
  ribbon: null,
  installments: [],
  flash: null,
  breakdown: [] as Array<{ type: string; label: string; applied: boolean; discount_pct?: number }>,
};

function config(threshold = 1_000_000, shipping = 150_000) {
  return {
    get: vi.fn((key: keyof Environment) => {
      if (key === 'PROMOTIONS_FREE_SHIPPING_THRESHOLD') return threshold;
      if (key === 'PROMOTIONS_SHIPPING_AMOUNT') return shipping;
      return undefined;
    }),
  } as unknown as ConfigService<Environment, true>;
}

function createService(options: {
  promotions?: object[];
  coupon?: object | null;
  priced?: typeof pricedItem[];
  threshold?: number;
  shipping?: number;
} = {}) {
  const pricing = {
    priceProducts: vi.fn().mockResolvedValue({ items: options.priced ?? [pricedItem] }),
  } as unknown as PricingService;
  const prisma = {
    product: { findMany: vi.fn().mockResolvedValue([product]) },
    discount: { findMany: vi.fn().mockResolvedValue(options.promotions ?? []) },
    coupon: { findUnique: vi.fn().mockResolvedValue(options.coupon === undefined ? null : options.coupon) },
    installment: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as PrismaService;
  return new CartPricingService(prisma, pricing, config(options.threshold, options.shipping));
}

function activeCoupon(overrides: Record<string, unknown> = {}) {
  return {
    code: 'SAVE15',
    type: 'percentage',
    value: 1500,
    min_amount: null,
    max_uses: null,
    uses_count: 0,
    max_uses_per_customer: null,
    first_purchase_only: false,
    category_ids: [] as string[],
    starts_at: new Date(now.getTime() - 60_000),
    expires_at: null,
    active: true,
    ...overrides,
  };
}

describe('CartPricingService — CA-2.*', () => {
  it('CA-2.1 promo 3x2 cobra 2 de 3 unidades (qty_charged = 2)', async () => {
    const result = await createService({
      promotions: [{ type: 'quantity_3x2', scope: 'product', scope_id: productId, campaign: null }],
    }).priceCart({ items: [{ product_id: productId, quantity: 3, price_list: 500000 }] });
    expect(result.line_items[0]).toMatchObject({ quantity: 3, qty_charged: 2, price_line: 1_000_000 });
    expect(result.promotions).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: '3x2', saved: 500000 })]),
    );
  });

  it('CA-2.2 cupón bajo mínimo → BELOW_MINIMUM y missing_amount', async () => {
    const result = await createService({
      coupon: activeCoupon({ code: 'MIN10K', min_amount: 1_000_000 }),
      priced: [{ ...pricedItem, price_list: 700000, price_final: 700000 }],
    }).priceCart({
      items: [{ product_id: productId, quantity: 1, price_list: 700000 }],
      coupon_code: 'MIN10K',
    });
    expect(result.coupon).toMatchObject({
      code: 'MIN10K',
      applied: false,
      reason: 'BELOW_MINIMUM',
      missing_amount: 300000,
    });
  });

  it('CA-2.3 cupón 15 % sobre subtotal ya descontado', async () => {
    const result = await createService({
      coupon: activeCoupon(),
      priced: [{ ...pricedItem, price_list: 1_000_000, price_final: 800000 }],
      threshold: 10_000_000,
      shipping: 150000,
    }).priceCart({
      items: [{ product_id: productId, quantity: 1, price_list: 1_000_000 }],
      coupon_code: 'SAVE15',
    });
    expect(result.coupon).toMatchObject({ applied: true, discount_amount: 120000 });
    expect(result.subtotal).toBe(800000);
    expect(result.total).toBe(800000 - 120000 + 150000);
  });

  it('CA-2.4 envío gratis cuando subtotal post-descuentos supera umbral', async () => {
    const result = await createService({
      priced: [{ ...pricedItem, price_list: 2_000_000, price_final: 2_000_000 }],
      threshold: 1_000_000,
    }).priceCart({ items: [{ product_id: productId, quantity: 1, price_list: 2_000_000 }] });
    expect(result.shipping).toMatchObject({ free: true, amount: 0, missing_for_free: 0 });
  });

  it('CA-2.5 envío de pago con missing_for_free cuando no llega al umbral', async () => {
    const result = await createService({
      priced: [{ ...pricedItem, price_list: 700000, price_final: 700000 }],
      threshold: 1_000_000,
      shipping: 150000,
    }).priceCart({ items: [{ product_id: productId, quantity: 1, price_list: 700000 }] });
    expect(result.shipping).toMatchObject({ free: false, amount: 150000, missing_for_free: 300000 });
  });

  it('CA-2.6 campaña no acumulable → cupón NOT_COMBINABLE', async () => {
    const result = await createService({
      coupon: activeCoupon({ code: 'BFRIDAY30' }),
      priced: [
        {
          ...pricedItem,
          price_list: 1_000_000,
          price_final: 700000,
          discount_pct: 30,
          breakdown: [
            {
              type: 'campaign_discount',
              label: 'Black Friday',
              discount_pct: 30,
              applied: true,
            },
          ],
        },
      ],
      promotions: [
        {
          type: 'percentage',
          scope: 'product',
          scope_id: productId,
          non_combinable: true,
          campaign: {
            name: 'Black Friday',
            non_combinable: true,
            starts_at: new Date(now.getTime() - 60_000),
            ends_at: new Date(now.getTime() + 60_000),
            status: 'active',
          },
        },
      ],
    }).priceCart({
      items: [{ product_id: productId, quantity: 1, price_list: 1_000_000 }],
      coupon_code: 'BFRIDAY30',
    });
    expect(result.coupon).toMatchObject({
      code: 'BFRIDAY30',
      applied: false,
      reason: 'NOT_COMBINABLE',
    });
  });

  it('CA-2.7 carrito vacío → 400 EMPTY_CART', async () => {
    await expect(createService().priceCart({ items: [] })).rejects.toBeInstanceOf(BadRequestException);
    try {
      await createService().priceCart({ items: [] });
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'EMPTY_CART' });
    }
  });

  it('CA-2.8 oferta relámpago agotada → price_list y flash null', async () => {
    const result = await createService({
      priced: [
        {
          ...pricedItem,
          price_list: 500000,
          price_final: 500000,
          flash: null,
          breakdown: [],
        },
      ],
    }).priceCart({ items: [{ product_id: productId, quantity: 1, price_list: 500000 }] });
    expect(result.line_items[0]).toMatchObject({
      price_unit: 500000,
      price_line: 500000,
      flash: null,
    });
  });

  it('CA-2.6 con una campaña acumulable el cupón sí aplica', async () => {
    const result = await createService({
      coupon: activeCoupon(),
      priced: [{ ...pricedItem, price_list: 1_000_000, price_final: 700000 }],
      promotions: [
        {
          type: 'percentage',
          value: 3000,
          scope: 'product',
          scope_id: productId,
          non_combinable: false,
          campaign: {
            name: 'Hot Sale',
            non_combinable: false,
            starts_at: new Date(now.getTime() - 60_000),
            ends_at: new Date(now.getTime() + 60_000),
            status: 'active',
          },
          flash_offers: [],
        },
      ],
    }).priceCart({ items: [{ product_id: productId, quantity: 1, price_list: 1_000_000 }], coupon_code: 'SAVE15' });
    expect(result.coupon).toMatchObject({ applied: true, discount_amount: 105000 });
  });

  it('CA-2.6 un 3x2 no acumulable también rechaza el cupón', async () => {
    const result = await createService({
      coupon: activeCoupon(),
      promotions: [{ type: 'quantity_3x2', scope: 'product', scope_id: productId, non_combinable: true, campaign: null }],
      threshold: 1_000_000,
    }).priceCart({ items: [{ product_id: productId, quantity: 3, price_list: 500000 }], coupon_code: 'SAVE15' });
    expect(result.coupon).toMatchObject({ applied: false, reason: 'NOT_COMBINABLE' });
    expect(result.total).toBe(1_000_000);
  });

  it('CA-2.1 el 3x2 con 7 unidades cobra 5 y con 2 no descuenta', async () => {
    const promotions = [{ type: 'quantity_3x2', scope: 'product', scope_id: productId, campaign: null }];
    const seven = await createService({ promotions }).priceCart({ items: [{ product_id: productId, quantity: 7 }] });
    const two = await createService({ promotions }).priceCart({ items: [{ product_id: productId, quantity: 2 }] });
    expect(seven.line_items[0]).toMatchObject({ qty_charged: 5, price_line: 2_500_000 });
    expect(two.line_items[0]).toMatchObject({ qty_charged: 2, price_line: 1_000_000, promotions: [] });
  });

  it('RN-13 la segunda unidad al 50 % descuenta media unidad por par', async () => {
    const result = await createService({
      promotions: [{ type: 'quantity_2nd_half', scope: 'category', scope_id: categoryId, campaign: null }],
      priced: [{ ...pricedItem, price_list: 99999, price_final: 99999 }],
    }).priceCart({ items: [{ product_id: productId, quantity: 2, price_list: 99999 }] });
    expect(result.line_items[0]).toMatchObject({ price_line: 99999 * 2 - 49999, qty_charged: 2 });
    expect(result.promotions).toEqual([{ type: '2nd_half', label: '2° al 50 %', saved: 49999 }]);
  });

  it('CA-2.4 el umbral de envío mira el subtotal antes del cupón (RN-15)', async () => {
    const result = await createService({
      coupon: activeCoupon({ type: 'fixed_amount', value: 200000 }),
      priced: [{ ...pricedItem, price_list: 1_000_000, price_final: 1_000_000 }],
      threshold: 1_000_000,
    }).priceCart({ items: [{ product_id: productId, quantity: 1 }], coupon_code: 'SAVE15' });
    expect(result.shipping.free).toBe(true);
    expect(result.total).toBe(800000);
  });

  it('CA-2.5 con umbral 0 el envío nunca es gratis por monto', async () => {
    const result = await createService({ threshold: 0, shipping: 150000 }).priceCart({
      items: [{ product_id: productId, quantity: 1 }],
    });
    expect(result.shipping).toEqual({ free: false, amount: 150000, missing_for_free: 0 });
  });

  it('cupón restringido a otra categoría → NO_ELIGIBLE_ITEMS', async () => {
    const result = await createService({
      coupon: activeCoupon({ category_ids: ['00000000-0000-4000-8000-0000000000aa'] }),
    }).priceCart({ items: [{ product_id: productId, quantity: 1 }], coupon_code: 'SAVE15' });
    expect(result.coupon).toMatchObject({ applied: false, reason: 'NO_ELIGIBLE_ITEMS' });
  });

  it.each([
    ['inexistente', null, 'NOT_FOUND'],
    ['vencido (respuesta uniforme, CA-3.7)', activeCoupon({ expires_at: new Date(now.getTime() - 1000) }), 'NOT_FOUND'],
    ['inactivo (respuesta uniforme)', activeCoupon({ active: false }), 'NOT_FOUND'],
    ['que todavía no empezó (respuesta uniforme)', activeCoupon({ starts_at: new Date(now.getTime() + 60_000) }), 'NOT_FOUND'],
    ['sin usos disponibles', activeCoupon({ max_uses: 10, uses_count: 10 }), 'MAX_USES_REACHED'],
  ])('cupón %s → no aplica y el total no cambia', async (_case, coupon, reason) => {
    const result = await createService({ coupon, threshold: 1, shipping: 0 }).priceCart({
      items: [{ product_id: productId, quantity: 1 }],
      coupon_code: 'SAVE15',
    });
    expect(result.coupon).toMatchObject({ applied: false, reason });
    expect(result.total).toBe(500000);
  });

  it('producto inexistente en el carrito → 400', async () => {
    const service = createService({ priced: [{ ...pricedItem, error: 'NOT_FOUND' } as typeof pricedItem] });
    await expect(service.priceCart({ items: [{ product_id: productId, quantity: 1 }] })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
