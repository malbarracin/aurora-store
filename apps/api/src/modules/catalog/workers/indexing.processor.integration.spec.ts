import { execFileSync } from 'node:child_process';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, ProductStatus } from '@prisma/client';
import type { Job } from 'bullmq';
import { Meilisearch } from 'meilisearch';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_JOBS, PRODUCTS_INDEX } from '../catalog.constants';
import { MeilisearchIndexService } from '../services/meilisearch-index.service';
import type { ProductSearchDocument } from '../services/search.service';
import { EventsProcessor } from './events.processor';
import { ExpirationProcessor } from './expiration.processor';
import { IndexingProcessor } from './indexing.processor';

describe('IndexingProcessor Meilisearch integration', () => {
  let pg: StartedTestContainer;
  let meili: StartedTestContainer;
  let prisma: PrismaClient;
  let processor: IndexingProcessor;
  let meiliHost: string;
  let categoryId: string;
  let productId: string;

  beforeAll(async () => {
    pg = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();

    meili = await new GenericContainer('getmeili/meilisearch:v1.14')
      .withEnvironment({ MEILI_MASTER_KEY: 'masterKey', MEILI_ENV: 'development' })
      .withExposedPorts(7700)
      .withWaitStrategy(Wait.forHttp('/health', 7700).forStatusCode(200))
      .start();

    const databaseUrl = `postgresql://test:test@${pg.getHost()}:${pg.getMappedPort(5432)}/test`;
    meiliHost = `http://${meili.getHost()}:${meili.getMappedPort(7700)}`;

    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });

    const config = {
      get: (key: string) => {
        const map: Record<string, string | number | boolean> = {
          MEILISEARCH_HOST: meiliHost,
          MEILISEARCH_API_KEY: 'masterKey',
          MINIO_ENDPOINT: 'localhost',
          MINIO_PORT: 9000,
          MINIO_USE_SSL: false,
          MINIO_CATALOG_BUCKET: 'catalog',
        };
        return map[key];
      },
    } as unknown as ConfigService;

    const meilisearch = new MeilisearchIndexService(config);
    await meilisearch.ensureProductsIndex();

    const events = new EventsProcessor({ add: vi.fn().mockResolvedValue(undefined) } as never);
    const expiration = { handle: vi.fn() } as unknown as ExpirationProcessor;
    processor = new IndexingProcessor(prisma as never, meilisearch, config, events, expiration);
  }, 180_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await Promise.all([pg?.stop(), meili?.stop()]);
  });

  beforeEach(async () => {
    await prisma.stockReservation.deleteMany();
    await prisma.stockAdjustment.deleteMany();
    await prisma.productPhoto.deleteMany();
    await prisma.variant.deleteMany();
    await prisma.productCollection.deleteMany();
    await prisma.product.deleteMany();
    await prisma.collection.deleteMany();
    await prisma.category.deleteMany();

    const client = new Meilisearch({ host: meiliHost, apiKey: 'masterKey' });
    await client.index(PRODUCTS_INDEX).deleteAllDocuments().waitTask();

    const category = await prisma.category.create({
      data: { name: 'Mujer', slug: 'mujer' },
    });
    categoryId = category.id;

    const product = await prisma.product.create({
      data: {
        name: 'Zapatilla Running Negra',
        slug: 'zapatilla-running-negra',
        description: 'Zapatilla de running',
        price_list: 1_299_900,
        status: ProductStatus.draft,
        category_id: categoryId,
        featured: false,
        variants: {
          create: [{ sku: `SKU-${Date.now()}`, color: 'negro', size: '38', stock_on_hand: 5 }],
        },
      },
    });
    productId = product.id;
  });

  function indexJob(product_id: string): Job<{ product_id: string }> {
    return {
      id: 'idx-1',
      name: CATALOG_JOBS.INDEX,
      data: { product_id },
      attemptsMade: 0,
    } as Job<{ product_id: string }>;
  }

  it('CA-10.1 publish → catalog.index → document searchable in Meilisearch', async () => {
    await prisma.product.update({
      where: { id: productId },
      data: { status: ProductStatus.published },
    });

    const started = Date.now();
    await processor.process(indexJob(productId));
    expect(Date.now() - started).toBeLessThan(10_000);

    const client = new Meilisearch({ host: meiliHost, apiKey: 'masterKey' });
    const result = await client.index<ProductSearchDocument>(PRODUCTS_INDEX).search('zapatilla negra', {
      filter: ['status = published'],
    });
    expect(result.hits.some((h) => h.id === productId)).toBe(true);
  });

  it('CA-10.2 archive → catalog.index → document removed from index', async () => {
    await prisma.product.update({
      where: { id: productId },
      data: { status: ProductStatus.published },
    });
    await processor.process(indexJob(productId));

    await prisma.product.update({
      where: { id: productId },
      data: { status: ProductStatus.archived },
    });
    await processor.process(indexJob(productId));

    const client = new Meilisearch({ host: meiliHost, apiKey: 'masterKey' });
    await expect(client.index(PRODUCTS_INDEX).getDocument(productId)).rejects.toMatchObject({
      cause: { code: 'document_not_found' },
    });
  });

  it('CA-10.3 double catalog.index upsert keeps a single document by id', async () => {
    await prisma.product.update({
      where: { id: productId },
      data: { status: ProductStatus.published, name: 'Zapatilla Running Negra v1' },
    });
    await processor.process(indexJob(productId));

    await prisma.product.update({
      where: { id: productId },
      data: { name: 'Zapatilla Running Negra v2' },
    });
    await processor.process(indexJob(productId));

    const client = new Meilisearch({ host: meiliHost, apiKey: 'masterKey' });
    const stats = await client.index(PRODUCTS_INDEX).getStats();
    expect(stats.numberOfDocuments).toBe(1);
    const doc = await client.index<ProductSearchDocument>(PRODUCTS_INDEX).getDocument(productId);
    expect(doc.name).toBe('Zapatilla Running Negra v2');
  });
});
