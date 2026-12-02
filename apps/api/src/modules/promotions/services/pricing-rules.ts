/** Cálculos de dinero en centavos; los porcentajes se expresan en puntos básicos. */
export function directDiscountAmount(
  priceList: number,
  type: 'percentage' | 'fixed_amount',
  value: number,
): number {
  const amount = type === 'percentage' ? Math.floor((priceList * value) / 10_000) : value;
  return Math.min(priceList, amount);
}

export function applyPriceFloor(priceList: number, priceAfterDiscount: number): number {
  return Math.max(Math.floor(priceList / 10), priceAfterDiscount);
}

export function quantityPromotionSavings(
  unitPrice: number,
  quantity: number,
  type: 'quantity_3x2' | 'quantity_2nd_half',
): number {
  if (type === 'quantity_3x2') return Math.floor(quantity / 3) * unitPrice;
  return Math.floor(quantity / 2) * Math.floor(unitPrice / 2);
}
