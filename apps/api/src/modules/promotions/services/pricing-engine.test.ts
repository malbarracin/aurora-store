import { describe, expect, it, vi } from 'vitest';
import { PricingService } from './pricing.service';
import type { PrismaService } from '../../../prisma/prisma.service';

const id = '00000000-0000-4000-8000-000000000001';
const category = '00000000-0000-4000-8000-000000000002';
const product = { id, price_list: 100000, category_id: category, collections: [], variants: [] };
const discount = (value: number) => ({ type: 'percentage', value, scope: 'category', scope_id: category, campaign: null, flash_offers: [] });
function service(discounts: object[] = [], histories: object[] = []) {
  return new PricingService({ product: { findMany: vi.fn().mockResolvedValue([product]) }, discount: { findMany: vi.fn().mockResolvedValue(discounts) }, priceListHistory: { findMany: vi.fn().mockResolvedValue(histories) }, installment: { findMany: vi.fn().mockResolvedValue([]) } } as unknown as PrismaService);
}
describe('PricingService: reglas de precio', () => {
  it('CA-1.1 aplica descuento de categoría', async () => {
    expect((await service([discount(2000)]).priceProducts([{ product_id: id }])).items[0]).toMatchObject({ price_final: 80000, discount_pct: 20, ribbon: '20 % OFF' });
  });
  it('CA-1.2 elige el mayor descuento', async () => {
    expect((await service([discount(2000), discount(3000)]).priceProducts([{ product_id: id }])).items[0]).toMatchObject({ price_final: 70000, breakdown: [{ applied: true }, { applied: false }] });
  });
  it('CA-1.3 mantiene el precio sin descuentos', async () => {
    expect((await service().priceProducts([{ product_id: id }])).items[0]?.price_final).toBe(100000);
  });
  it('CA-1.4 aplica el piso del 10 %', async () => {
    const item = (await service([discount(10000)]).priceProducts([{ product_id: id }])).items[0];
    expect(item?.price_final).toBe(10000);
    expect(item?.breakdown).toContainEqual({ type: 'cap', label: 'tope 90 %', applied: true });
  });
  it('CA-1.5 devuelve 50 resultados', async () => {
    expect((await service().priceProducts(Array.from({ length: 50 }, () => ({ product_id: id })))).items).toHaveLength(50);
  });
  it('CA-1.6 omite precio anterior sin historial', async () => {
    expect((await service().priceProducts([{ product_id: id }])).items[0]?.price_before).toBeNull();
  });
  it('CA-1.6 muestra precio anterior con historial coincidente', async () => {
    expect((await service([], [{ product_id: id, variant_id: null, price_list: 100000 }]).priceProducts([{ product_id: id }])).items[0]?.price_before).toBe(100000);
  });
  it('CA-1.7 conserva el lote si falta un producto', async () => {
    const items = (await service().priceProducts([{ product_id: id }, { product_id: '00000000-0000-4000-8000-000000000003' }])).items;
    expect(items[0]?.error).toBeUndefined();
    expect(items[1]?.error).toBe('NOT_FOUND');
  });
});
