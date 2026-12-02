import { execFileSync } from 'node:child_process';
import { Logger, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CampaignDetailSchema, CampaignListSchema, CouponValidationSchema, OffersResponseSchema } from '@aurora/contracts/promotions';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Environment } from '../../../config/env';
import type { PrismaService } from '../../../prisma/prisma.service';
import { CampaignService } from './campaign.service';
import { CartPricingService } from './cart-pricing.service';
import { CouponService } from './coupon.service';
import { PricingService } from './pricing.service';
import type { PromotionsCacheService } from './promotions-cache.service';

const ADMIN_ID = '00000000-0000-4000-8000-0000000000ad';
const CUSTOMER_ID = '00000000-0000-4000-8000-0000000000aa';
const OTHER_CUSTOMER_ID = '00000000-0000-4000-8000-0000000000ab';
const ORDER_ID = '00000000-0000-4000-8000-0000000000f1';
const BLACK_FRIDAY_START = new Date('2026-11-29T03:00:00Z'); // 00:00 en Argentina
const BLACK_FRIDAY_END = new Date('2026-11-30T03:00:00Z');
const ALWAYS = new Date('2026-01-01T00:00:00Z');

/** Sin Redis: cada pedido calcula contra la base, que es lo que se quiere comprobar acá. */
const noCache = { get: async () => null, set: async () => undefined, del: async () => undefined } as unknown as PromotionsCacheService;

function configMock() {
  const values: Partial<Environment> = {
    PROMOTIONS_FREE_SHIPPING_THRESHOLD: 5_000_000,
    PROMOTIONS_SHIPPING_AMOUNT: 150_000,
    PROMOTIONS_CACHE_TTL_CAMPAIGN: 30,
  };
  return { get: (key: keyof Environment) => values[key] } as unknown as ConfigService<Environment, true>;
}

describe('Campañas, ofertas y cupones contra PostgreSQL (integración)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let mujerId: string;
  let hombreId: string;
  /** Tres productos de Mujer (100 000, 200 000 y 300 000) y uno de Hombre (400 000). */
  let productIds: string[];

  /** Servicios con el reloj detenido en `now`. */
  function at(now: Date) {
    const clock = { now: () => now };
    const db = prisma as unknown as PrismaService;
    const pricing = new PricingService(db, noCache);
    const cart = new CartPricingService(db, pricing, configMock());
    return {
      campaigns: new CampaignService(db, pricing, noCache, configMock(), clock),
      coupons: new CouponService(db, cart, clock),
    };
  }

  function discount(data: { value: number; scope: 'product' | 'category' | 'variant'; scope_id: string; campaign_id?: string; non_combinable?: boolean }) {
    return prisma.discount.create({ data: { type: 'percentage', starts_at: ALWAYS, created_by: ADMIN_ID, ...data } });
  }

  function blackFriday(overrides: { status?: 'upcoming' | 'active' | 'ended'; non_combinable?: boolean } = {}) {
    return prisma.campaign.create({
      data: {
        name: 'Black Friday',
        slug: 'black-friday',
        starts_at: BLACK_FRIDAY_START,
        ends_at: BLACK_FRIDAY_END,
        banner_image_url: '/images/black-friday.jpg',
        banner_text: 'Hasta 50 % OFF en toda la tienda',
        banner_href: '/campanas/black-friday',
        theme: 'black_friday',
        created_by: ADMIN_ID,
        ...overrides,
      },
    });
  }

  function coupon(data: {
    min_amount?: number;
    max_uses?: number;
    uses_count?: number;
    max_uses_per_customer?: number;
    first_purchase_only?: boolean;
    category_ids?: string[];
    expires_at?: Date;
  } = {}) {
    return prisma.coupon.create({
      data: { code: 'BFRIDAY30', type: 'percentage', value: 3000, starts_at: ALWAYS, created_by: ADMIN_ID, ...data },
    });
  }

  beforeAll(async () => {
    Logger.overrideLogger(['warn', 'error']);
    container = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();

    const url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  beforeEach(async () => {
    await prisma.couponUse.deleteMany();
    await prisma.flashOffer.deleteMany();
    await prisma.discount.deleteMany();
    await prisma.campaign.deleteMany();
    await prisma.coupon.deleteMany();
    await prisma.variant.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();

    mujerId = (await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer' } })).id;
    hombreId = (await prisma.category.create({ data: { name: 'Hombre', slug: 'hombre' } })).id;
    const rows = [
      { name: 'Zapatilla', slug: 'zapatilla', price_list: 100_000, category_id: mujerId },
      { name: 'Campera', slug: 'campera', price_list: 200_000, category_id: mujerId },
      { name: 'Vestido', slug: 'vestido', price_list: 300_000, category_id: mujerId },
      { name: 'Camisa', slug: 'camisa', price_list: 400_000, category_id: hombreId },
    ];
    await prisma.product.createMany({ data: rows.map((row) => ({ ...row, status: 'published' as const })) });
    const products = await prisma.product.findMany({ orderBy: { price_list: 'asc' }, select: { id: true } });
    productIds = products.map((product) => product.id);
  });

  describe('campañas con reloj simulado', () => {
    it('CA-4.1 y CA-4.2 el Black Friday se activa solo a las 00:00 de Argentina y sus productos toman el descuento', async () => {
      const campaign = await blackFriday();
      await discount({ value: 3000, scope: 'category', scope_id: mujerId, campaign_id: campaign.id });
      const before = at(new Date(BLACK_FRIDAY_START.getTime() - 1000)).campaigns;
      const during = at(BLACK_FRIDAY_START).campaigns;

      expect(await before.active()).toEqual({ items: [] });
      expect((await before.bySlug('black-friday')).products.map((product) => product.discount_pct)).toEqual([0, 0, 0]);

      const active = await during.active();
      const detail = await during.bySlug('black-friday');

      expect(CampaignListSchema.safeParse(active).success).toBe(true);
      expect(active.items).toMatchObject([{ slug: 'black-friday', status: 'active', starts_at: '2026-11-29T03:00:00.000Z' }]);
      expect(detail.status).toBe('active');
      expect(detail.products.map((product) => [product.price_final, product.discount_pct, product.ribbon])).toEqual([
        [140_000, 30, '30 % OFF'],
        [210_000, 30, '30 % OFF'],
        [70_000, 30, '30 % OFF'],
      ]);
    });

    it('CA-4.3 al llegar ends_at deja de estar activa y los productos vuelven a su precio', async () => {
      const campaign = await blackFriday({ status: 'active' });
      await discount({ value: 3000, scope: 'category', scope_id: mujerId, campaign_id: campaign.id });
      const { campaigns } = at(BLACK_FRIDAY_END);

      expect(await campaigns.active()).toEqual({ items: [] });
      const detail = await campaigns.bySlug('black-friday');
      expect(detail.status).toBe('ended');
      expect(detail.products.every((product) => product.price_final === product.price_list)).toBe(true);
      expect((await campaigns.offers({ page: 1, limit: 20 })).total).toBe(0);
    });

    it('CA-4.4 aparece en /campaigns/upcoming desde 7 días antes y hasta que empieza', async () => {
      await blackFriday();
      const eightDaysBefore = new Date('2026-11-21T03:00:00Z');
      const sevenDaysBefore = new Date('2026-11-22T03:00:00Z');

      expect(await at(eightDaysBefore).campaigns.upcoming()).toEqual({ items: [] });
      expect((await at(sevenDaysBefore).campaigns.upcoming()).items).toMatchObject([
        { slug: 'black-friday', status: 'upcoming', theme: 'black_friday', banner: { href: '/campanas/black-friday' } },
      ]);
      expect(await at(BLACK_FRIDAY_START).campaigns.upcoming()).toEqual({ items: [] });
    });

    it('CA-4.5 y CA-4.6 el detalle respeta el contrato; un slug inexistente es 404', async () => {
      const campaign = await blackFriday({ non_combinable: true });
      await discount({ value: 3000, scope: 'product', scope_id: productIds[0] ?? '', campaign_id: campaign.id });
      const { campaigns } = at(BLACK_FRIDAY_START);

      const detail = await campaigns.bySlug('black-friday');

      expect(CampaignDetailSchema.safeParse(detail).success).toBe(true);
      expect(detail).toMatchObject({ non_combinable: true, products_total: 1, theme: 'black_friday' });
      expect(detail.products).toMatchObject([{ product_id: productIds[0], price_list: 100_000, price_final: 70_000 }]);
      await expect(campaigns.bySlug('no-existe')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('GET /offers', () => {
    it('CA-4.7 lista solo lo que tiene descuento hoy, del mayor porcentaje al menor, y pagina', async () => {
      await discount({ value: 1000, scope: 'category', scope_id: mujerId });
      await discount({ value: 5000, scope: 'product', scope_id: productIds[1] ?? '' });
      await discount({ value: 2500, scope: 'product', scope_id: productIds[3] ?? '' });
      await prisma.product.update({ where: { id: productIds[2] }, data: { status: 'draft' } });
      const { campaigns } = at(BLACK_FRIDAY_START);

      const all = await campaigns.offers({ page: 1, limit: 20 });
      const secondPage = await campaigns.offers({ page: 2, limit: 2 });
      const mujer = await campaigns.offers({ page: 1, limit: 20, category: 'mujer' });

      expect(OffersResponseSchema.safeParse(all).success).toBe(true);
      expect(all.items.map((offer) => [offer.slug, offer.discount_pct, offer.price_final])).toEqual([
        ['campera', 50, 100_000],
        ['camisa', 25, 300_000],
        ['zapatilla', 10, 90_000],
      ]);
      expect(all).toMatchObject({ total: 3, page: 1, limit: 20 });
      expect(secondPage.items.map((offer) => offer.slug)).toEqual(['zapatilla']);
      expect(secondPage.total).toBe(3);
      expect(mujer.items.map((offer) => offer.slug)).toEqual(['campera', 'zapatilla']);
      expect((await campaigns.offers({ page: 1, limit: 20, category: 'no-existe' })).total).toBe(0);
    });

    it('CA-4.7 un descuento de variante lista el producto con el precio de esa variante', async () => {
      const variant = await prisma.variant.create({ data: { product_id: productIds[0] ?? '', sku: 'ZAP-38' } });
      await discount({ value: 2000, scope: 'variant', scope_id: variant.id });

      const { items } = await at(BLACK_FRIDAY_START).campaigns.offers({ page: 1, limit: 20 });

      expect(items).toMatchObject([{ slug: 'zapatilla', variant_id: variant.id, discount_pct: 20, price_final: 80_000 }]);
    });

    it('CA-5.1 la oferta relámpago viva trae unidades y hora de fin; agotada, el producto sale del listado', async () => {
      const productId = productIds[0] ?? '';
      const flashDiscount = await discount({ value: 4000, scope: 'product', scope_id: productId });
      const endsAt = new Date(BLACK_FRIDAY_START.getTime() + 2 * 60 * 60 * 1000);
      const offer = await prisma.flashOffer.create({
        data: { product_id: productId, discount_id: flashDiscount.id, stock: 5, starts_at: BLACK_FRIDAY_START, ends_at: endsAt, status: 'active', created_by: ADMIN_ID },
      });
      const { campaigns } = at(BLACK_FRIDAY_START);

      const live = await campaigns.offers({ page: 1, limit: 20 });
      await prisma.flashOffer.update({ where: { id: offer.id }, data: { stock_sold: 5, status: 'sold_out' } });
      const soldOut = await campaigns.offers({ page: 1, limit: 20 });

      expect(live.items).toMatchObject([
        { product_id: productId, price_final: 60_000, discount_pct: 40, flash: { units_left: 5, ends_at: endsAt.toISOString() } },
      ]);
      expect(soldOut).toMatchObject({ items: [], total: 0 });
    });
  });

  describe('POST /coupons/validate', () => {
    const now = BLACK_FRIDAY_START;
    const request = { code: 'BFRIDAY30', subtotal: 700_000 };

    it('CA-3.1, CA-3.2 y CA-3.7 válido, bajo el mínimo e inexistente', async () => {
      await coupon({ min_amount: 500_000 });
      const { coupons } = at(now);

      const valid = await coupons.validate(request);

      expect(CouponValidationSchema.safeParse(valid).success).toBe(true);
      expect(valid).toEqual({ valid: true, discount_type: 'percentage', discount_value: 3000, discount_amount: 210_000 });
      expect(await coupons.validate({ code: 'bfriday30', subtotal: 200_000 })).toEqual({
        valid: false,
        reason: 'BELOW_MINIMUM',
        missing_amount: 300_000,
      });
      expect(await coupons.validate({ code: 'NOEXISTE', subtotal: 700_000 })).toEqual({ valid: false, reason: 'NOT_FOUND' });
    });

    it('CA-3.3 y CA-3.4 vencido (uniforme en público) y sin usos disponibles', async () => {
      await coupon({ expires_at: now });
      const { coupons } = at(now);

      expect(await coupons.validate(request)).toEqual({ valid: false, reason: 'NOT_FOUND' });
      expect(await coupons.validate(request, { revealExpired: true })).toEqual({ valid: false, reason: 'EXPIRED' });

      await prisma.coupon.update({ where: { code: 'BFRIDAY30' }, data: { expires_at: null, max_uses: 10, uses_count: 10 } });
      expect(await coupons.validate(request)).toEqual({ valid: false, reason: 'MAX_USES_REACHED' });
    });

    it('CA-3.5 cuenta los usos de ese cliente con ese cupón, no los de otros', async () => {
      const row = await coupon({ max_uses_per_customer: 1 });
      await prisma.couponUse.create({ data: { coupon_id: row.id, customer_id: CUSTOMER_ID, order_id: ORDER_ID } });
      const { coupons } = at(now);

      expect(await coupons.validate({ ...request, customer_id: CUSTOMER_ID })).toEqual({ valid: false, reason: 'CUSTOMER_MAX_USES_REACHED' });
      expect(await coupons.validate({ ...request, customer_id: OTHER_CUSTOMER_ID })).toMatchObject({ valid: true });
    });

    it('CA-3.6 primera compra: se rechaza al cliente que ya compró con otro cupón', async () => {
      await coupon({ first_purchase_only: true });
      const other = await prisma.coupon.create({
        data: { code: 'BIENVENIDA', type: 'fixed_amount', value: 1000, starts_at: ALWAYS, created_by: ADMIN_ID },
      });
      await prisma.couponUse.create({ data: { coupon_id: other.id, customer_id: CUSTOMER_ID, order_id: ORDER_ID } });
      const { coupons } = at(now);

      expect(await coupons.validate({ ...request, customer_id: CUSTOMER_ID })).toEqual({ valid: false, reason: 'FIRST_PURCHASE_ONLY' });
      expect(await coupons.validate({ ...request, customer_id: OTHER_CUSTOMER_ID })).toMatchObject({ valid: true });
    });

    it('NOT_COMBINABLE y NO_ELIGIBLE_ITEMS con los ítems del carrito; con ítems elegibles descuenta sobre su subtotal', async () => {
      await coupon({ category_ids: [mujerId] });
      const { coupons } = at(now);
      const mujer = [{ product_id: productIds[0] ?? '', quantity: 2 }];
      const hombre = [{ product_id: productIds[3] ?? '', quantity: 1 }];

      expect(await coupons.validate({ ...request, items: hombre })).toEqual({ valid: false, reason: 'NO_ELIGIBLE_ITEMS' });
      expect(await coupons.validate({ ...request, items: mujer })).toEqual({
        valid: true,
        discount_type: 'percentage',
        discount_value: 3000,
        discount_amount: 60_000,
      });

      await discount({ value: 1000, scope: 'category', scope_id: mujerId, non_combinable: true });
      expect(await coupons.validate({ ...request, items: mujer })).toEqual({ valid: false, reason: 'NOT_COMBINABLE' });
    });
  });
});
