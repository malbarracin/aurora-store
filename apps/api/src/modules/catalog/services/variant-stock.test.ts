import { describe, expect, it } from 'vitest';
import { toProductVariant } from './variant-stock';

describe('toProductVariant', () => {
  it('CA-3.4 marks in_stock false when stock_on_hand is 0', () => {
    const variant = toProductVariant({
      id: 'v1',
      sku: 'SKU-0',
      color: 'negro',
      size: '38',
      stock_on_hand: 0,
      stock_reserved: 0,
    });
    expect(variant.stock_available).toBe(0);
    expect(variant.in_stock).toBe(false);
    expect(variant.low_stock).toBe(false);
  });

  it('CA-3.4 sets low_stock when stock_available is between 1 and 3', () => {
    const variant = toProductVariant({
      id: 'v2',
      sku: 'SKU-2',
      color: null,
      size: null,
      stock_on_hand: 5,
      stock_reserved: 3,
    });
    expect(variant.stock_available).toBe(2);
    expect(variant.in_stock).toBe(true);
    expect(variant.low_stock).toBe(true);
  });
});
