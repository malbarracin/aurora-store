/** Nombre de la cola BullMQ del motor de promociones. */
export const PROMOTIONS_QUEUE = 'promotions';

export const PROMOTIONS_JOBS = {
  EVENT: 'promotions.event',
  CATALOG_EVENT: 'promotions.catalog-event',
  CAMPAIGN_TRANSITIONS: 'promotions.campaign-transitions',
  CSV_IMPORT: 'promotions.csv-import',
} as const;

export type PromotionsJobName = (typeof PROMOTIONS_JOBS)[keyof typeof PROMOTIONS_JOBS];

export function productPricingCacheKey(productId: string, variantId?: string | null): string {
  return `pricing:product:${productId}:${variantId ?? '_'}`;
}

/** Listado de ofertas vigentes, completo y ordenado; se pagina al responder. */
export function offersCacheKey(categorySlug?: string): string {
  return `pricing:offers:${categorySlug ?? '_'}`;
}

/** Productos de una campaña con su precio; el estado va en la clave para recalcular cuando arranca o termina. */
export function campaignProductsCacheKey(slug: string, status: string): string {
  return `pricing:campaign:${slug}:${status}:products`;
}

/** Límite de pedidos que prueban un cupón, por IP. */
export const COUPON_THROTTLE = { limit: 20, ttlMs: 60_000 } as const;
