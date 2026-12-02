import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CampaignService } from '../services/campaign.service';
import { PricingService } from '../services/pricing.service';
import type { PromotionsCacheService } from '../services/promotions-cache.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  BLACK_FRIDAY_START,
  COUPON_CODE,
  FLASH_PRODUCT_SLUG,
  MUJER_CATEGORY_SLUG,
  SEED_IDS,
  seedPromotions,
} from './promotions.seed';

describe('promotions.seed (integración Testcontainers)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;

  beforeAll(async () => {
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
    await prisma.flashOffer.deleteMany();
    await prisma.discount.deleteMany();
    await prisma.campaign.deleteMany();
    await prisma.coupon.deleteMany();
    await prisma.installment.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();

    const mujer = await prisma.category.create({ data: { name: 'Mujer', slug: MUJER_CATEGORY_SLUG } });
    await prisma.product.create({
      data: {
        name: 'Zapatilla Running Negra',
        slug: FLASH_PRODUCT_SLUG,
        price_list: 1_299_900,
        status: 'published',
        category_id: mujer.id,
      },
    });
    await prisma.product.create({
      data: {
        name: 'Remera Algodón Mujer',
        slug: 'remera-algodon-mujer',
        price_list: 459_900,
        status: 'published',
        category_id: mujer.id,
      },
    });
  });

  it('CA-TASK-33 #1–#2 siembra Black Friday y es idempotente', async () => {
    const first = await seedPromotions({ prisma });
    const second = await seedPromotions({ prisma });

    expect(first.campaignId).toBe(second.campaignId);
    expect(await prisma.campaign.count({ where: { slug: 'black-friday' } })).toBe(1);
    expect(await prisma.discount.findUnique({ where: { id: SEED_IDS.discountBf30 } })).toMatchObject({
      value: 3000,
      campaign_id: first.campaignId,
    });
    expect(await prisma.flashOffer.findUnique({ where: { id: SEED_IDS.flashOffer } })).toMatchObject({
      stock: 50,
      product_id: first.flashProductId,
    });
    expect(await prisma.coupon.findUnique({ where: { code: COUPON_CODE } })).toMatchObject({ value: 3000, min_amount: 500_000 });
  });

  it('CA-TASK-33 #3 y #4 con reloj en 00:00 Argentina la campaña está activa y el precio lleva 30 %', async () => {
    await seedPromotions({ prisma });
    const remera = await prisma.product.findUniqueOrThrow({ where: { slug: 'remera-algodon-mujer' } });
    const cache = { get: async () => null, set: async () => undefined, del: async () => undefined } as unknown as PromotionsCacheService;
    const clock = { now: () => BLACK_FRIDAY_START };
    const pricing = new PricingService(prisma as unknown as PrismaService, cache);
    const campaigns = new CampaignService(
      prisma as unknown as PrismaService,
      pricing,
      cache,
      { get: () => 30 } as never,
      clock,
    );

    const active = await campaigns.active();
    expect(active.items).toMatchObject([{ slug: 'black-friday', status: 'active', starts_at: BLACK_FRIDAY_START.toISOString() }]);

    const priced = await pricing.priceProducts([{ product_id: remera.id }], { at: BLACK_FRIDAY_START });
    expect(priced.items[0]).toMatchObject({ discount_pct: 30, ribbon: '30 % OFF' });
  });
});
