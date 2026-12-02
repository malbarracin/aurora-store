import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CampaignDetailSchema, CampaignListSchema, OffersResponseSchema } from '@aurora/contracts/promotions';
import type { PricingProductItem, ProductPricing } from '@aurora/contracts/promotions';
import { describe, expect, it, vi } from 'vitest';
import type { Environment } from '../../../config/env';
import type { PrismaService } from '../../../prisma/prisma.service';
import { CAMPAIGN_TIME_ZONE } from '../clock';
import { CampaignService, campaignStatusAt } from './campaign.service';
import type { PricingService } from './pricing.service';
import type { PromotionsCacheService } from './promotions-cache.service';

/** 00:00 del 29/11/2026 en Argentina (UTC-3). */
const BLACK_FRIDAY_START = new Date('2026-11-29T03:00:00Z');
const BLACK_FRIDAY_END = new Date('2026-11-30T03:00:00Z');
const CAMPAIGN_ID = '00000000-0000-4000-8000-0000000000bf';
const CATEGORY_ID = '00000000-0000-4000-8000-0000000000ca';
const LISTING_TTL = 30;

const productId = (n: number) => `00000000-0000-4000-8000-00000000010${n}`;
const variantId = (n: number) => `00000000-0000-4000-8000-00000000020${n}`;

function blackFriday(overrides: Record<string, unknown> = {}) {
  return {
    id: CAMPAIGN_ID,
    name: 'Black Friday',
    slug: 'black-friday',
    starts_at: BLACK_FRIDAY_START,
    ends_at: BLACK_FRIDAY_END,
    banner_image_url: '/images/black-friday.jpg',
    banner_text: 'Hasta 50 % OFF en toda la tienda',
    banner_href: '/campanas/black-friday',
    theme: 'black_friday',
    non_combinable: true,
    status: 'upcoming',
    discounts: [{ scope: 'category', scope_id: CATEGORY_ID }],
    flash_offers: [] as Array<{ product_id: string }>,
    ...overrides,
  };
}

type CampaignRow = ReturnType<typeof blackFriday>;
interface DateFilter {
  lte?: Date;
  gt?: Date;
}
interface CampaignWhere {
  starts_at?: DateFilter;
  ends_at?: DateFilter;
  status?: { not: string };
}

function inRange(value: Date, filter: DateFilter | undefined): boolean {
  return (filter?.lte === undefined || value <= filter.lte) && (filter?.gt === undefined || value > filter.gt);
}

/** Aplica el filtro de la consulta como lo haría la base, para que el reloj simulado decida qué vuelve. */
function matches(row: CampaignRow, where: CampaignWhere): boolean {
  return inRange(row.starts_at, where.starts_at) && inRange(row.ends_at, where.ends_at) && row.status !== where.status?.not;
}

function priced(n: number, discountPct: number, extra: Partial<ProductPricing> = {}): ProductPricing {
  const priceList = 100_000;
  return {
    product_id: productId(n),
    variant_id: null,
    price_list: priceList,
    price_final: priceList - Math.floor((priceList * discountPct) / 100),
    price_before: null,
    discount_pct: discountPct,
    ribbon: discountPct > 0 ? `${discountPct} % OFF` : null,
    installments: [],
    flash: null,
    breakdown: [],
    ...extra,
  };
}

function createService(options: {
  now: Date;
  campaigns?: CampaignRow[];
  discounts?: object[];
  products?: Array<{ id: string; name: string; slug: string; variants: Array<{ id: string }> }>;
  prices?: ProductPricing[];
  cached?: Record<string, string>;
}) {
  const campaigns = options.campaigns ?? [];
  const prices = options.prices ?? [];
  const stored = new Map(Object.entries(options.cached ?? {}));
  const prisma = {
    campaign: {
      findMany: vi.fn(async ({ where }: { where: CampaignWhere }) => campaigns.filter((row) => matches(row, where))),
      findUnique: vi.fn(async ({ where }: { where: { slug: string } }) => campaigns.find((row) => row.slug === where.slug) ?? null),
    },
    discount: { findMany: vi.fn().mockResolvedValue(options.discounts ?? []) },
    product: { findMany: vi.fn().mockResolvedValue(options.products ?? []) },
  };
  const pricing = {
    priceProducts: vi.fn(async (items: PricingProductItem[]) => ({
      items: items.flatMap((item) =>
        prices.filter((price) => price.product_id === item.product_id && price.variant_id === (item.variant_id ?? null)),
      ),
    })),
  };
  const cache = {
    get: vi.fn(async (key: string) => stored.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      stored.set(key, value);
    }),
  };
  const config = { get: () => LISTING_TTL } as unknown as ConfigService<Environment, true>;
  const service = new CampaignService(
    prisma as unknown as PrismaService,
    pricing as unknown as PricingService,
    cache as unknown as PromotionsCacheService,
    config,
    { now: () => options.now },
  );
  return { service, prisma, pricing, cache };
}

function product(n: number, variants: Array<{ id: string }> = []) {
  return { id: productId(n), name: `Producto ${n}`, slug: `producto-${n}`, variants };
}

describe('CampaignService — campañas con reloj simulado (CA-4.*)', () => {
  it('el inicio del Black Friday de ejemplo son las 00:00 en la zona de las campañas', () => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: CAMPAIGN_TIME_ZONE,
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(BLACK_FRIDAY_START);
    const part = (type: string) => parts.find((entry) => entry.type === type)?.value;

    expect(CAMPAIGN_TIME_ZONE).toBe('America/Argentina/Buenos_Aires');
    expect([part('day'), part('hour'), part('minute')]).toEqual(['29', '00', '00']);
  });

  it('CA-4.1 un segundo antes de starts_at la campaña no está en /campaigns/active', async () => {
    const { service } = createService({ now: new Date('2026-11-29T02:59:59Z'), campaigns: [blackFriday()] });

    expect(await service.active()).toEqual({ items: [] });
  });

  it('CA-4.2 a las 00:00 de Argentina aparece como activa aunque el estado guardado siga en upcoming', async () => {
    const { service } = createService({ now: BLACK_FRIDAY_START, campaigns: [blackFriday({ status: 'upcoming' })] });

    const result = await service.active();

    expect(CampaignListSchema.safeParse(result).success).toBe(true);
    expect(result.items).toEqual([
      {
        id: CAMPAIGN_ID,
        name: 'Black Friday',
        slug: 'black-friday',
        starts_at: '2026-11-29T03:00:00.000Z',
        ends_at: '2026-11-30T03:00:00.000Z',
        banner: { image_url: '/images/black-friday.jpg', text: 'Hasta 50 % OFF en toda la tienda', href: '/campanas/black-friday' },
        theme: 'black_friday',
        status: 'active',
      },
    ]);
  });

  it('CA-4.2 a las 00:00 los productos de la campaña salen con su descuento, calculado para ese instante', async () => {
    const { service, pricing } = createService({
      now: BLACK_FRIDAY_START,
      campaigns: [blackFriday()],
      products: [product(1)],
      prices: [priced(1, 30)],
    });

    const detail = await service.bySlug('black-friday');

    expect(detail.status).toBe('active');
    expect(detail.products).toEqual([
      { product_id: productId(1), variant_id: null, price_list: 100_000, price_final: 70_000, discount_pct: 30, ribbon: '30 % OFF', flash: null },
    ]);
    expect(pricing.priceProducts).toHaveBeenCalledWith([{ product_id: productId(1) }], { at: BLACK_FRIDAY_START });
  });

  it('CA-4.3 en ends_at la campaña deja de estar activa', async () => {
    const lastSecond = createService({ now: new Date('2026-11-30T02:59:59Z'), campaigns: [blackFriday()] }).service;
    const atEnd = createService({ now: BLACK_FRIDAY_END, campaigns: [blackFriday()] }).service;

    expect((await lastSecond.active()).items).toHaveLength(1);
    expect(await atEnd.active()).toEqual({ items: [] });
    expect((await atEnd.bySlug('black-friday')).status).toBe('ended');
  });

  it('CA-4.3 una campaña cerrada a mano no vuelve a aparecer aunque sus fechas sigan vigentes', async () => {
    const { service } = createService({ now: BLACK_FRIDAY_START, campaigns: [blackFriday({ status: 'ended' })] });

    expect(await service.active()).toEqual({ items: [] });
    expect((await service.bySlug('black-friday')).status).toBe('ended');
  });

  it('CA-4.4 una campaña que empieza en menos de 7 días aparece en /campaigns/upcoming con fechas, banner y tema', async () => {
    const { service } = createService({ now: new Date('2026-11-23T03:00:00Z'), campaigns: [blackFriday()] });

    const { items } = await service.upcoming();

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      slug: 'black-friday',
      status: 'upcoming',
      starts_at: '2026-11-29T03:00:00.000Z',
      ends_at: '2026-11-30T03:00:00.000Z',
      theme: 'black_friday',
      banner: { text: 'Hasta 50 % OFF en toda la tienda' },
    });
  });

  it('CA-4.4 no lista las que faltan más de 7 días ni las que ya empezaron', async () => {
    const tooEarly = createService({ now: new Date('2026-11-22T02:59:59Z'), campaigns: [blackFriday()] }).service;
    const started = createService({ now: BLACK_FRIDAY_START, campaigns: [blackFriday()] }).service;

    expect(await tooEarly.upcoming()).toEqual({ items: [] });
    expect(await started.upcoming()).toEqual({ items: [] });
  });

  it('CA-4.5 el detalle trae fechas, banner, tema, estado, non_combinable y productos ordenados por descuento', async () => {
    const { service } = createService({
      now: BLACK_FRIDAY_START,
      campaigns: [blackFriday()],
      products: [product(1), product(2)],
      prices: [priced(1, 20), priced(2, 50)],
    });

    const detail = await service.bySlug('black-friday');

    expect(CampaignDetailSchema.safeParse(detail).success).toBe(true);
    expect(detail).toMatchObject({ slug: 'black-friday', theme: 'black_friday', status: 'active', non_combinable: true, products_total: 2 });
    expect(detail.banner).toEqual({
      image_url: '/images/black-friday.jpg',
      text: 'Hasta 50 % OFF en toda la tienda',
      href: '/campanas/black-friday',
    });
    expect(detail.products.map((entry) => entry.discount_pct)).toEqual([50, 20]);
  });

  it('CA-4.5 una campaña sin descuentos responde con products vacío y no consulta productos', async () => {
    const { service, prisma } = createService({ now: BLACK_FRIDAY_START, campaigns: [blackFriday({ discounts: [] })] });

    const detail = await service.bySlug('black-friday');

    expect(detail.products).toEqual([]);
    expect(detail.products_total).toBe(0);
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it('CA-4.5 antes de empezar, el detalle muestra upcoming y los precios de hoy', async () => {
    const { service } = createService({
      now: new Date('2026-11-28T12:00:00Z'),
      campaigns: [blackFriday()],
      products: [product(1)],
      prices: [priced(1, 0)],
    });

    const detail = await service.bySlug('black-friday');

    expect(detail.status).toBe('upcoming');
    expect(detail.products).toMatchObject([{ price_final: 100_000, discount_pct: 0, ribbon: null }]);
  });

  it('CA-4.6 slug inexistente → 404', async () => {
    const { service, prisma } = createService({ now: BLACK_FRIDAY_START, campaigns: [blackFriday()] });

    await expect(service.bySlug('no-existe')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.bySlug('x'.repeat(101))).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.campaign.findUnique).toHaveBeenCalledTimes(1);
  });

  it('CA-5.1 la oferta relámpago de la campaña llega con unidades y hora de fin', async () => {
    const flash = { units_left: 5, ends_at: '2026-11-29T05:00:00.000Z' };
    const { service } = createService({
      now: BLACK_FRIDAY_START,
      campaigns: [blackFriday({ discounts: [], flash_offers: [{ product_id: productId(1) }] })],
      products: [product(1)],
      prices: [priced(1, 40, { flash })],
    });

    expect((await service.bySlug('black-friday')).products[0]).toMatchObject({ product_id: productId(1), flash });
  });

  it('el estado sale de las fechas: upcoming, active en el instante de inicio y ended en el de fin', () => {
    const campaign = { starts_at: BLACK_FRIDAY_START, ends_at: BLACK_FRIDAY_END, status: 'upcoming' as const };

    expect(campaignStatusAt(campaign, new Date('2026-11-29T02:59:59.999Z'))).toBe('upcoming');
    expect(campaignStatusAt(campaign, BLACK_FRIDAY_START)).toBe('active');
    expect(campaignStatusAt(campaign, new Date('2026-11-30T02:59:59.999Z'))).toBe('active');
    expect(campaignStatusAt(campaign, BLACK_FRIDAY_END)).toBe('ended');
  });
});

describe('CampaignService.offers — CA-4.7 y CA-5.1', () => {
  const now = BLACK_FRIDAY_START;
  const categoryDiscount = { scope: 'category', scope_id: CATEGORY_ID, campaign: null };
  const query = { page: 1, limit: 20 };

  it('CA-4.7 devuelve solo productos con price_final < price_list, del mayor descuento al menor', async () => {
    const { service } = createService({
      now,
      discounts: [categoryDiscount],
      products: [product(1), product(2), product(3)],
      prices: [priced(1, 20), priced(2, 0), priced(3, 30)],
    });

    const result = await service.offers(query);

    expect(OffersResponseSchema.safeParse(result).success).toBe(true);
    expect(result).toMatchObject({ total: 2, page: 1, limit: 20 });
    expect(result.items.map((offer) => [offer.slug, offer.discount_pct])).toEqual([
      ['producto-3', 30],
      ['producto-1', 20],
    ]);
    expect(result.items[0]).toEqual({
      product_id: productId(3),
      variant_id: null,
      name: 'Producto 3',
      slug: 'producto-3',
      price_list: 100_000,
      price_final: 70_000,
      discount_pct: 30,
      ribbon: '30 % OFF',
      flash: null,
    });
  });

  it('CA-4.7 pagina sobre el listado ordenado y total cuenta todas las ofertas', async () => {
    const { service } = createService({
      now,
      discounts: [categoryDiscount],
      products: [product(1), product(2), product(3)],
      prices: [priced(1, 10), priced(2, 20), priced(3, 30)],
    });

    const second = await service.offers({ page: 2, limit: 2 });
    const beyond = await service.offers({ page: 5, limit: 2 });

    expect(second).toMatchObject({ total: 3, page: 2, limit: 2 });
    expect(second.items.map((offer) => offer.discount_pct)).toEqual([10]);
    expect(beyond).toMatchObject({ items: [], total: 3 });
  });

  it('CA-4.7 filtra por el slug de la categoría y solo mira productos publicados', async () => {
    const { service, prisma } = createService({ now, discounts: [categoryDiscount], products: [product(1)], prices: [priced(1, 20)] });

    await service.offers({ ...query, category: 'mujer' });

    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: 'published', category: { slug: 'mujer' } }) }),
    );
  });

  it('CA-4.7 no cuenta descuentos de campañas que todavía no empezaron o ya terminaron', async () => {
    const campaign = { name: 'Black Friday', starts_at: BLACK_FRIDAY_START, ends_at: BLACK_FRIDAY_END, status: 'upcoming', non_combinable: false };
    const { service, prisma } = createService({
      now: new Date('2026-11-29T02:59:59Z'),
      discounts: [{ scope: 'category', scope_id: CATEGORY_ID, campaign }],
      products: [product(1)],
      prices: [priced(1, 30)],
    });

    expect(await service.offers(query)).toMatchObject({ items: [], total: 0 });
    expect(prisma.product.findMany).not.toHaveBeenCalled();
  });

  it('CA-5.1 una oferta relámpago viva incluye flash con unidades y hora de fin', async () => {
    const flash = { units_left: 5, ends_at: '2026-11-29T05:00:00.000Z' };
    const { service } = createService({
      now,
      discounts: [{ scope: 'product', scope_id: productId(1), campaign: null }],
      products: [product(1)],
      prices: [priced(1, 40, { flash })],
    });

    expect((await service.offers(query)).items[0]).toMatchObject({ flash: { units_left: 5, ends_at: flash.ends_at } });
  });

  it('un descuento de variante lista el producto una vez, con el precio de esa variante', async () => {
    const { service, pricing } = createService({
      now,
      discounts: [{ scope: 'variant', scope_id: variantId(1), campaign: null }],
      products: [product(1, [{ id: variantId(1) }])],
      prices: [priced(1, 0), priced(1, 25, { variant_id: variantId(1) })],
    });

    const result = await service.offers(query);

    expect(pricing.priceProducts).toHaveBeenCalledWith(
      [{ product_id: productId(1) }, { product_id: productId(1), variant_id: variantId(1) }],
      { at: now },
    );
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({ product_id: productId(1), variant_id: variantId(1), discount_pct: 25 });
  });

  it('guarda el listado en caché con el TTL de campañas y lo reutiliza sin volver a calcular', async () => {
    const { service, cache, pricing } = createService({
      now,
      discounts: [categoryDiscount],
      products: [product(1)],
      prices: [priced(1, 20)],
    });

    const first = await service.offers({ ...query, category: 'mujer' });
    const second = await service.offers({ ...query, category: 'mujer' });

    expect(cache.set).toHaveBeenCalledTimes(1);
    expect(cache.set).toHaveBeenCalledWith('pricing:offers:mujer', expect.any(String), LISTING_TTL);
    expect(pricing.priceProducts).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
  });

  it('una entrada de caché ilegible o con otra forma se descarta y se calcula de nuevo', async () => {
    for (const broken of ['{no es json', JSON.stringify([{ product_id: 'x' }])]) {
      const { service } = createService({
        now,
        discounts: [categoryDiscount],
        products: [product(1)],
        prices: [priced(1, 20)],
        cached: { 'pricing:offers:_': broken },
      });

      expect((await service.offers(query)).items).toHaveLength(1);
    }
  });
});
