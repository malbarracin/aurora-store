import { z } from 'zod';

/** Contratos de la gestión de promociones (`/admin/*`): lo que manda el backoffice y lo que recibe. */

const id = z.string().uuid();
const date = z.string().datetime({ offset: true });
const INT_MAX = 2_147_483_647;
const amount = z.number().int().nonnegative().max(INT_MAX);
const positiveAmount = z.number().int().positive().max(INT_MAX);

export const DISCOUNT_TYPES = ['percentage', 'fixed_amount', 'quantity_3x2', 'quantity_2nd_half'] as const;
export const DISCOUNT_SCOPES = ['product', 'variant', 'category', 'collection'] as const;
export const CAMPAIGN_THEMES = ['default', 'black_friday', 'cyber_monday', 'hot_sale'] as const;
/** `percentage` se expresa en puntos básicos: 10000 = 100 %. */
export const PERCENTAGE_MAX_VALUE = 10_000;

const discountFields = {
  type: z.enum(DISCOUNT_TYPES),
  /** Puntos básicos (1–10000) si es `percentage`; centavos (> 0) si es `fixed_amount`; no se usa en las de cantidad. */
  value: amount,
  scope: z.enum(DISCOUNT_SCOPES),
  scope_id: id,
  starts_at: date,
  ends_at: date.nullable(),
  campaign_id: id.nullable(),
  non_combinable: z.boolean(),
};

export const CreateDiscountRequestSchema = z.strictObject({
  ...discountFields,
  ends_at: discountFields.ends_at.optional(),
  campaign_id: discountFields.campaign_id.optional(),
  non_combinable: discountFields.non_combinable.optional(),
});
export type CreateDiscountRequest = z.infer<typeof CreateDiscountRequestSchema>;

export const UpdateDiscountRequestSchema = z.strictObject(discountFields).partial();
export type UpdateDiscountRequest = z.infer<typeof UpdateDiscountRequestSchema>;

const bannerFields = z.strictObject({
  /** Ruta del sitio (`/images/bf.jpg`) o dirección `https://`. */
  image_url: z.string().min(1).max(2048).regex(/^(?:\/(?!\/)|https:\/\/)\S*$/).nullable().optional(),
  text: z.string().min(1).max(200).nullable().optional(),
  /** Solo rutas internas; el servidor responde 422 `INVALID_HREF` si no lo es. */
  href: z.string().min(1).max(2048).nullable().optional(),
});

const campaignFields = {
  name: z.string().trim().min(1).max(100),
  slug: z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  starts_at: date,
  ends_at: date,
  banner: bannerFields,
  /** Uno de `CAMPAIGN_THEMES`; el servidor responde 422 `INVALID_THEME` si no lo es. */
  theme: z.string().min(1).max(50),
  non_combinable: z.boolean(),
};

export const CreateCampaignRequestSchema = z.strictObject({
  ...campaignFields,
  banner: campaignFields.banner.optional(),
  theme: campaignFields.theme.optional(),
  non_combinable: campaignFields.non_combinable.optional(),
});
export type CreateCampaignRequest = z.infer<typeof CreateCampaignRequestSchema>;

export const UpdateCampaignRequestSchema = z.strictObject(campaignFields).partial();
export type UpdateCampaignRequest = z.infer<typeof UpdateCampaignRequestSchema>;

export const AdminCampaignSchema = z.object({
  id,
  name: z.string(),
  slug: z.string(),
  starts_at: date,
  ends_at: date,
  banner: z.object({ image_url: z.string().nullable(), text: z.string().nullable(), href: z.string().nullable() }),
  theme: z.enum(CAMPAIGN_THEMES),
  status: z.enum(['upcoming', 'active', 'ended']),
  non_combinable: z.boolean(),
});
export type AdminCampaign = z.infer<typeof AdminCampaignSchema>;

export const AssociateDiscountRequestSchema = z.strictObject({ discount_id: id });
export type AssociateDiscountRequest = z.infer<typeof AssociateDiscountRequestSchema>;

export const CampaignDiscountLinkSchema = z.object({ campaign_id: id, discount_id: id });
export type CampaignDiscountLink = z.infer<typeof CampaignDiscountLinkSchema>;

export const COUPON_MAX_CATEGORIES = 50;

const couponFields = {
  code: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{2,31}$/),
  type: z.enum(['percentage', 'fixed_amount']),
  /** Puntos básicos (1–10000) si es `percentage`; centavos si es `fixed_amount`. */
  value: positiveAmount,
  min_amount: amount.nullable(),
  max_uses: positiveAmount.nullable(),
  max_uses_per_customer: positiveAmount.nullable(),
  first_purchase_only: z.boolean(),
  category_ids: z.array(id).max(COUPON_MAX_CATEGORIES),
  starts_at: date,
  expires_at: date.nullable(),
};

export const CreateCouponRequestSchema = z.strictObject({
  ...couponFields,
  min_amount: couponFields.min_amount.optional(),
  max_uses: couponFields.max_uses.optional(),
  max_uses_per_customer: couponFields.max_uses_per_customer.optional(),
  first_purchase_only: couponFields.first_purchase_only.optional(),
  category_ids: couponFields.category_ids.optional(),
  expires_at: couponFields.expires_at.optional(),
});
export type CreateCouponRequest = z.infer<typeof CreateCouponRequestSchema>;

/** `active: false` da de baja el cupón (no hay borrado). */
export const UpdateCouponRequestSchema = z.strictObject({ ...couponFields, active: z.boolean() }).partial();
export type UpdateCouponRequest = z.infer<typeof UpdateCouponRequestSchema>;

export const CreateFlashOfferRequestSchema = z.strictObject({
  product_id: id,
  variant_id: id.nullable().optional(),
  discount_id: id,
  stock: positiveAmount,
  starts_at: date,
  ends_at: date,
});
export type CreateFlashOfferRequest = z.infer<typeof CreateFlashOfferRequestSchema>;

export const UpdateFlashOfferRequestSchema = z
  .strictObject({ discount_id: id, stock: positiveAmount, starts_at: date, ends_at: date })
  .partial();
export type UpdateFlashOfferRequest = z.infer<typeof UpdateFlashOfferRequestSchema>;

export const AdminFlashOfferSchema = z.object({
  id,
  product_id: id,
  variant_id: id.nullable(),
  discount_id: id,
  campaign_id: id.nullable(),
  stock: z.number().int().positive(),
  stock_sold: z.number().int().nonnegative(),
  starts_at: date,
  ends_at: date,
  status: z.enum(['upcoming', 'active', 'sold_out', 'ended']),
});
export type AdminFlashOffer = z.infer<typeof AdminFlashOfferSchema>;

/** Body de `POST /internal/promotions/flash-stock/decrement` (E6 Checkout). */
export const DecrementFlashStockRequestSchema = z.strictObject({
  flash_offer_id: id,
  quantity: z.number().int().positive().max(INT_MAX),
  order_id: id,
});
export type DecrementFlashStockRequest = z.infer<typeof DecrementFlashStockRequestSchema>;

export const DecrementFlashStockResponseSchema = z.object({
  stock_remaining: z.number().int().nonnegative(),
});
export type DecrementFlashStockResponse = z.infer<typeof DecrementFlashStockResponseSchema>;

export const PricingPreviewQuerySchema = z.object({
  product_id: id,
  variant_id: id.optional(),
  /** Fecha ISO-8601 con zona (`2026-11-29T03:00:00Z`). */
  at: z.string().min(1).max(40),
});
export type PricingPreviewQuery = z.infer<typeof PricingPreviewQuerySchema>;

export const DISCOUNT_IMPORT_MAX_ROWS = 1000;
export const DISCOUNT_IMPORT_HEADER = [
  'type',
  'value',
  'scope',
  'scope_id',
  'starts_at',
  'ends_at',
  'campaign_id',
  'non_combinable',
] as const;

export const DiscountImportRowErrorSchema = z.object({
  /** Línea del archivo (el encabezado es la 1). */
  row: z.number().int().positive(),
  field: z.string(),
  reason: z.string(),
});
export type DiscountImportRowError = z.infer<typeof DiscountImportRowErrorSchema>;

export const DiscountImportAcceptedSchema = z.object({
  job_id: id,
  status: z.literal('accepted'),
  message: z.string(),
});
export type DiscountImportAccepted = z.infer<typeof DiscountImportAcceptedSchema>;

export const DiscountImportStatusSchema = z.object({
  job_id: id,
  status: z.enum(['processing', 'completed', 'failed']),
  total_rows: z.number().int().nonnegative(),
  imported: z.number().int().nonnegative(),
  errors: z.array(DiscountImportRowErrorSchema),
});
export type DiscountImportStatus = z.infer<typeof DiscountImportStatusSchema>;

export const InstallmentPlanSchema = z.object({
  count: z.number().int().min(2).max(36),
  min_amount: amount.nullable(),
});
export type InstallmentPlan = z.infer<typeof InstallmentPlanSchema>;
