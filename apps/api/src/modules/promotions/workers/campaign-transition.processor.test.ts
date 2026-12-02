import type { Job, Queue } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { PROMOTIONS_JOBS } from '../promotions.constants';
import type { PricingInvalidationService } from '../services/pricing-invalidation.service';
import { CampaignTransitionProcessor } from './campaign-transition.processor';

describe('CampaignTransitionProcessor', () => {
  it('CA-4.2 / CA-6.3 activa campaña upcoming y encola campaign.started', async () => {
    const now = new Date('2026-11-29T03:00:00.000Z');
    const campaign = { id: 'c1', slug: 'black-friday' };
    const prisma = {
      campaign: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([campaign])
          .mockResolvedValueOnce([]),
        update: vi.fn(),
      },
      flashOffer: {
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
      },
    };
    const queueAdd = vi.fn().mockResolvedValue({ id: 'evt-1' });
    const invalidation = { forCampaign: vi.fn(), forProducts: vi.fn() };
    const processor = new CampaignTransitionProcessor(
      prisma as never,
      { now: () => now },
      invalidation as unknown as PricingInvalidationService,
      { add: queueAdd, upsertJobScheduler: vi.fn() } as unknown as Queue,
    );

    await processor.handle({ id: 'job-1' } as Job);

    expect(prisma.campaign.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { status: 'active' },
    });
    expect(invalidation.forCampaign).toHaveBeenCalledWith('c1');
    expect(queueAdd).toHaveBeenCalledWith(PROMOTIONS_JOBS.EVENT, {
      event: 'campaign.started',
      campaign_id: 'c1',
      slug: 'black-friday',
      started_at: now.toISOString(),
    });
  });

  it('CA-4.3 encola campaign.ended al pasar ends_at', async () => {
    const now = new Date('2026-11-30T03:00:01.000Z');
    const campaign = { id: 'c1', slug: 'black-friday', status: 'active' };
    const prisma = {
      campaign: {
        findMany: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([campaign]),
        update: vi.fn(),
      },
      flashOffer: {
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
      },
    };
    const queueAdd = vi.fn().mockResolvedValue({ id: 'evt-2' });
    const processor = new CampaignTransitionProcessor(
      prisma as never,
      { now: () => now },
      { forCampaign: vi.fn(), forProducts: vi.fn() } as unknown as PricingInvalidationService,
      { add: queueAdd, upsertJobScheduler: vi.fn() } as unknown as Queue,
    );

    await processor.handle({ id: 'job-2' } as Job);

    expect(prisma.campaign.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { status: 'ended' },
    });
    expect(queueAdd).toHaveBeenCalledWith(PROMOTIONS_JOBS.EVENT, {
      event: 'campaign.ended',
      campaign_id: 'c1',
      slug: 'black-friday',
      ended_at: now.toISOString(),
    });
  });

  it('CA-5.3 cierra ofertas relámpago vencidas', async () => {
    const now = new Date('2026-11-29T06:00:01.000Z');
    const offer = { id: 'f1', product_id: 'p1', status: 'active' };
    const prisma = {
      campaign: {
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
      },
      flashOffer: {
        findMany: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([offer]),
        update: vi.fn(),
      },
    };
    const invalidation = { forCampaign: vi.fn(), forProducts: vi.fn() };
    const processor = new CampaignTransitionProcessor(
      prisma as never,
      { now: () => now },
      invalidation as unknown as PricingInvalidationService,
      { add: vi.fn(), upsertJobScheduler: vi.fn() } as unknown as Queue,
    );

    await processor.handle({ id: 'job-3' } as Job);

    expect(prisma.flashOffer.update).toHaveBeenCalledWith({
      where: { id: 'f1' },
      data: { status: 'ended' },
    });
    expect(invalidation.forProducts).toHaveBeenCalledWith(['p1']);
  });

  it('activa ofertas relámpago upcoming al llegar starts_at', async () => {
    const now = new Date('2026-11-29T03:00:00.000Z');
    const offer = { id: 'f1', product_id: 'p1' };
    const prisma = {
      campaign: {
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
      },
      flashOffer: {
        findMany: vi.fn().mockResolvedValueOnce([offer]).mockResolvedValueOnce([]),
        update: vi.fn(),
      },
    };
    const invalidation = { forCampaign: vi.fn(), forProducts: vi.fn() };
    const processor = new CampaignTransitionProcessor(
      prisma as never,
      { now: () => now },
      invalidation as unknown as PricingInvalidationService,
      { add: vi.fn(), upsertJobScheduler: vi.fn() } as unknown as Queue,
    );

    await processor.handle({ id: 'job-4' } as Job);

    expect(prisma.flashOffer.update).toHaveBeenCalledWith({
      where: { id: 'f1' },
      data: { status: 'active' },
    });
    expect(invalidation.forProducts).toHaveBeenCalledWith(['p1']);
  });
});
