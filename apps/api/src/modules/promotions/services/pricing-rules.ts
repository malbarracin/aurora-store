/** Reglas puras del motor de precios. Dinero en centavos enteros; porcentajes en puntos básicos. */

export type DirectDiscountType = 'percentage' | 'fixed_amount';
export type QuantityPromotionType = 'quantity_3x2' | 'quantity_2nd_half';

const DIRECT_TYPES: readonly string[] = ['percentage', 'fixed_amount'];
const QUANTITY_TYPES: readonly string[] = ['quantity_3x2', 'quantity_2nd_half'];

/** Lo que el motor necesita saber de un producto para decidir qué descuentos le tocan. */
export interface PricingTarget {
  product_id: string;
  variant_id: string | null;
  category_id: string;
  collection_ids: string[];
}

export interface CampaignWindow {
  name: string;
  starts_at: Date;
  ends_at: Date;
  status: string;
  non_combinable: boolean;
}

export interface FlashOfferState {
  product_id: string;
  variant_id: string | null;
  starts_at: Date;
  ends_at: Date;
  status: string;
  stock: number;
  stock_sold: number;
}

export interface DiscountRule {
  type: string;
  value: number;
  scope: string;
  scope_id: string;
  non_combinable: boolean;
  campaign: CampaignWindow | null;
  flash_offers?: FlashOfferState[];
}

export function isDirectDiscount(type: string): type is DirectDiscountType {
  return DIRECT_TYPES.includes(type);
}

export function isQuantityPromotion(type: string): type is QuantityPromotionType {
  return QUANTITY_TYPES.includes(type);
}

export function directDiscountAmount(priceList: number, type: DirectDiscountType, value: number): number {
  const amount = type === 'percentage' ? Math.floor((priceList * value) / 10_000) : value;
  return Math.min(priceList, amount);
}

/** El precio final nunca baja del 10 % del precio de lista. */
export function applyPriceFloor(priceList: number, priceAfterDiscount: number): number {
  return Math.max(Math.floor(priceList / 10), priceAfterDiscount);
}

export function quantityPromotionSavings(unitPrice: number, quantity: number, type: QuantityPromotionType): number {
  if (type === 'quantity_3x2') return Math.floor(quantity / 3) * unitPrice;
  return Math.floor(quantity / 2) * Math.floor(unitPrice / 2);
}

/** Porcentaje con dos decimales, redondeado hacia abajo. */
export function percentageOf(amount: number, total: number): number {
  return total > 0 ? Math.floor((amount * 10_000) / total) / 100 : 0;
}

export function matchesScope(discount: Pick<DiscountRule, 'scope' | 'scope_id'>, target: PricingTarget): boolean {
  switch (discount.scope) {
    case 'product':
      return discount.scope_id === target.product_id;
    case 'variant':
      return target.variant_id !== null && discount.scope_id === target.variant_id;
    case 'category':
      return discount.scope_id === target.category_id;
    case 'collection':
      return target.collection_ids.includes(discount.scope_id);
    default:
      return false;
  }
}

/** Un descuento sin campaña siempre pasa; con campaña, solo dentro de sus fechas. */
export function isCampaignLive(campaign: CampaignWindow | null, now: Date): boolean {
  return !campaign || (campaign.starts_at <= now && campaign.ends_at > now && campaign.status !== 'ended');
}

export function liveFlashOffer(
  offers: FlashOfferState[] | undefined,
  target: PricingTarget,
  now: Date,
): FlashOfferState | null {
  const live = (offers ?? []).find(
    (offer) =>
      offer.product_id === target.product_id &&
      (offer.variant_id === null || offer.variant_id === target.variant_id) &&
      offer.starts_at <= now &&
      offer.ends_at > now &&
      offer.status !== 'sold_out' &&
      offer.status !== 'ended' &&
      offer.stock_sold < offer.stock,
  );
  return live ?? null;
}

/** Un descuento atado a ofertas relámpago solo vale mientras alguna siga viva para ese producto. */
function isFlashGateOpen(discount: DiscountRule, target: PricingTarget, now: Date): boolean {
  return !discount.flash_offers?.length || liveFlashOffer(discount.flash_offers, target, now) !== null;
}

export function isApplicable(discount: DiscountRule, target: PricingTarget, now: Date): boolean {
  return matchesScope(discount, target) && isCampaignLive(discount.campaign, now) && isFlashGateOpen(discount, target, now);
}

export interface RankedDiscount<T extends DiscountRule> {
  discount: T;
  saved: number;
}

/** Descuentos directos que aplican al producto, del que más ahorra al que menos. Gana el primero. */
export function rankDirectDiscounts<T extends DiscountRule>(
  discounts: T[],
  target: PricingTarget,
  priceList: number,
  now: Date,
): RankedDiscount<T>[] {
  const ranked: RankedDiscount<T>[] = [];
  for (const discount of discounts) {
    if (isDirectDiscount(discount.type) && isApplicable(discount, target, now)) {
      ranked.push({ discount, saved: directDiscountAmount(priceList, discount.type, discount.value) });
    }
  }
  return ranked.sort((a, b) => b.saved - a.saved);
}

export interface RankedPromotion<T extends DiscountRule> {
  promotion: T;
  type: QuantityPromotionType;
  saved: number;
}

/** La promoción por cantidad que más ahorra para esa línea, o null si ninguna ahorra. */
export function bestQuantityPromotion<T extends DiscountRule>(
  discounts: T[],
  target: PricingTarget,
  unitPrice: number,
  quantity: number,
  now: Date,
): RankedPromotion<T> | null {
  let best: RankedPromotion<T> | null = null;
  for (const promotion of discounts) {
    if (!isQuantityPromotion(promotion.type) || !isApplicable(promotion, target, now)) continue;
    const saved = quantityPromotionSavings(unitPrice, quantity, promotion.type);
    if (saved > 0 && (!best || saved > best.saved)) best = { promotion, type: promotion.type, saved };
  }
  return best;
}

/** No se combina con cupones si lo dice el descuento o su campaña. */
export function isNonCombinable(discount: DiscountRule): boolean {
  return discount.non_combinable === true || discount.campaign?.non_combinable === true;
}

export function installmentsFor(
  plans: Array<{ count: number; min_amount: number | null }>,
  total: number,
): Array<{ count: number; amount: number }> {
  return plans
    .filter((plan) => plan.min_amount === null || total >= plan.min_amount)
    .map((plan) => ({ count: plan.count, amount: Math.floor(total / plan.count) }));
}
