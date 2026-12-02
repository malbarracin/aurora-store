import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Meilisearch } from 'meilisearch';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRODUCTS_FILTERABLE_ATTRIBUTES,
  PRODUCTS_INDEX,
  PRODUCTS_SEARCHABLE_ATTRIBUTES,
  PRODUCTS_SORTABLE_ATTRIBUTES,
  PRODUCTS_SYNONYMS,
} from '../catalog.constants';
import type { ProductSearchDocument } from '../services/search.service';
import { SEED_CATEGORIES, SEED_PER_CATEGORY, SEED_PRODUCT_COUNT } from './catalog-data';
import { deterministicUuid, seedCatalog, type CatalogSeedDeps } from './catalog.seed';
import { PLACEHOLDER_ORIGIN, PLACEHOLDER_PNG } from './placeholder-image';

describe('catalog.seed integration', () => {
  let pg: StartedTestContainer;
  let meili: StartedTestContainer;
  let prisma: PrismaClient;
  let meiliHost: string;
  let putObjectMock: ReturnType<typeof vi.fn>;
  let indexJobs: string[];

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
    try {
      await client.index(PRODUCTS_INDEX).deleteAllDocuments().waitTask();
    } catch {
      // índice puede no existir aún
    }

    putObjectMock = vi.fn().mockResolvedValue(undefined);
    indexJobs = [];
  });

  function buildDeps(): CatalogSeedDeps {
    const meiliClient = new Meilisearch({ host: meiliHost, apiKey: 'masterKey' });
    return {
      prisma,
      storage: {
        putObject: putObjectMock,
      },
      indexer: {
        async ensureIndex() {
          try {
            await meiliClient.createIndex(PRODUCTS_INDEX, { primaryKey: 'id' }).waitTask();
          } catch (error) {
            const code =
              error && typeof error === 'object' && 'code' in error
                ? String((error as { code: unknown }).code)
                : '';
            if (code !== 'index_already_exists') throw error;
          }
          await meiliClient
            .index(PRODUCTS_INDEX)
            .updateSettings({
              searchableAttributes: [...PRODUCTS_SEARCHABLE_ATTRIBUTES],
              filterableAttributes: [...PRODUCTS_FILTERABLE_ATTRIBUTES],
              sortableAttributes: [...PRODUCTS_SORTABLE_ATTRIBUTES],
              synonyms: PRODUCTS_SYNONYMS,
            })
            .waitTask();
        },
        async upsertDocument(doc) {
          await meiliClient.index<ProductSearchDocument>(PRODUCTS_INDEX).addDocuments([doc]).waitTask();
        },
      },
      queue: {
        async addIndexJob(productId) {
          indexJobs.push(productId);
        },
      },
      objectUrl: (key) => `http://localhost:9000/catalog/${key}`,
    };
  }

  it('CA-10.4 #1 seeds exactly 60 products (15 per category) with variants and stock > 0', async () => {
    const result = await seedCatalog(buildDeps());

    expect(result.products).toBe(SEED_PRODUCT_COUNT);
    expect(result.categories).toBe(SEED_CATEGORIES.length);
    expect(result.indexed).toBe(SEED_PRODUCT_COUNT);

    const byCategory = await prisma.product.groupBy({
      by: ['category_id'],
      _count: { _all: true },
    });
    expect(byCategory).toHaveLength(4);
    for (const row of byCategory) {
      expect(row._count._all).toBe(SEED_PER_CATEGORY);
    }

    const products = await prisma.product.findMany({
      include: { variants: true, photos: true, category: true },
    });
    expect(products).toHaveLength(60);
    for (const p of products) {
      expect(p.status).toBe('published');
      expect(p.variants.length).toBeGreaterThanOrEqual(2);
      expect(p.variants.every((v) => v.stock_on_hand > 0)).toBe(true);
      expect(p.photos.length).toBeGreaterThanOrEqual(1);
    }

    const names = SEED_CATEGORIES.map((c) => c.name).sort();
    const loaded = [...new Set(products.map((p) => p.category.name))].sort();
    expect(loaded).toEqual(names);
  });

  it('CA-10.4 #2 uploads at least one photo per product under products/<id>/<uuid>.ext', async () => {
    await seedCatalog(buildDeps());

    expect(putObjectMock).toHaveBeenCalledTimes(60);
    const products = await prisma.product.findMany({ include: { photos: true } });
    for (const p of products) {
      const key = p.photos[0]?.minio_key ?? '';
      expect(key).toMatch(new RegExp(`^products/${p.id}/[0-9a-f-]{36}\\.png$`));
      expect(putObjectMock).toHaveBeenCalledWith(key, PLACEHOLDER_PNG, 'image/png');
    }
  });

  it('CA-10.4 #3 / RN-10 is idempotent: second run does not duplicate products or photos', async () => {
    const deps = buildDeps();
    await seedCatalog(deps);
    const firstCount = await prisma.product.count();
    const firstPhotos = await prisma.productPhoto.count();
    const firstVariants = await prisma.variant.count();

    putObjectMock.mockClear();
    indexJobs = [];
    const second = await seedCatalog(deps);

    expect(second.products).toBe(60);
    expect(await prisma.product.count()).toBe(firstCount);
    expect(await prisma.productPhoto.count()).toBe(firstPhotos);
    expect(await prisma.variant.count()).toBe(firstVariants);
    expect(await prisma.category.count()).toBe(4);
  });

  it('CA-10.4 #4 indexes all 60 products so search q=zapatilla returns hits', async () => {
    await seedCatalog(buildDeps());
    expect(indexJobs).toHaveLength(60);

    const client = new Meilisearch({ host: meiliHost, apiKey: 'masterKey' });
    const result = await client.index<ProductSearchDocument>(PRODUCTS_INDEX).search('zapatilla', {
      filter: ['status = published'],
      limit: 20,
    });
    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.hits.some((h) => /zapatilla/i.test(h.name))).toBe(true);
  });

  it('CA-2.1 #5 typo search zapatila negra returns black sneakers', async () => {
    await seedCatalog(buildDeps());

    const client = new Meilisearch({ host: meiliHost, apiKey: 'masterKey' });
    const result = await client.index<ProductSearchDocument>(PRODUCTS_INDEX).search('zapatila negra', {
      filter: ['status = published'],
      limit: 20,
    });
    expect(result.hits.length).toBeGreaterThan(0);
    expect(
      result.hits.some(
        (h) => /zapatilla/i.test(h.name) && (/negra/i.test(h.name) || h.colors.includes('negro')),
      ),
    ).toBe(true);
  });

  it('CA-10.4 #6 photos are local free placeholders with documented origin', async () => {
    const result = await seedCatalog(buildDeps());
    expect(result.photoOrigin).toBe(PLACEHOLDER_ORIGIN);
    expect(PLACEHOLDER_ORIGIN.startsWith('local:')).toBe(true);
    expect(PLACEHOLDER_PNG.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
      true,
    );
  });

  it('deterministicUuid is stable for the same seed', () => {
    expect(deterministicUuid('catalog-seed-photo:zapatilla-running-negra')).toBe(
      deterministicUuid('catalog-seed-photo:zapatilla-running-negra'),
    );
  });

  it('borde: accesorios permiten size null, SEO presente y SKUs únicos', async () => {
    await seedCatalog(buildDeps());

    const accessories = await prisma.product.findMany({
      where: { category: { slug: 'accesorios' } },
      include: { variants: true },
    });
    expect(accessories).toHaveLength(SEED_PER_CATEGORY);
    expect(accessories.some((p) => p.variants.some((v) => v.size === null))).toBe(true);

    const all = await prisma.product.findMany({ include: { variants: true } });
    for (const p of all) {
      expect(p.seo_title?.length).toBeGreaterThan(0);
      expect(p.seo_title!.length).toBeLessThanOrEqual(70);
      expect(p.seo_description?.length).toBeGreaterThan(0);
      expect(p.seo_description!.length).toBeLessThanOrEqual(160);
    }

    const skus = all.flatMap((p) => p.variants.map((v) => v.sku));
    expect(new Set(skus).size).toBe(skus.length);
  });
});
