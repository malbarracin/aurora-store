import { describe, expect, it } from 'vitest';
import { applyPriceFloor, directDiscountAmount, quantityPromotionSavings } from './pricing-rules';

describe('reglas de precios en centavos', () => {
  it.each([
    [100000, 'percentage', 2000, 20000],
    [999, 'percentage', 1500, 149],
    [100, 'fixed_amount', 25, 25],
    [100, 'fixed_amount', 150, 100],
  ] as const)('calcula descuento directo %#', (price, type, value, expected) => {
    expect(directDiscountAmount(price, type, value)).toBe(expected);
  });

  it('CA-1.4 limita el precio al diez por ciento', () => {
    expect(applyPriceFloor(100000, 5000)).toBe(10000);
  });

  it.each([
    [3, 'quantity_3x2', 100],
    [5, 'quantity_3x2', 100],
    [6, 'quantity_3x2', 200],
    [1, 'quantity_2nd_half', 0],
    [2, 'quantity_2nd_half', 50],
    [4, 'quantity_2nd_half', 100],
  ] as const)('calcula promoción por cantidad %#', (quantity, type, expected) => {
    expect(quantityPromotionSavings(100, quantity, type)).toBe(expected);
  });

  it('redondea hacia abajo el descuento de la segunda unidad', () => {
    expect(quantityPromotionSavings(101, 2, 'quantity_2nd_half')).toBe(50);
  });
});
