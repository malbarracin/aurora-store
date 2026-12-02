import { UnrecoverableError, type Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_JOBS } from '../catalog.constants';
import type { CatalogEventJobData } from './events.processor';
import { EventsProcessor } from './events.processor';
import { ExpirationProcessor } from './expiration.processor';
import { IndexingProcessor, type CatalogIndexJobData } from './indexing.processor';

function jobStub<T>(name: string, data: T, attemptsMade = 0): Job<T> {
  return {
    id: 'job-1',
    name,
    data,
    attemptsMade,
  } as Job<T>;
}

describe('IndexingProcessor / EventsProcessor / ExpirationProcessor (unit)', () => {
  const addDocuments = vi.fn();
  const deleteDocument = vi.fn();
  const waitTask = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    addDocuments.mockReturnValue({ waitTask });
    deleteDocument.mockReturnValue({ waitTask });
  });

  function buildIndexing(overrides?: {
    product?: Record<string, unknown> | null;
    meiliFailAttempts?: number;
  }) {
    let meiliCalls = 0;
    const meiliFailAttempts = overrides?.meiliFailAttempts ?? 0;

    const prisma = {
      product: {
        findUnique: vi.fn().mockResolvedValue(
          overrides?.product === undefined
            ? {
                id: 'prod-1',
                name: 'Zapatilla',
                slug: 'zapatilla',
                description: null,
                price_list: 1000,
                status: 'published',
                category_id: 'cat-1',
                featured: false,
                updated_at: new Date('2026-01-01T00:00:00Z'),
                category: { slug: 'mujer', name: 'Mujer' },
                photos: [],
                variants: [{ color: 'negro', size: '38', stock_on_hand: 2, stock_reserved: 0 }],
              }
            : overrides.product,
        ),
      },
    };

    const meilisearch = {
      getClient: () => ({
        index: () => ({
          addDocuments: (...args: unknown[]) => {
            meiliCalls += 1;
            if (meiliCalls <= meiliFailAttempts) {
              throw new Error(`meili fail attempt ${meiliCalls}`);
            }
            return addDocuments(...args);
          },
          deleteDocument: (...args: unknown[]) => deleteDocument(...args),
        }),
      }),
    };

    const config = {
      get: (key: string) => {
        const values: Record<string, string | number | boolean> = {
          MINIO_ENDPOINT: 'localhost',
          MINIO_PORT: 9000,
          MINIO_USE_SSL: false,
          MINIO_CATALOG_BUCKET: 'catalog',
        };
        return values[key];
      },
    };

    const events = new EventsProcessor({ add: vi.fn().mockResolvedValue(undefined) } as never);
    const expiration = {
      handle: vi.fn().mockResolvedValue(undefined),
    } as unknown as ExpirationProcessor;

    const processor = new IndexingProcessor(
      prisma as never,
      meilisearch as never,
      config as never,
      events,
      expiration,
    );

    return { processor, events, expiration, prisma, addDocuments, deleteDocument, waitTask };
  }

  it('CA-10.1 indexes published product with upsert by id', async () => {
    const { processor, addDocuments: addDocs, waitTask: wait } = buildIndexing();
    await processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }));

    expect(addDocs).toHaveBeenCalledTimes(1);
    const docs = addDocs.mock.calls[0]?.[0] as Array<{ id: string; status: string; colors: string[] }>;
    expect(docs).toHaveLength(1);
    expect(docs[0]?.id).toBe('prod-1');
    expect(docs[0]?.status).toBe('published');
    expect(docs[0]?.colors).toEqual(['negro']);
    expect(wait).toHaveBeenCalled();
    expect(deleteDocument).not.toHaveBeenCalled();
  });

  it('CA-10.2 deletes archived product from index', async () => {
    const { processor, deleteDocument: del, addDocuments: addDocs } = buildIndexing({
      product: {
        id: 'prod-1',
        status: 'archived',
        category: { slug: 'mujer', name: 'Mujer' },
        photos: [],
        variants: [],
      },
    });

    await processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }));

    expect(del).toHaveBeenCalledWith('prod-1');
    expect(addDocs).not.toHaveBeenCalled();
  });

  it('CA-10.3 fails after Meilisearch errors; upsert uses same id (no duplication)', async () => {
    const { processor, addDocuments: addDocs } = buildIndexing({ meiliFailAttempts: 2 });

    // Intentos 1 y 2 fallan; el 3.er process → éxito con el mismo document id (upsert).
    await expect(
      processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }, 0)),
    ).rejects.toThrow('meili fail attempt 1');

    await expect(
      processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }, 1)),
    ).rejects.toThrow('meili fail attempt 2');

    await processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }, 2));
    expect(addDocs).toHaveBeenCalledTimes(1);
    const docs = addDocs.mock.calls[0]?.[0] as Array<{ id: string }>;
    expect(docs[0]?.id).toBe('prod-1');

    // Tres fallos seguidos: la excepción sale; BullMQ marca failed tras attempts: 3.
    addDocs.mockClear();
    const failing = buildIndexing({ meiliFailAttempts: 3 });
    await expect(
      failing.processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }, 0)),
    ).rejects.toThrow('meili fail attempt 1');
    await expect(
      failing.processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }, 1)),
    ).rejects.toThrow('meili fail attempt 2');
    await expect(
      failing.processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }, 2)),
    ).rejects.toThrow('meili fail attempt 3');
    expect(addDocs).not.toHaveBeenCalled();
  });

  it('CA-10.3 queue defaultJobOptions use exponential backoff max 3 attempts', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const mod = readFileSync(resolve(__dirname, '../catalog.module.ts'), 'utf8');
    expect(mod).toContain('attempts: 3');
    expect(mod).toContain("backoff: { type: 'exponential', delay: 1000 }");
  });

  it('CA-TASK-10 #5 catalog.event handles product.updated, stock.changed, stock.back_in_stock', async () => {
    const { processor } = buildIndexing();

    const events: CatalogEventJobData[] = [
      {
        event: 'product.updated',
        product_id: 'p1',
        status: 'published',
        updated_at: '2026-01-01T00:00:00Z',
      },
      {
        event: 'stock.changed',
        product_id: 'p1',
        variant_id: 'v1',
        stock_available: 3,
        updated_at: '2026-01-01T00:00:00Z',
      },
      {
        event: 'stock.back_in_stock',
        product_id: 'p1',
        variant_id: 'v1',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ];

    for (const data of events) {
      await expect(processor.process(jobStub(CATALOG_JOBS.EVENT, data))).resolves.toBeUndefined();
    }

    await expect(
      processor.process(jobStub(CATALOG_JOBS.EVENT, { event: 'unknown' } as never)),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('CA-9.4 expire job delegates to ExpirationProcessor', async () => {
    const { processor, expiration } = buildIndexing();
    await processor.process(jobStub(CATALOG_JOBS.EXPIRE_RESERVATIONS, {}));
    expect(expiration.handle).toHaveBeenCalledTimes(1);
  });

  it('rejects catalog.index without product_id', async () => {
    const { processor } = buildIndexing();
    await expect(
      processor.process(jobStub(CATALOG_JOBS.INDEX, {} as CatalogIndexJobData)),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('CA-10.2 deletes draft or missing product from index (not published)', async () => {
    const draft = buildIndexing({
      product: {
        id: 'prod-draft',
        status: 'draft',
        category: { slug: 'mujer', name: 'Mujer' },
        photos: [],
        variants: [],
      },
    });
    await draft.processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-draft' }));
    expect(draft.deleteDocument).toHaveBeenCalledWith('prod-draft');
    expect(draft.addDocuments).not.toHaveBeenCalled();

    const missing = buildIndexing({ product: null });
    await missing.processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'gone' }));
    expect(missing.deleteDocument).toHaveBeenCalledWith('gone');
    expect(missing.addDocuments).not.toHaveBeenCalled();
  });

  it('CA-10.3 re-index same product_id upserts once per success (no duplicate docs)', async () => {
    const { processor, addDocuments: addDocs } = buildIndexing();
    await processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }));
    await processor.process(jobStub(CATALOG_JOBS.INDEX, { product_id: 'prod-1' }));
    expect(addDocs).toHaveBeenCalledTimes(2);
    for (const call of addDocs.mock.calls) {
      const docs = call[0] as Array<{ id: string }>;
      expect(docs).toHaveLength(1);
      expect(docs[0]?.id).toBe('prod-1');
    }
  });

  it('rejects unknown catalog job name as UnrecoverableError', async () => {
    const { processor } = buildIndexing();
    await expect(processor.process(jobStub('catalog.unknown', {}))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('catalog.event rejects missing payload or product_id', async () => {
    const { processor } = buildIndexing();
    await expect(processor.process(jobStub(CATALOG_JOBS.EVENT, null as never))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    await expect(
      processor.process(
        jobStub(CATALOG_JOBS.EVENT, {
          event: 'product.updated',
          status: 'published',
          updated_at: '2026-01-01T00:00:00Z',
        } as never),
      ),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });
});

describe('ExpirationProcessor scheduler', () => {
  it('CA-9.4 registers upsertJobScheduler every 60s on module init', async () => {
    const upsertJobScheduler = vi.fn().mockResolvedValue(undefined);
    const expirePendingReservations = vi.fn().mockResolvedValue(2);
    const stock = { expirePendingReservations } as never;
    const queue = { upsertJobScheduler } as never;

    const processor = new ExpirationProcessor(stock, queue);
    await processor.onModuleInit();

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      'catalog-expire-reservations',
      { every: 60_000 },
      expect.objectContaining({
        name: CATALOG_JOBS.EXPIRE_RESERVATIONS,
      }),
    );

    await processor.handle(jobStub(CATALOG_JOBS.EXPIRE_RESERVATIONS, {}));
    expect(expirePendingReservations).toHaveBeenCalledTimes(1);
  });

  it('CA-9.4 handle passes Date to expirePendingReservations', async () => {
    const expirePendingReservations = vi.fn().mockResolvedValue(0);
    const processor = new ExpirationProcessor(
      { expirePendingReservations } as never,
      { upsertJobScheduler: vi.fn() } as never,
    );
    const before = Date.now();
    await processor.handle(jobStub(CATALOG_JOBS.EXPIRE_RESERVATIONS, {}));
    const after = Date.now();
    expect(expirePendingReservations).toHaveBeenCalledTimes(1);
    const arg = expirePendingReservations.mock.calls[0]?.[0] as Date;
    expect(arg).toBeInstanceOf(Date);
    expect(arg.getTime()).toBeGreaterThanOrEqual(before);
    expect(arg.getTime()).toBeLessThanOrEqual(after);
  });
});
