import { UnrecoverableError, type Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PROMOTIONS_JOBS } from '../promotions.constants';
import { CampaignTransitionProcessor } from './campaign-transition.processor';
import { CsvImportProcessor } from './csv-import.processor';
import { EventsProcessor, type PromotionsEventJobData } from './events.processor';
import { PriceHistoryProcessor } from './price-history.processor';
import { PromotionsProcessor } from './promotions.processor';

function jobStub<T>(name: string, data: T): Job<T> {
  return { id: 'job-1', name, data, attemptsMade: 0 } as Job<T>;
}

describe('PromotionsProcessor / EventsProcessor / CampaignTransitionProcessor (unit)', () => {
  function build() {
    const events = new EventsProcessor();
    const transitions = {
      handle: vi.fn().mockResolvedValue(undefined),
    } as unknown as CampaignTransitionProcessor;
    const csvImport = {
      handle: vi.fn().mockResolvedValue({ total_rows: 1, imported: 1, errors: [] }),
    } as unknown as CsvImportProcessor;
    const priceHistory = {
      handle: vi.fn().mockResolvedValue(undefined),
    } as unknown as PriceHistoryProcessor;

    const processor = new PromotionsProcessor(events, transitions, csvImport, priceHistory);
    return { processor, events, transitions, csvImport, priceHistory };
  }

  it('CA-TASK-32 #1 despacha por job.name y un solo @Processor en la cola promotions', async () => {
    const { processor, transitions, csvImport, priceHistory } = build();

    await processor.process(jobStub(PROMOTIONS_JOBS.CAMPAIGN_TRANSITIONS, {}));
    expect(transitions.handle).toHaveBeenCalledTimes(1);

    await processor.process(
      jobStub(PROMOTIONS_JOBS.CSV_IMPORT, { total_rows: 1, rows: [], errors: [], performed_by: 'u', role: 'admin' }),
    );
    expect(csvImport.handle).toHaveBeenCalledTimes(1);

    await processor.process(
      jobStub(PROMOTIONS_JOBS.CATALOG_EVENT, { event: 'product.updated', product_id: 'p1' }),
    );
    expect(priceHistory.handle).toHaveBeenCalledTimes(1);

    const source = readFileSync(resolve(__dirname, './promotions.processor.ts'), 'utf8');
    const moduleSource = readFileSync(resolve(__dirname, '../promotions.module.ts'), 'utf8');
    expect(source).toContain("@Processor(PROMOTIONS_QUEUE)");
    expect(source).toContain('job.name');
    expect(moduleSource).toContain('attempts: 3');
    expect(moduleSource).toContain("backoff: { type: 'exponential', delay: 1000 }");

    const workerFiles = [
      'promotions.processor.ts',
      'events.processor.ts',
      'campaign-transition.processor.ts',
      'csv-import.processor.ts',
      'price-history.processor.ts',
    ];
    const processors = workerFiles.filter((file) =>
      readFileSync(resolve(__dirname, file), 'utf8').includes('@Processor('),
    );
    expect(processors).toEqual(['promotions.processor.ts']);
  });

  it('CA-TASK-32 #2 events.processor valida campaign.started/ended, flash_offer.sold_out y price.dropped', async () => {
    const { processor } = build();
    const events: PromotionsEventJobData[] = [
      {
        event: 'campaign.started',
        campaign_id: 'c1',
        slug: 'black-friday',
        started_at: '2026-11-29T03:00:00.000Z',
      },
      {
        event: 'campaign.ended',
        campaign_id: 'c1',
        slug: 'black-friday',
        ended_at: '2026-11-30T03:00:00.000Z',
      },
      {
        event: 'flash_offer.sold_out',
        flash_offer_id: 'f1',
        product_id: 'p1',
        variant_id: null,
        sold_out_at: '2026-11-29T04:00:00.000Z',
      },
      {
        event: 'price.dropped',
        product_id: 'p1',
        price_before: 1000,
        price_final: 700,
        discount_pct: 30,
        updated_at: '2026-11-29T03:00:00.000Z',
      },
    ];

    for (const payload of events) {
      await expect(processor.process(jobStub(PROMOTIONS_JOBS.EVENT, payload))).resolves.toBeUndefined();
    }

    await expect(
      processor.process(jobStub(PROMOTIONS_JOBS.EVENT, { event: 'unknown' } as never)),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    await expect(
      processor.process(
        jobStub(PROMOTIONS_JOBS.EVENT, {
          event: 'campaign.started',
          campaign_id: '',
          slug: 'black-friday',
          started_at: '2026-11-29T03:00:00.000Z',
        }),
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('CA-TASK-32 #3 campaign-transition usa upsertJobScheduler cada 60 s', () => {
    const source = readFileSync(resolve(__dirname, './campaign-transition.processor.ts'), 'utf8');
    expect(source).toContain('upsertJobScheduler');
    expect(source).toContain('60_000');
    expect(source).toContain('DATE_PROVIDER');
  });

  it('rechaza jobs desconocidos', async () => {
    const { processor } = build();
    await expect(processor.process(jobStub('promotions.unknown', {}))).rejects.toBeInstanceOf(UnrecoverableError);
  });
});
