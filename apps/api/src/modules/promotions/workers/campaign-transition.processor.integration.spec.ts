import { execFileSync } from 'node:child_process';
import { Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { Job, Queue } from 'bullmq';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../prisma/prisma.service';
import { PROMOTIONS_JOBS } from '../promotions.constants';
import { PricingInvalidationService } from '../services/pricing-invalidation.service';
import type { PromotionsCacheService } from '../services/promotions-cache.service';
import { CampaignTransitionProcessor } from './campaign-transition.processor';

describe('CampaignTransitionProcessor (integración Testcontainers)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let productId: string;
  let queueAdd: ReturnType<typeof vi.fn>;

  function processor(now: Date): CampaignTransitionProcessor {
    const cache = { get: vi.fn(), set: vi.fn(), del: vi.fn() } as unknown as PromotionsCacheService;
    const invalidation = new PricingInvalidationService(prisma as unknown as PrismaService, cache);
    queueAdd = vi.fn().mockResolvedValue({ id: 'evt-1' });
    return new CampaignTransitionProcessor(
      prisma as unknown as PrismaService,
      { now: () => now },
      invalidation,
      { add: queueAdd, upsertJobScheduler: vi.fn() } as unknown as Queue,
    );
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
    await prisma.flashOffer.deleteMany();
    await prisma.discount.deleteMany();
    await prisma.campaign.deleteMany();
    await prisma.product.deleteMany();
    await prisma.category.deleteMany();

    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer-transition' } });
    const product = await prisma.product.create({
      data: {
        name: 'Zapatilla BF',
        slug: 'zapatilla-bf',
        price_list: 1_299_900,
        status: 'published',
        category_id: category.id,
      },
    });
    productId = product.id;
  });

  it('CA-4.2 / CA-6.3 con reloj simulado 00:00 Argentina activa Black Friday y encola campaign.started', async () => {
    const campaign = await prisma.campaign.create({
      data: {
        name: 'Black Friday',
        slug: 'black-friday',
        starts_at: new Date('2026-11-29T03:00:00.000Z'),
        ends_at: new Date('2026-11-30T03:00:00.000Z'),
        theme: 'black_friday',
        status: 'upcoming',
        created_by: '00000000-0000-4000-8000-0000000000ad',
      },
    });

    await processor(new Date('2026-11-29T03:00:00.000Z')).handle({ id: 'job-start' } as Job);

    const updated = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(updated.status).toBe('active');
    expect(queueAdd).toHaveBeenCalledWith(PROMOTIONS_JOBS.EVENT, {
      event: 'campaign.started',
      campaign_id: campaign.id,
      slug: 'black-friday',
      started_at: '2026-11-29T03:00:00.000Z',
    });
  });

  it('CA-4.3 con reloj simulado después de ends_at cierra la campaña y encola campaign.ended', async () => {
    const campaign = await prisma.campaign.create({
      data: {
        name: 'Black Friday',
        slug: 'black-friday-end',
        starts_at: new Date('2026-11-29T03:00:00.000Z'),
        ends_at: new Date('2026-11-30T03:00:00.000Z'),
        theme: 'black_friday',
        status: 'active',
        created_by: '00000000-0000-4000-8000-0000000000ad',
      },
    });

    await processor(new Date('2026-11-30T03:00:01.000Z')).handle({ id: 'job-end' } as Job);

    const updated = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(updated.status).toBe('ended');
    expect(queueAdd).toHaveBeenCalledWith(PROMOTIONS_JOBS.EVENT, {
      event: 'campaign.ended',
      campaign_id: campaign.id,
      slug: 'black-friday-end',
      ended_at: '2026-11-30T03:00:01.000Z',
    });
  });

  it('CA-5.3 cierra la oferta relámpago vencida', async () => {
    const discount = await prisma.discount.create({
      data: {
        type: 'percentage',
        value: 5000,
        scope: 'product',
        scope_id: productId,
        starts_at: new Date('2026-11-29T03:00:00.000Z'),
        ends_at: new Date('2026-11-29T06:00:00.000Z'),
        created_by: '00000000-0000-4000-8000-0000000000ad',
      },
    });
    const offer = await prisma.flashOffer.create({
      data: {
        product_id: productId,
        discount_id: discount.id,
        stock: 5,
        starts_at: new Date('2026-11-29T03:00:00.000Z'),
        ends_at: new Date('2026-11-29T06:00:00.000Z'),
        status: 'active',
        created_by: '00000000-0000-4000-8000-0000000000ad',
      },
    });

    await processor(new Date('2026-11-29T06:00:01.000Z')).handle({ id: 'job-flash-end' } as Job);

    const updated = await prisma.flashOffer.findUniqueOrThrow({ where: { id: offer.id } });
    expect(updated.status).toBe('ended');
  });
});
