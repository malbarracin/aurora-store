import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { productPricingCacheKey } from '../promotions.constants';
import { PromotionsCacheService } from './promotions-cache.service';

export interface ScopeRef {
  scope: 'product' | 'variant' | 'category' | 'collection';
  scope_id: string;
}

const DELETE_BATCH = 200;

function scopeFilter({ scope, scope_id }: ScopeRef): Prisma.ProductWhereInput {
  switch (scope) {
    case 'product':
      return { id: scope_id };
    case 'variant':
      return { variants: { some: { id: scope_id } } };
    case 'category':
      return { category_id: scope_id };
    case 'collection':
      return { collections: { some: { collection_id: scope_id } } };
  }
}

/** Borra de la caché los precios de los productos que toca un descuento, una campaña o una oferta relámpago. */
@Injectable()
export class PricingInvalidationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PromotionsCacheService) private readonly cache: PromotionsCacheService,
  ) {}

  /** Devuelve cuántas claves se invalidaron. */
  async forScopes(scopes: ScopeRef[]): Promise<number> {
    if (scopes.length === 0) return 0;
    return this.forProductsWhere({ OR: scopes.map(scopeFilter) });
  }

  async forProducts(productIds: string[]): Promise<number> {
    if (productIds.length === 0) return 0;
    return this.forProductsWhere({ id: { in: productIds } });
  }

  async forCampaign(campaignId: string): Promise<number> {
    const [discounts, offers] = await Promise.all([
      this.prisma.discount.findMany({ where: { campaign_id: campaignId }, select: { scope: true, scope_id: true } }),
      this.prisma.flashOffer.findMany({ where: { campaign_id: campaignId }, select: { product_id: true } }),
    ]);
    return this.forScopes([
      ...discounts,
      ...offers.map((offer) => ({ scope: 'product' as const, scope_id: offer.product_id })),
    ]);
  }

  private async forProductsWhere(where: Prisma.ProductWhereInput): Promise<number> {
    const products = await this.prisma.product.findMany({
      where,
      select: { id: true, variants: { select: { id: true } } },
    });
    const keys = products.flatMap((product) => [
      productPricingCacheKey(product.id, null),
      ...product.variants.map((variant) => productPricingCacheKey(product.id, variant.id)),
    ]);
    for (let start = 0; start < keys.length; start += DELETE_BATCH) {
      await Promise.all(keys.slice(start, start + DELETE_BATCH).map((key) => this.cache.del(key)));
    }
    return keys.length;
  }
}
