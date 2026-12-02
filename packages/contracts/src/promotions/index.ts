import { z } from 'zod';

const id = z.string().uuid();
const money = z.number().int().nonnegative();
/** Dinero que llega en un pedido: acotado al `Int` de la base. */
const requestMoney = money.max(2_147_483_647);
const date = z.string().datetime({ offset: true });
const discountType = z.enum(['percentage', 'fixed_amount']);

export const PricingProductItemSchema = z.object({
  product_id: id,
  variant_id: id.nullable().optional(),
  price_list: requestMoney.optional(),
});
export type PricingProductItem = z.infer<typeof PricingProductItemSchema>;

export const PricingProductsRequestSchema = z.object({
  items: z.array(PricingProductItemSchema).min(1).max(50),
});
export type PricingProductsRequest = z.infer<typeof PricingProductsRequestSchema>;

export const PRICING_CART_MAX_ITEMS = 100;
export const PRICING_CART_MAX_QUANTITY = 999;

export const PricingCartRequestSchema = z.object({
  items: z
    .array(PricingProductItemSchema.extend({ quantity: z.number().int().positive().max(PRICING_CART_MAX_QUANTITY) }))
    .min(1)
    .max(PRICING_CART_MAX_ITEMS),
  coupon_code: z.string().max(64).optional(),
  /** Código postal argentino: 4 dígitos o CPA (letra + 4 dígitos + 3 letras). */
  postal_code: z.string().regex(/^[A-Za-z]?\d{4}(?:[A-Za-z]{3})?$/).optional(),
});
export type PricingCartRequest = z.infer<typeof PricingCartRequestSchema>;

export const InstallmentSchema = z.object({ count: z.number().int().positive(), amount: money });
export type Installment = z.infer<typeof InstallmentSchema>;

export const FlashOfferSchema = z.object({ units_left: z.number().int().nonnegative(), ends_at: date });
export type FlashOffer = z.infer<typeof FlashOfferSchema>;

export const DiscountSchema = z.object({
  id, type: z.enum(['percentage', 'fixed_amount', 'quantity_3x2', 'quantity_2nd_half']),
  value: money, scope: z.enum(['product', 'variant', 'category', 'collection']), scope_id: id,
  starts_at: date, ends_at: date.nullable(), campaign_id: id.nullable(), non_combinable: z.boolean(),
});
export type Discount = z.infer<typeof DiscountSchema>;

export const CouponSchema = z.object({
  id, code: z.string(), type: discountType, value: money, min_amount: money.nullable(),
  max_uses: z.number().int().positive().nullable(), max_uses_per_customer: z.number().int().positive().nullable(),
  first_purchase_only: z.boolean(), category_ids: z.array(id), starts_at: date, expires_at: date.nullable(),
  active: z.boolean(), uses_count: z.number().int().nonnegative(),
});
export type Coupon = z.infer<typeof CouponSchema>;

export const CouponValidationSchema = z.discriminatedUnion('valid', [
  z.object({ valid: z.literal(true), discount_type: discountType, discount_value: money, discount_amount: money }),
  z.object({ valid: z.literal(false), reason: z.enum(['NOT_FOUND', 'EXPIRED', 'MAX_USES_REACHED', 'CUSTOMER_MAX_USES_REACHED', 'FIRST_PURCHASE_ONLY', 'BELOW_MINIMUM', 'NOT_COMBINABLE', 'NO_ELIGIBLE_ITEMS']), missing_amount: money.optional() }),
]);
export type CouponValidation = z.infer<typeof CouponValidationSchema>;

export const CampaignSchema = z.object({
  id, name: z.string(), slug: z.string(), starts_at: date, ends_at: date,
  banner: z.object({ image_url: z.string().nullable(), text: z.string().nullable(), href: z.string().nullable() }),
  theme: z.enum(['default', 'black_friday', 'cyber_monday', 'hot_sale']),
  status: z.enum(['upcoming', 'active', 'ended']),
});
export type Campaign = z.infer<typeof CampaignSchema>;

export const ProductPricingSchema = z.object({
  error: z.literal('NOT_FOUND').optional(),
  product_id: id, variant_id: id.nullable(), price_list: money, price_final: money, price_before: money.nullable(),
  discount_pct: z.number().nonnegative(), ribbon: z.string().nullable(), installments: z.array(InstallmentSchema),
  flash: FlashOfferSchema.nullable(),
  breakdown: z.array(z.object({ type: z.string(), label: z.string(), discount_pct: z.number().optional(), applied: z.boolean(), reason: z.string().optional() })),
});
export type ProductPricing = z.infer<typeof ProductPricingSchema>;

const promotion = z.object({ type: z.string(), label: z.string(), saved: money });
export const CartPricingSchema = z.object({
  line_items: z.array(z.object({
    product_id: id, variant_id: id.nullable(), quantity: z.number().int().positive(), qty_charged: z.number().nonnegative(),
    price_list: money, price_unit: money, price_line: money, discounts: z.array(z.unknown()),
    promotions: z.array(promotion), flash: FlashOfferSchema.nullable(),
  })),
  subtotal: money, discounts: z.array(z.unknown()), promotions: z.array(promotion),
  coupon: z.object({ code: z.string(), applied: z.boolean(), discount_amount: money.optional(), reason: z.string().optional(), missing_amount: money.optional() }).nullable(),
  shipping: z.object({ free: z.boolean(), amount: money, missing_for_free: money }), total: money,
  installments: z.array(InstallmentSchema),
});
export type CartPricing = z.infer<typeof CartPricingSchema>;
export * from './admin.js';
