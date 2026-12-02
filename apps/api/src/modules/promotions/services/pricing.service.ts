import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ProductPricingSchema } from '@aurora/contracts/promotions';
import type { PricingProductItem, ProductPricing } from '@aurora/contracts/promotions';
import { PrismaService } from '../../../prisma/prisma.service';
import { cacheKeyType, PromotionsMetricsService } from '../metrics/promotions.metrics';
import { productPricingCacheKey } from '../promotions.constants';
import { activeDiscountsWhere, discountInclude, type DiscountWithRelations } from './discount-query';
import {
  applyPriceFloor,
  installmentsFor,
  liveFlashOffer,
  percentageOf,
  rankDirectDiscounts,
  type PricingTarget,
  type RankedDiscount,
} from './pricing-rules';
import { PromotionsCacheService } from './promotions-cache.service';

const PRICE_HISTORY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const SCOPE_LABELS: Record<string, string> = {
  product: 'Descuento del producto',
  variant: 'Descuento de la variante',
  category: 'Descuento de la categoría',
  collection: 'Descuento de la colección',
};

export interface PricingOptions {
  /** Fecha para la que se calcula. Si se indica, no se lee ni se escribe la caché. */
  at?: Date;
}

interface PricedProduct {
  id: string;
  price_list: number;
  category_id: string;
  collections: Array<{ collection_id: string }>;
  variants: Array<{ id: string }>;
}

interface PriceHistoryRow {
  product_id: string;
  variant_id: string | null;
  price_list: number;
}

interface PricingContext {
  products: Map<string, PricedProduct>;
  discounts: DiscountWithRelations[];
  history: PriceHistoryRow[];
  installments: Array<{ count: number; min_amount: number | null }>;
}

type BreakdownEntry = ProductPricing['breakdown'][number];

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PromotionsCacheService) private readonly cache: PromotionsCacheService,
    @Optional() @Inject(PromotionsMetricsService) private readonly metrics?: PromotionsMetricsService,
  ) {}

  async priceProducts(items: PricingProductItem[], options: PricingOptions = {}): Promise<{ items: ProductPricing[] }> {
    const now = options.at ?? new Date();
    const useCache = options.at === undefined;
    const cached = useCache ? await this.readCache(items) : new Map<string, ProductPricing>();

    const results = new Map<number, ProductPricing>();
    const pending: Array<{ index: number; item: PricingProductItem }> = [];
    items.forEach((item, index) => {
      const hit = cached.get(cacheKey(item));
      if (hit) {
        results.set(index, hit);
        this.logCalculation(hit, true);
      } else {
        pending.push({ index, item });
      }
    });

    if (pending.length > 0) {
      const context = await this.loadContext(pending.map(({ item }) => item), now);
      const toStore = new Map<string, string>();
      for (const { index, item } of pending) {
        const pricing = this.priceItem(item, context, now);
        results.set(index, pricing);
        this.logCalculation(pricing, false);
        if (useCache && !pricing.error) toStore.set(cacheKey(item), JSON.stringify(pricing));
      }
      await Promise.all([...toStore].map(([key, value]) => this.cache.set(key, value)));
    }

    const priced = items.flatMap((_, index) => results.get(index) ?? []);
    this.logPriceMismatches(items, priced);
    return { items: priced };
  }

  /** El precio de lista del pedido nunca se usa para calcular: si no coincide con el catálogo queda registrado. */
  private logPriceMismatches(items: PricingProductItem[], priced: ProductPricing[]): void {
    const mismatched = items.filter((item, index) => {
      const pricing = priced[index];
      return item.price_list !== undefined && pricing && !pricing.error && item.price_list !== pricing.price_list;
    });
    if (mismatched.length === 0) return;
    this.logger.warn({
      msg: 'Precio de lista del pedido distinto al del catálogo: se ignoró',
      items: mismatched.length,
      product_ids: [...new Set(mismatched.map((item) => item.product_id))].slice(0, 5),
    });
  }

  private async readCache(items: PricingProductItem[]): Promise<Map<string, ProductPricing>> {
    const keys = [...new Set(items.map(cacheKey))];
    const values = await Promise.all(keys.map((key) => this.cache.get(key)));
    const hits = new Map<string, ProductPricing>();
    keys.forEach((key, position) => {
      const pricing = this.parseCached(key, values[position] ?? null);
      if (pricing) {
        hits.set(key, pricing);
        this.metrics?.recordCacheHit(cacheKeyType(key));
      } else {
        this.metrics?.recordCacheMiss(cacheKeyType(key));
      }
    });
    return hits;
  }

  private parseCached(key: string, raw: string | null): ProductPricing | null {
    if (raw === null) return null;
    try {
      const parsed = ProductPricingSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch (error) {
      this.logger.warn({ msg: 'Entrada de caché de precios ilegible', cache_key: key, error: errorName(error) });
      return null;
    }
    this.logger.warn({ msg: 'Entrada de caché de precios con forma inesperada', cache_key: key });
    return null;
  }

  private async loadContext(items: PricingProductItem[], now: Date): Promise<PricingContext> {
    const ids = [...new Set(items.map((item) => item.product_id))];
    const found: PricedProduct[] = await this.prisma.product.findMany({
      where: { id: { in: ids }, status: 'published' },
      select: {
        id: true,
        price_list: true,
        category_id: true,
        collections: { select: { collection_id: true } },
        variants: { select: { id: true } },
      },
    });
    const products = new Map(found.map((product) => [product.id, product]));
    const targets = items.flatMap((item) => {
      const product = products.get(item.product_id);
      return product ? [toTarget(product, item.variant_id ?? null)] : [];
    });
    if (targets.length === 0) return { products, discounts: [], history: [], installments: [] };

    const foundIds = [...products.keys()];
    const windowStart = new Date(now.getTime() - PRICE_HISTORY_WINDOW_MS);
    const [discounts, recent, previous, installments] = await Promise.all([
      this.prisma.discount.findMany({
        where: { ...activeDiscountsWhere(targets, now), type: { in: ['percentage', 'fixed_amount'] } },
        include: discountInclude,
      }),
      this.prisma.priceListHistory.findMany({
        where: { product_id: { in: foundIds }, recorded_at: { gte: windowStart, lte: now } },
        select: { product_id: true, variant_id: true, price_list: true },
      }),
      // El último precio registrado antes de la ventana seguía vigente al empezarla.
      this.prisma.priceListHistory.findMany({
        where: { product_id: { in: foundIds }, recorded_at: { lt: windowStart } },
        orderBy: { recorded_at: 'desc' },
        distinct: ['product_id', 'variant_id'],
        select: { product_id: true, variant_id: true, price_list: true },
      }),
      this.prisma.installment.findMany({ orderBy: { count: 'asc' }, select: { count: true, min_amount: true } }),
    ]);
    return { products, discounts, history: [...recent, ...previous], installments };
  }

  private priceItem(item: PricingProductItem, context: PricingContext, now: Date): ProductPricing {
    const variantId = item.variant_id ?? null;
    const product = context.products.get(item.product_id);
    if (!product || (variantId !== null && !product.variants.some((variant) => variant.id === variantId))) {
      return notFound(item);
    }

    // El precio de lista sale siempre del catálogo: el que manda el cliente no se usa para calcular.
    const priceList = product.price_list;
    const target = toTarget(product, variantId);
    const ranked = rankDirectDiscounts(context.discounts, target, priceList, now);
    const best = ranked[0];
    const uncapped = priceList - (best?.saved ?? 0);
    const priceFinal = applyPriceFloor(priceList, uncapped);
    const discountPct = percentageOf(priceList - priceFinal, priceList);
    const flash = best ? liveFlashOffer(best.discount.flash_offers, target, now) : null;

    const breakdown = ranked.map((entry, position) => breakdownEntry(entry, priceList, position === 0, best));
    if (priceFinal > uncapped) breakdown.push({ type: 'cap', label: 'tope 90 %', applied: true });

    return {
      product_id: product.id,
      variant_id: variantId,
      price_list: priceList,
      price_final: priceFinal,
      price_before: wasInForce(context.history, target, priceList) ? priceList : null,
      discount_pct: discountPct,
      ribbon: discountPct > 0 ? `${discountPct} % OFF` : null,
      installments: installmentsFor(context.installments, priceFinal),
      flash: flash ? { units_left: flash.stock - flash.stock_sold, ends_at: flash.ends_at.toISOString() } : null,
      breakdown,
    };
  }

  private logCalculation(pricing: ProductPricing, cacheHit: boolean): void {
    this.logger.debug({
      msg: 'Precio calculado',
      product_id: pricing.product_id,
      variant_id: pricing.variant_id,
      discount_applied: pricing.breakdown.find((entry) => entry.applied)?.type ?? null,
      price_final: pricing.price_final,
      cache_hit: cacheHit,
      cache_key: productPricingCacheKey(pricing.product_id, pricing.variant_id),
    });
  }
}

function cacheKey(item: PricingProductItem): string {
  return productPricingCacheKey(item.product_id, item.variant_id);
}

function toTarget(product: PricedProduct, variantId: string | null): PricingTarget {
  return {
    product_id: product.id,
    variant_id: variantId,
    category_id: product.category_id,
    collection_ids: product.collections.map((entry) => entry.collection_id),
  };
}

function notFound(item: PricingProductItem): ProductPricing {
  return {
    error: 'NOT_FOUND',
    product_id: item.product_id,
    variant_id: item.variant_id ?? null,
    price_list: 0,
    price_final: 0,
    price_before: null,
    discount_pct: 0,
    ribbon: null,
    installments: [],
    flash: null,
    breakdown: [],
  };
}

function breakdownEntry(
  entry: RankedDiscount<DiscountWithRelations>,
  priceList: number,
  applied: boolean,
  winner: RankedDiscount<DiscountWithRelations> | undefined,
): BreakdownEntry {
  const { discount, saved } = entry;
  const base: BreakdownEntry = {
    type: discount.campaign ? 'campaign_discount' : `${discount.scope}_discount`,
    label: discount.campaign?.name ?? SCOPE_LABELS[discount.scope] ?? 'Descuento',
    discount_pct: percentageOf(saved, priceList),
    applied,
  };
  if (applied) return base;
  return { ...base, reason: winner?.discount.campaign ? 'superado por campaña' : 'superado por un descuento mayor' };
}

/** RN-4: el precio de lista se muestra como "antes" solo si estuvo vigente en los últimos 30 días. */
function wasInForce(history: PriceHistoryRow[], target: PricingTarget, priceList: number): boolean {
  return history.some(
    (row) =>
      row.product_id === target.product_id &&
      (row.variant_id === null || row.variant_id === target.variant_id) &&
      row.price_list === priceList,
  );
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'UnknownError';
}
