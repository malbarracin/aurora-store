import { Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CAMPAIGN_PRODUCTS_LIMIT, OfferSchema } from '@aurora/contracts/promotions';
import type {
  Campaign,
  CampaignDetail,
  CampaignList,
  Offer,
  OffersQuery,
  OffersResponse,
  PricingProductItem,
  ProductPricing,
} from '@aurora/contracts/promotions';
import type { Campaign as CampaignRow, Prisma } from '@prisma/client';
import { z } from 'zod';
import type { Environment } from '../../../config/env';
import { PrismaService } from '../../../prisma/prisma.service';
import { DATE_PROVIDER, type DateProvider } from '../clock';
import { cacheKeyType, PromotionsMetricsService } from '../metrics/promotions.metrics';
import { campaignProductsCacheKey, offersCacheKey } from '../promotions.constants';
import { isCampaignLive } from './pricing-rules';
import { PricingService } from './pricing.service';
import { PromotionsCacheService } from './promotions-cache.service';

const UPCOMING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CAMPAIGN_LIST_LIMIT = 50;
const SLUG_MAX_LENGTH = 100;
const OffersListSchema = z.array(OfferSchema);

/** A qué apunta un descuento: alcanza para saber qué productos toca. */
interface ScopeRef {
  scope: string;
  scope_id: string;
}

interface ListedProduct {
  id: string;
  name: string;
  slug: string;
  variants: Array<{ id: string }>;
}

@Injectable()
export class CampaignService {
  private readonly logger = new Logger(CampaignService.name);
  private readonly listingTtl: number;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(PromotionsCacheService) private readonly cache: PromotionsCacheService,
    @Inject(ConfigService) config: ConfigService<Environment, true>,
    @Inject(DATE_PROVIDER) private readonly clock: DateProvider,
    @Optional() @Inject(PromotionsMetricsService) private readonly metrics?: PromotionsMetricsService,
  ) {
    this.listingTtl = config.get('PROMOTIONS_CACHE_TTL_CAMPAIGN', { infer: true });
  }

  /** Campañas que están corriendo en este instante: mandan las fechas, no el estado guardado. */
  async active(): Promise<CampaignList> {
    const now = this.clock.now();
    const campaigns = await this.prisma.campaign.findMany({
      where: { starts_at: { lte: now }, ends_at: { gt: now }, status: { not: 'ended' } },
      orderBy: [{ starts_at: 'asc' }, { slug: 'asc' }],
      take: CAMPAIGN_LIST_LIMIT,
    });
    return { items: campaigns.map((campaign) => toCampaign(campaign, now)) };
  }

  /** Campañas que empiezan dentro de los próximos 7 días. */
  async upcoming(): Promise<CampaignList> {
    const now = this.clock.now();
    const campaigns = await this.prisma.campaign.findMany({
      where: { starts_at: { gt: now, lte: new Date(now.getTime() + UPCOMING_WINDOW_MS) }, status: { not: 'ended' } },
      orderBy: [{ starts_at: 'asc' }, { slug: 'asc' }],
      take: CAMPAIGN_LIST_LIMIT,
    });
    return { items: campaigns.map((campaign) => toCampaign(campaign, now)) };
  }

  async bySlug(slug: string): Promise<CampaignDetail> {
    const now = this.clock.now();
    const campaign =
      slug.length <= SLUG_MAX_LENGTH
        ? await this.prisma.campaign.findUnique({
            where: { slug },
            include: { discounts: { select: { scope: true, scope_id: true } }, flash_offers: { select: { product_id: true } } },
          })
        : null;
    if (!campaign) throw new NotFoundException('Campaña no encontrada');

    const summary = toCampaign(campaign, now);
    const scopes: ScopeRef[] = [
      ...campaign.discounts,
      ...campaign.flash_offers.map((offer) => ({ scope: 'product', scope_id: offer.product_id })),
    ];
    // El estado va en la clave: cuando la campaña arranca o termina, los precios se calculan de nuevo.
    const products = await this.cached(campaignProductsCacheKey(campaign.slug, summary.status), () =>
      this.priceListing(scopes, now),
    );
    return {
      ...summary,
      non_combinable: campaign.non_combinable,
      products: products.slice(0, CAMPAIGN_PRODUCTS_LIMIT).map(toCampaignProduct),
      products_total: products.length,
    };
  }

  /** Productos con descuento vigente, del mayor porcentaje al menor. */
  async offers(query: OffersQuery): Promise<OffersResponse> {
    const now = this.clock.now();
    const all = await this.cached(offersCacheKey(query.category), () => this.discountedNow(now, query.category));
    const start = (query.page - 1) * query.limit;
    return { items: all.slice(start, start + query.limit), total: all.length, page: query.page, limit: query.limit };
  }

  private async discountedNow(now: Date, categorySlug?: string): Promise<Offer[]> {
    const discounts = await this.prisma.discount.findMany({
      where: {
        type: { in: ['percentage', 'fixed_amount'] },
        starts_at: { lte: now },
        OR: [{ ends_at: null }, { ends_at: { gt: now } }],
      },
      select: { scope: true, scope_id: true, campaign: true },
    });
    const live = discounts.filter((discount) => isCampaignLive(discount.campaign, now));
    const listing = await this.priceListing(live, now, categorySlug);
    return listing.filter((offer) => offer.price_final < offer.price_list);
  }

  /**
   * Precio de cada producto publicado que tocan esos descuentos, del mayor descuento al menor.
   * Un producto con variantes en oferta se lista una vez, con su mejor precio.
   */
  private async priceListing(scopes: ScopeRef[], now: Date, categorySlug?: string): Promise<Offer[]> {
    const ids = (scope: string) => [...new Set(scopes.filter((ref) => ref.scope === scope).map((ref) => ref.scope_id))];
    const variantIds = ids('variant');
    const touched: Prisma.ProductWhereInput[] = [
      { id: { in: ids('product') } },
      { category_id: { in: ids('category') } },
      { collections: { some: { collection_id: { in: ids('collection') } } } },
      { variants: { some: { id: { in: variantIds } } } },
    ];
    if (scopes.length === 0) return [];

    const products: ListedProduct[] = await this.prisma.product.findMany({
      where: { status: 'published', ...(categorySlug ? { category: { slug: categorySlug } } : {}), OR: touched },
      select: { id: true, name: true, slug: true, variants: { where: { id: { in: variantIds } }, select: { id: true } } },
    });
    if (products.length === 0) return [];

    const items: PricingProductItem[] = products.flatMap((product) => [
      { product_id: product.id },
      ...product.variants.map((variant) => ({ product_id: product.id, variant_id: variant.id })),
    ]);
    // Con fecha explícita el motor calcula para el reloj inyectado, sin pasar por la caché por producto.
    const priced = await this.pricing.priceProducts(items, { at: now });
    const best = bestPriceByProduct(priced.items);

    return products
      .flatMap((product) => {
        const price = best.get(product.id);
        return price ? [toOffer(product, price)] : [];
      })
      .sort((a, b) => b.discount_pct - a.discount_pct || a.slug.localeCompare(b.slug));
  }

  private async cached(key: string, compute: () => Promise<Offer[]>): Promise<Offer[]> {
    const hit = this.parseCached(key, await this.cache.get(key));
    if (hit) {
      this.metrics?.recordCacheHit(cacheKeyType(key));
      return hit;
    }
    this.metrics?.recordCacheMiss(cacheKeyType(key));
    const fresh = await compute();
    await this.cache.set(key, JSON.stringify(fresh), this.listingTtl);
    return fresh;
  }

  private parseCached(key: string, raw: string | null): Offer[] | null {
    if (raw === null) return null;
    try {
      const parsed = OffersListSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    } catch (error) {
      this.logger.warn({ msg: 'Listado en caché ilegible', cache_key: key, error: error instanceof Error ? error.name : 'UnknownError' });
      return null;
    }
    this.logger.warn({ msg: 'Listado en caché con forma inesperada', cache_key: key });
    return null;
  }
}

/** RN-5: el estado sale de comparar el instante actual con las fechas; `ended` guardado es un cierre manual. */
export function campaignStatusAt(campaign: Pick<CampaignRow, 'starts_at' | 'ends_at' | 'status'>, now: Date): Campaign['status'] {
  if (campaign.status === 'ended' || campaign.ends_at <= now) return 'ended';
  return campaign.starts_at <= now ? 'active' : 'upcoming';
}

function toCampaign(campaign: CampaignRow, now: Date): Campaign {
  return {
    id: campaign.id,
    name: campaign.name,
    slug: campaign.slug,
    starts_at: campaign.starts_at.toISOString(),
    ends_at: campaign.ends_at.toISOString(),
    banner: { image_url: campaign.banner_image_url, text: campaign.banner_text, href: campaign.banner_href },
    theme: campaign.theme,
    status: campaignStatusAt(campaign, now),
  };
}

/** El precio con mayor descuento de cada producto; a igual descuento gana el del producto sin variante. */
function bestPriceByProduct(priced: ProductPricing[]): Map<string, ProductPricing> {
  const best = new Map<string, ProductPricing>();
  for (const price of priced) {
    if (price.error) continue;
    const current = best.get(price.product_id);
    if (!current || price.discount_pct > current.discount_pct) best.set(price.product_id, price);
  }
  return best;
}

function toOffer(product: ListedProduct, price: ProductPricing): Offer {
  return {
    product_id: product.id,
    variant_id: price.variant_id,
    name: product.name,
    slug: product.slug,
    price_list: price.price_list,
    price_final: price.price_final,
    discount_pct: price.discount_pct,
    ribbon: price.ribbon,
    flash: price.flash,
  };
}

function toCampaignProduct(offer: Offer): CampaignDetail['products'][number] {
  return {
    product_id: offer.product_id,
    variant_id: offer.variant_id,
    price_list: offer.price_list,
    price_final: offer.price_final,
    discount_pct: offer.discount_pct,
    ribbon: offer.ribbon,
    flash: offer.flash,
  };
}
