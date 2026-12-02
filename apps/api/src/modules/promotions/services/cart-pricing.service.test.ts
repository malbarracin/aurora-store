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
});
