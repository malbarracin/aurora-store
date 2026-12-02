import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { UnrecoverableError, type Job, type Queue } from 'bullmq';

export type CatalogEventJobData =
  | {
      event: 'product.updated';
      product_id: string;
      status: string;
      updated_at: string;
    }
  | {
      event: 'stock.changed';
      variant_id: string;
      product_id: string;
      stock_available: number;
      updated_at: string;
    }
  | {
      event: 'stock.back_in_stock';
      variant_id: string;
      product_id: string;
      updated_at: string;
    };

const KNOWN_EVENTS = new Set(['product.updated', 'stock.changed', 'stock.back_in_stock']);

/**
 * Procesa jobs `catalog.event`: valida el payload y deja el evento listo
 * para consumidores (E8/E9) con log estructurado. Un solo worker de la cola
 * `catalog` despacha aquí desde IndexingProcessor.
 */
@Injectable()
export class EventsProcessor {
  private readonly logger = new Logger(EventsProcessor.name);

  constructor(@InjectQueue('promotions') private readonly promotionsQueue: Queue) {}

  async handle(job: Job<CatalogEventJobData>): Promise<void> {
    const data = job.data;
    if (!data || typeof data !== 'object' || !('event' in data)) {
      throw new UnrecoverableError('catalog.event requires event payload');
    }

    if (!KNOWN_EVENTS.has(data.event)) {
      throw new UnrecoverableError(`Unknown catalog.event type: ${String((data as { event: string }).event)}`);
    }

    if (!data.product_id || typeof data.product_id !== 'string') {
      throw new UnrecoverableError('catalog.event requires product_id');
    }

    if (data.event === 'product.updated') {
      await this.promotionsQueue.add('promotions.catalog-event', data, {
        jobId: job.id ? `catalog-${job.id}` : undefined,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: false,
      });
      this.logger.log({
        msg: 'domain event emitted',
        event: data.event,
        product_id: data.product_id,
        status: data.status,
        updated_at: data.updated_at,
        jobId: job.id,
      });
      return;
    }

    if (data.event === 'stock.changed') {
      this.logger.log({
        msg: 'domain event emitted',
        event: data.event,
        product_id: data.product_id,
        variant_id: data.variant_id,
        stock_available: data.stock_available,
        updated_at: data.updated_at,
        jobId: job.id,
      });
      return;
    }

    this.logger.log({
      msg: 'domain event emitted',
      event: data.event,
      product_id: data.product_id,
      variant_id: data.variant_id,
      updated_at: data.updated_at,
      jobId: job.id,
    });
  }
}
