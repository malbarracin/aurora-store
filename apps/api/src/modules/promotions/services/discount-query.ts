import type { Prisma } from '@prisma/client';
import type { PricingTarget } from './pricing-rules';

export const discountInclude = { campaign: true, flash_offers: true } satisfies Prisma.DiscountInclude;
export type DiscountWithRelations = Prisma.DiscountGetPayload<{ include: typeof discountInclude }>;

function unique(values: Array<string | null>): string[] {
  return [...new Set(values.filter((value): value is string => value !== null))];
}

/** Descuentos vigentes en `now` cuyo ámbito toca a alguno de los productos pedidos. */
export function activeDiscountsWhere(targets: PricingTarget[], now: Date): Prisma.DiscountWhereInput {
  return {
    starts_at: { lte: now },
    AND: [
      { OR: [{ ends_at: null }, { ends_at: { gt: now } }] },
      {
        OR: [
          { scope: 'product', scope_id: { in: unique(targets.map((target) => target.product_id)) } },
          { scope: 'variant', scope_id: { in: unique(targets.map((target) => target.variant_id)) } },
          { scope: 'category', scope_id: { in: unique(targets.map((target) => target.category_id)) } },
          { scope: 'collection', scope_id: { in: unique(targets.flatMap((target) => target.collection_ids)) } },
        ],
      },
    ],
  };
}
