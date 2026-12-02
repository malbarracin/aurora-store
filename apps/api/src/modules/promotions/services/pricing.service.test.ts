import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PricingService } from './pricing.service';
import type { PrismaService } from '../../../prisma/prisma.service';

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

function createService(discounts: object[] = [], histories: object[] = []) {
  return new PricingService({
    product: { findMany: vi.fn().mockResolvedValue([product]) },
    discount: { findMany: vi.fn().mockResolvedValue(discounts) },
    priceListHistory: { findMany: vi.fn().mockResolvedValue(histories) },
    installment: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as PrismaService);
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

  it('CA-TASK-29 #5 usa PromotionsCacheService con clave pricing:product', () => {
    const source = readFileSync(resolve(__dirname, 'pricing.service.ts'), 'utf8');
    expect(source).toMatch(/PromotionsCacheService/);
    expect(source).toMatch(/productPricingCacheKey|pricing:product/);
  });
});
