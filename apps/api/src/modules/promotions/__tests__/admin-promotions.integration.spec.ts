import { execFileSync } from 'node:child_process';
import { ForbiddenException, HttpException, Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';
import type { PrismaService } from '../../../prisma/prisma.service';
import { productPricingCacheKey } from '../promotions.constants';
import { AuditService } from '../services/audit.service';
import { CampaignAdminService } from '../services/campaign-admin.service';
import { CouponAdminService } from '../services/coupon-admin.service';
import { DiscountService } from '../services/discount.service';
import { FlashOfferService } from '../services/flash-offer.service';
import { InstallmentService } from '../services/installment.service';
import { PricingInvalidationService } from '../services/pricing-invalidation.service';
import { PricingService } from '../services/pricing.service';
import type { PromotionsCacheService } from '../services/promotions-cache.service';
import { CartPricingService } from '../services/cart-pricing.service';
import type { ConfigService } from '@nestjs/config';
import type { Environment } from '../../../config/env';

const ADMIN: AuthUser = { sub: '00000000-0000-4000-8000-0000000000ad', role: 'admin' };
const MARKETING: AuthUser = { sub: '00000000-0000-4000-8000-0000000000b1', role: 'marketing' };
const FUTURE_START = '2027-11-29T03:00:00.000Z';
const FUTURE_END = '2027-11-30T03:00:00.000Z';

function redisMock() {
  const stored = new Map<string, string>();
  return {
    stored,
    get: vi.fn(async (key: string) => stored.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => {
      stored.set(key, value);
    }),
    del: vi.fn(async (key: string) => {
      stored.delete(key);
    }),
  };
}

function configMock() {
  const values: Partial<Environment> = {
    PROMOTIONS_FREE_SHIPPING_THRESHOLD: 5_000_000,
    PROMOTIONS_SHIPPING_AMOUNT: 150_000,
  };
  return { get: (key: keyof Environment) => values[key] } as unknown as ConfigService<Environment, true>;
}

function domainCode(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  return typeof body === 'object' && body !== null && 'code' in body ? String((body as { code: string }).code) : undefined;
}

describe('Admin promotions (integración Testcontainers)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let categoryId: string;
  let productId: string;

  function services(cache = redisMock()) {
    const db = prisma as unknown as PrismaService;
    const audit = new AuditService();
    const invalidation = new PricingInvalidationService(db, cache as unknown as PromotionsCacheService);
    const discounts = new DiscountService(db, audit, invalidation);
    const campaigns = new CampaignAdminService(db, audit, invalidation);
    const coupons = new CouponAdminService(db, audit);
    const queue = { add: vi.fn().mockResolvedValue({ id: 'job-1' }) };
    const flashOffers = new FlashOfferService(db, audit, invalidation, queue as never);
    const installments = new InstallmentService(db, audit);
    const pricing = new PricingService(db, cache as unknown as PromotionsCacheService);
    const cart = new CartPricingService(db, pricing, configMock());
    return { discounts, campaigns, coupons, flashOffers, installments, pricing, cart, cache, audit, invalidation };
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
    await prisma.promotionAuditLog.deleteMany();
    await prisma.flashOffer.deleteMany();
    await prisma.discount.deleteMany();
    await prisma.campaign.deleteMany();
    await prisma.couponUse.deleteMany();
    await prisma.coupon.deleteMany();
    await prisma.installment.deleteMany();
    await prisma.priceListHistory.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();

    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer' } });
    categoryId = category.id;
    const product = await prisma.product.create({
      data: {
        name: 'Zapatilla',
        slug: 'zapatilla',
        price_list: 1_000_000,
        status: 'published',
        category_id: categoryId,
      },
    });
    productId = product.id;
  });

  it('CA-6.2 crea un descuento futuro (201) y todavía no cambia el precio', async () => {
    const { discounts, pricing } = services();
    const created = await discounts.create(
      {
        type: 'percentage',
        value: 3000,
        scope: 'category',
        scope_id: categoryId,
        starts_at: FUTURE_START,
        ends_at: FUTURE_END,
        non_combinable: false,
      },
      ADMIN,
    );

    expect(created).toMatchObject({ type: 'percentage', value: 3000, scope: 'category', scope_id: categoryId });
    const now = await pricing.priceProducts([{ product_id: productId }]);
    expect(now.items[0]).toMatchObject({ price_final: 1_000_000, discount_pct: 0 });

    const logs = await prisma.promotionAuditLog.findMany({ where: { entity_type: 'discount', entity_id: created.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: 'create', performed_by: ADMIN.sub });
  });

  it('CA-6.3 crea una campaña, asocia un descuento y registra auditoría', async () => {
    const { campaigns, discounts } = services();
    const campaign = await campaigns.create(
      {
        name: 'Black Friday',
        slug: 'black-friday-admin',
        starts_at: FUTURE_START,
        ends_at: FUTURE_END,
        banner: { image_url: '/images/bf.jpg', text: 'Hasta 50 % OFF', href: '/campanas/black-friday' },
        theme: 'black_friday',
        non_combinable: false,
      },
      MARKETING,
    );
    const discount = await discounts.create(
      {
        type: 'percentage',
        value: 3000,
        scope: 'category',
        scope_id: categoryId,
        starts_at: FUTURE_START,
        ends_at: FUTURE_END,
      },
      MARKETING,
    );

    const link = await campaigns.associateDiscount(campaign.id, discount.id, MARKETING);
    const linked = await prisma.discount.findUniqueOrThrow({ where: { id: discount.id } });

    expect(campaign).toMatchObject({ slug: 'black-friday-admin', theme: 'black_friday', status: 'upcoming' });
    expect(link).toEqual({ campaign_id: campaign.id, discount_id: discount.id });
    expect(linked.campaign_id).toBe(campaign.id);
    await expect(
      campaigns.create({ name: 'Otra', slug: 'black-friday-admin', starts_at: FUTURE_START, ends_at: FUTURE_END }, ADMIN),
    ).rejects.toSatisfy((error: unknown) => domainCode(error) === 'SLUG_DUPLICATE');
  });

  it('CA-6.3 rechaza banner.href externo y theme desconocido', async () => {
    const { campaigns } = services();
    const base = { name: 'Cyber', slug: 'cyber', starts_at: FUTURE_START, ends_at: FUTURE_END };

    await expect(
      campaigns.create({ ...base, banner: { href: 'https://evil.example/phish' } }, ADMIN),
    ).rejects.toSatisfy((error: unknown) => domainCode(error) === 'INVALID_HREF');
    await expect(campaigns.create({ ...base, slug: 'cyber-2', theme: 'halloween' }, ADMIN)).rejects.toSatisfy(
      (error: unknown) => domainCode(error) === 'INVALID_THEME',
    );
  });

  it('CA-6.4 GET /admin/pricing/preview: precioProducts con at aplica el descuento programado', async () => {
    const { discounts, pricing } = services();
    await discounts.create(
      {
        type: 'percentage',
        value: 3000,
        scope: 'category',
        scope_id: categoryId,
        starts_at: FUTURE_START,
        ends_at: FUTURE_END,
      },
      ADMIN,
    );

    const preview = await pricing.priceProducts([{ product_id: productId }], { at: new Date(FUTURE_START) });
    expect(preview.items[0]).toMatchObject({ price_final: 700_000, discount_pct: 30 });
  });

  it('CA-6.7 PATCH /admin/discounts/:id invalida la caché Redis de los productos afectados', async () => {
    const cache = redisMock();
    const { discounts, pricing } = services(cache);
    const created = await discounts.create(
      {
        type: 'percentage',
        value: 2000,
        scope: 'product',
        scope_id: productId,
        starts_at: '2026-01-01T00:00:00.000Z',
        ends_at: null,
      },
      ADMIN,
    );
    const key = productPricingCacheKey(productId, null);
    const first = await pricing.priceProducts([{ product_id: productId }]);
    expect(first.items[0]?.price_final).toBe(800_000);
    expect(cache.stored.has(key)).toBe(true);

    await discounts.update(created.id, { value: 4000 }, ADMIN);

    expect(cache.stored.has(key)).toBe(false);
    const second = await pricing.priceProducts([{ product_id: productId }]);
    expect(second.items[0]?.price_final).toBe(600_000);
  });

  it('CA-6.8 POST /admin/coupons guarda límites y el carrito los respeta', async () => {
    const { coupons, cart } = services();
    const created = await coupons.create(
      {
        code: 'LIMIT10',
        type: 'percentage',
        value: 1500,
        max_uses: 10,
        max_uses_per_customer: 1,
        starts_at: '2026-01-01T00:00:00.000Z',
      },
      ADMIN,
    );
    expect(created).toMatchObject({ code: 'LIMIT10', max_uses: 10, max_uses_per_customer: 1, uses_count: 0 });

    await prisma.coupon.update({ where: { id: created.id }, data: { uses_count: 10 } });
    const priced = await cart.priceCart({
      items: [{ product_id: productId, quantity: 1 }],
      coupon_code: 'LIMIT10',
    });
    expect(priced.coupon).toMatchObject({ code: 'LIMIT10', applied: false, reason: 'MAX_USES_REACHED' });
  });

  it('DELETE /admin/discounts bloquea si la campaña está activa (422 CAMPAIGN_ACTIVE)', async () => {
    const { discounts, campaigns } = services();
    const campaign = await campaigns.create(
      {
        name: 'Live',
        slug: 'live-sale',
        starts_at: new Date(Date.now() - 60_000).toISOString(),
        ends_at: new Date(Date.now() + 3_600_000).toISOString(),
      },
      ADMIN,
    );
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'active' } });
    const discount = await discounts.create(
      {
        type: 'percentage',
        value: 1000,
        scope: 'category',
        scope_id: categoryId,
        starts_at: new Date(Date.now() - 60_000).toISOString(),
        campaign_id: campaign.id,
      },
      ADMIN,
    );

    await expect(discounts.remove(discount.id, ADMIN)).rejects.toSatisfy(
      (error: unknown) => error instanceof HttpException && error.getStatus() === 422 && domainCode(error) === 'CAMPAIGN_ACTIVE',
    );
  });

  it('RN-16 DELETE /admin/campaigns: campaña terminada solo la borra admin (marketing → 403)', async () => {
    const { campaigns } = services();
    const campaign = await campaigns.create(
      {
        name: 'Pasada',
        slug: 'pasada',
        starts_at: '2025-01-01T03:00:00.000Z',
        ends_at: '2025-01-02T03:00:00.000Z',
      },
      ADMIN,
    );
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'ended' } });

    await expect(campaigns.remove(campaign.id, MARKETING)).rejects.toBeInstanceOf(ForbiddenException);
    await campaigns.remove(campaign.id, ADMIN);
    expect(await prisma.campaign.findUnique({ where: { id: campaign.id } })).toBeNull();
  });

  it('soft-delete de cupón: PATCH active=false deja el registro y el carrito no lo aplica', async () => {
    const { coupons, cart } = services();
    const created = await coupons.create(
      {
        code: 'OFF15',
        type: 'percentage',
        value: 1500,
        starts_at: '2026-01-01T00:00:00.000Z',
      },
      MARKETING,
    );

    const disabled = await coupons.update(created.id, { active: false }, MARKETING);
    expect(disabled.active).toBe(false);
    expect(await prisma.coupon.findUnique({ where: { id: created.id } })).toMatchObject({ active: false });

    const priced = await cart.priceCart({
      items: [{ product_id: productId, quantity: 1 }],
      coupon_code: 'OFF15',
    });
    expect(priced.coupon).toMatchObject({ code: 'OFF15', applied: false, reason: 'NOT_FOUND' });
  });

  it('flash-offer: crea en upcoming, edita stock y bloquea PATCH si ya está active (422 CANNOT_EDIT_ACTIVE)', async () => {
    const { discounts, flashOffers } = services();
    const discount = await discounts.create(
      {
        type: 'percentage',
        value: 4000,
        scope: 'product',
        scope_id: productId,
        starts_at: FUTURE_START,
        ends_at: FUTURE_END,
      },
      ADMIN,
    );
    const offer = await flashOffers.create(
      {
        product_id: productId,
        discount_id: discount.id,
        stock: 5,
        starts_at: FUTURE_START,
        ends_at: FUTURE_END,
      },
      MARKETING,
    );
    expect(offer).toMatchObject({ status: 'upcoming', stock: 5, product_id: productId });

    const updated = await flashOffers.update(offer.id, { stock: 8 }, MARKETING);
    expect(updated.stock).toBe(8);

    await prisma.flashOffer.update({ where: { id: offer.id }, data: { status: 'active' } });
    await expect(flashOffers.update(offer.id, { stock: 3 }, MARKETING)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof HttpException && error.getStatus() === 422 && domainCode(error) === 'CANNOT_EDIT_ACTIVE',
    );
  });

  it('RN-16 cuotas: marketing no puede configurar; admin guarda el plan', async () => {
    const { installments } = services();

    await expect(installments.save({ count: 3, min_amount: 100_000 }, MARKETING)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    const saved = await installments.save({ count: 3, min_amount: 100_000 }, ADMIN);
    expect(saved).toEqual({ count: 3, min_amount: 100_000 });
    expect(await installments.list()).toEqual([{ count: 3, min_amount: 100_000 }]);
  });
});
