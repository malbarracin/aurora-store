import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { DATE_PROVIDER, type DateProvider } from '../clock';
import { PROMOTIONS_JOBS, PROMOTIONS_QUEUE } from '../promotions.constants';
import { PricingInvalidationService } from '../services/pricing-invalidation.service';
import type {
  CampaignEndedEvent,
  CampaignStartedEvent,
  PromotionsEventJobData,
} from './events.processor';

/** Intervalo del job repetible de transiciones de campaña/oferta (CA-4.2, CA-4.3, CA-5.3). */
export const CAMPAIGN_TRANSITIONS_EVERY_MS = 60_000;

const CAMPAIGN_TRANSITIONS_SCHEDULER_ID = 'promotions-campaign-transitions';

/**
 * Job `promotions.campaign-transitions`: activa o cierra campañas y ofertas
 * cuyo `starts_at` / `ends_at` ya llegó, y encola los eventos de dominio.
 * Usa `DATE_PROVIDER` (ADR-008) para pruebas con reloj simulado.
 */
@Injectable()
export class CampaignTransitionProcessor implements OnModuleInit {
  private readonly logger = new Logger(CampaignTransitionProcessor.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DATE_PROVIDER) private readonly clock: DateProvider,
    @Inject(PricingInvalidationService) private readonly invalidation: PricingInvalidationService,
    @InjectQueue(PROMOTIONS_QUEUE) private readonly queue: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      CAMPAIGN_TRANSITIONS_SCHEDULER_ID,
      { every: CAMPAIGN_TRANSITIONS_EVERY_MS },
      {
        name: PROMOTIONS_JOBS.CAMPAIGN_TRANSITIONS,
        data: {},
        opts: {
          removeOnComplete: true,
          removeOnFail: false,
        },
      },
    );
    this.logger.log({
      msg: 'promotions.campaign-transitions scheduler registered',
      every_ms: CAMPAIGN_TRANSITIONS_EVERY_MS,
    });
  }

  async handle(job: Job): Promise<void> {
    const now = this.clock.now();
    const started = await this.activateCampaigns(now);
    const ended = await this.endCampaigns(now);
    const flashStarted = await this.activateFlashOffers(now);
    const flashEnded = await this.endFlashOffers(now);

    this.logger.log({
      msg: 'promotions.campaign-transitions completed',
      jobId: job.id,
      now: now.toISOString(),
      campaigns_started: started,
      campaigns_ended: ended,
      flash_offers_started: flashStarted,
      flash_offers_ended: flashEnded,
    });
  }

  /** CA-4.2 / CA-6.3: `upcoming` con `starts_at <= now` → `active` + `campaign.started`. */
  private async activateCampaigns(now: Date): Promise<number> {
    const rows = await this.prisma.campaign.findMany({
      where: { status: 'upcoming', starts_at: { lte: now }, ends_at: { gt: now } },
      select: { id: true, slug: true },
    });
    for (const campaign of rows) {
      await this.prisma.campaign.update({
        where: { id: campaign.id },
        data: { status: 'active' },
      });
      await this.invalidation.forCampaign(campaign.id);
      await this.enqueueEvent({
        event: 'campaign.started',
        campaign_id: campaign.id,
        slug: campaign.slug,
        started_at: now.toISOString(),
      } satisfies CampaignStartedEvent);
      this.logger.log({
        msg: 'campaign status transition',
        campaign_id: campaign.id,
        from: 'upcoming',
        to: 'active',
      });
    }
    return rows.length;
  }

  /** CA-4.3: campaña vigente pasada `ends_at` → `ended` + `campaign.ended`. */
  private async endCampaigns(now: Date): Promise<number> {
    const rows = await this.prisma.campaign.findMany({
      where: { status: { in: ['upcoming', 'active'] }, ends_at: { lte: now } },
      select: { id: true, slug: true, status: true },
    });
    for (const campaign of rows) {
      await this.prisma.campaign.update({
        where: { id: campaign.id },
        data: { status: 'ended' },
      });
      await this.invalidation.forCampaign(campaign.id);
      await this.enqueueEvent({
        event: 'campaign.ended',
        campaign_id: campaign.id,
        slug: campaign.slug,
        ended_at: now.toISOString(),
      } satisfies CampaignEndedEvent);
      this.logger.log({
        msg: 'campaign status transition',
        campaign_id: campaign.id,
        from: campaign.status,
        to: 'ended',
      });
    }
    return rows.length;
  }

  private async activateFlashOffers(now: Date): Promise<number> {
    const rows = await this.prisma.flashOffer.findMany({
      where: { status: 'upcoming', starts_at: { lte: now }, ends_at: { gt: now } },
      select: { id: true, product_id: true },
    });
    for (const offer of rows) {
      await this.prisma.flashOffer.update({
        where: { id: offer.id },
        data: { status: 'active' },
      });
      await this.invalidation.forProducts([offer.product_id]);
      this.logger.log({
        msg: 'flash offer status transition',
        flash_offer_id: offer.id,
        from: 'upcoming',
        to: 'active',
      });
    }
    return rows.length;
  }

  /** CA-5.3: oferta activa pasada `ends_at` → `ended` (vuelve al precio normal). */
  private async endFlashOffers(now: Date): Promise<number> {
    const rows = await this.prisma.flashOffer.findMany({
      where: { status: { in: ['upcoming', 'active'] }, ends_at: { lte: now } },
      select: { id: true, product_id: true, status: true },
    });
    for (const offer of rows) {
      await this.prisma.flashOffer.update({
        where: { id: offer.id },
        data: { status: 'ended' },
      });
      await this.invalidation.forProducts([offer.product_id]);
      this.logger.log({
        msg: 'flash offer status transition',
        flash_offer_id: offer.id,
        from: offer.status,
        to: 'ended',
      });
    }
    return rows.length;
  }

  private async enqueueEvent(payload: PromotionsEventJobData): Promise<void> {
    await this.queue.add(PROMOTIONS_JOBS.EVENT, payload);
  }
}
