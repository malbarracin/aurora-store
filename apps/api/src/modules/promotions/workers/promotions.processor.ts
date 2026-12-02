import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { PROMOTIONS_JOBS, PROMOTIONS_QUEUE } from '../promotions.constants';
import { CampaignTransitionProcessor } from './campaign-transition.processor';
import { CsvImportProcessor } from './csv-import.processor';
import { EventsProcessor, type PromotionsEventJobData } from './events.processor';
import { PriceHistoryProcessor, type CatalogEventJobData } from './price-history.processor';
import type { CsvImportJobData } from '../services/csv-import.service';

/**
 * Worker BullMQ de la cola `promotions` (ADR-007).
 * Un solo `@Processor` despacha por `job.name` a los procesadores especializados.
 */
@Processor(PROMOTIONS_QUEUE)
@Injectable()
export class PromotionsProcessor extends WorkerHost {
  constructor(
    @Inject(EventsProcessor) private readonly events: EventsProcessor,
    @Inject(CampaignTransitionProcessor) private readonly transitions: CampaignTransitionProcessor,
    @Inject(CsvImportProcessor) private readonly csvImport: CsvImportProcessor,
    @Inject(PriceHistoryProcessor) private readonly priceHistory: PriceHistoryProcessor,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case PROMOTIONS_JOBS.EVENT:
        await this.events.handle(job as Job<PromotionsEventJobData>);
        return;
      case PROMOTIONS_JOBS.CAMPAIGN_TRANSITIONS:
        await this.transitions.handle(job);
        return;
      case PROMOTIONS_JOBS.CSV_IMPORT:
        return this.csvImport.handle(job as Job<CsvImportJobData>);
      case PROMOTIONS_JOBS.CATALOG_EVENT:
        await this.priceHistory.handle(job as Job<CatalogEventJobData>);
        return;
      default:
        throw new UnrecoverableError(`Unknown promotions job: ${job.name}`);
    }
  }
}
