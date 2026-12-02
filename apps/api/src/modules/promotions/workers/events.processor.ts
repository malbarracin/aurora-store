import { Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';

export type CampaignStartedEvent = {
  event: 'campaign.started';
  campaign_id: string;
  slug: string;
  started_at: string;
};

export type CampaignEndedEvent = {
  event: 'campaign.ended';
  campaign_id: string;
  slug: string;
  ended_at: string;
};

export type FlashOfferSoldOutEvent = {
  event: 'flash_offer.sold_out';
  flash_offer_id: string;
  product_id: string;
  variant_id: string | null;
  sold_out_at: string;
};

export type PriceDroppedEvent = {
  event: 'price.dropped';
  product_id: string;
  price_before: number;
  price_final: number;
  discount_pct: number;
  updated_at: string;
};

export type PromotionsEventJobData =
  | CampaignStartedEvent
  | CampaignEndedEvent
  | FlashOfferSoldOutEvent
  | PriceDroppedEvent;

const KNOWN_EVENTS = new Set([
  'campaign.started',
  'campaign.ended',
  'flash_offer.sold_out',
  'price.dropped',
]);

/**
 * Procesa jobs `promotions.event`: valida el payload y deja el evento listo
 * para consumidores (E8/E9) con log estructurado.
 */
@Injectable()
export class EventsProcessor {
  private readonly logger = new Logger(EventsProcessor.name);

  async handle(job: Job<PromotionsEventJobData>): Promise<void> {
    const data = job.data;
    if (!data || typeof data !== 'object' || !('event' in data)) {
      throw new UnrecoverableError('promotions.event requires event payload');
    }

    if (!KNOWN_EVENTS.has(data.event)) {
      throw new UnrecoverableError(`Unknown promotions.event type: ${String(data.event)}`);
    }

    switch (data.event) {
      case 'campaign.started':
        this.assertString(data.campaign_id, 'campaign_id');
        this.assertString(data.slug, 'slug');
        this.assertString(data.started_at, 'started_at');
        this.logger.log({
          msg: 'domain event emitted',
          event: data.event,
          campaign_id: data.campaign_id,
          slug: data.slug,
          started_at: data.started_at,
          jobId: job.id,
        });
        return;
      case 'campaign.ended':
        this.assertString(data.campaign_id, 'campaign_id');
        this.assertString(data.slug, 'slug');
        this.assertString(data.ended_at, 'ended_at');
        this.logger.log({
          msg: 'domain event emitted',
          event: data.event,
          campaign_id: data.campaign_id,
          slug: data.slug,
          ended_at: data.ended_at,
          jobId: job.id,
        });
        return;
      case 'flash_offer.sold_out':
        this.assertString(data.flash_offer_id, 'flash_offer_id');
        this.assertString(data.product_id, 'product_id');
        this.assertString(data.sold_out_at, 'sold_out_at');
        this.logger.log({
          msg: 'domain event emitted',
          event: data.event,
          flash_offer_id: data.flash_offer_id,
          product_id: data.product_id,
          variant_id: data.variant_id,
          sold_out_at: data.sold_out_at,
          jobId: job.id,
        });
        return;
      case 'price.dropped':
        this.assertString(data.product_id, 'product_id');
        this.assertString(data.updated_at, 'updated_at');
        this.logger.log({
          msg: 'domain event emitted',
          event: data.event,
          product_id: data.product_id,
          price_before: data.price_before,
          price_final: data.price_final,
          discount_pct: data.discount_pct,
          updated_at: data.updated_at,
          jobId: job.id,
        });
        return;
    }
  }

  private assertString(value: unknown, field: string): asserts value is string {
    if (!value || typeof value !== 'string') {
      throw new UnrecoverableError(`promotions.event requires ${field}`);
    }
  }
}
