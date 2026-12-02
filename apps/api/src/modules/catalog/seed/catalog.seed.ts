import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, ProductStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { config as loadEnv } from 'dotenv';
import { Meilisearch } from 'meilisearch';
import * as Minio from 'minio';
import {
  CATALOG_JOBS,
  CATALOG_QUEUE,
  PRODUCTS_FILTERABLE_ATTRIBUTES,
  PRODUCTS_INDEX,
  PRODUCTS_SEARCHABLE_ATTRIBUTES,
  PRODUCTS_SORTABLE_ATTRIBUTES,
  PRODUCTS_SYNONYMS,
} from '../catalog.constants';
import { catalogObjectUrl } from '../services/minio-url';
import type { ProductSearchDocument } from '../services/search.service';
import {
  SEED_CATEGORIES,
  SEED_PRODUCT_COUNT,
  SEED_PRODUCTS_BY_CATEGORY,
  type SeedProductDef,
} from './catalog-data';
import {
  PLACEHOLDER_EXT,
  PLACEHOLDER_MIME,
  PLACEHOLDER_ORIGIN,
  PLACEHOLDER_PNG,
} from './placeholder-image';

export type CatalogSeedStorage = {
  putObject: (key: string, body: Buffer, contentType: string) => Promise<void>;
};

export type CatalogSeedIndexer = {
  ensureIndex: () => Promise<void>;
  upsertDocument: (doc: ProductSearchDocument) => Promise<void>;
};

export type CatalogSeedQueue = {
  addIndexJob: (productId: string) => Promise<void>;
};

export type CatalogSeedDeps = {
  prisma: PrismaClient;
  storage: CatalogSeedStorage;
  indexer: CatalogSeedIndexer;
  queue: CatalogSeedQueue;
  objectUrl: (minioKey: string) => string;
};

export type CatalogSeedResult = {
  categories: number;
  products: number;
  photos: number;
  indexed: number;
  photoOrigin: string;
};

/** UUID determinístico (v4-shaped) a partir de un seed estable — idempotencia de claves MinIO. */
export function deterministicUuid(seed: string): string {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function photoKey(productId: string, productSlug: string): string {
  const id = deterministicUuid(`catalog-seed-photo:${productSlug}`);
  return `products/${productId}/${id}.${PLACEHOLDER_EXT}`;
}

async function upsertCategory(
  prisma: PrismaClient,
  def: (typeof SEED_CATEGORIES)[number],
): Promise<string> {
  const row = await prisma.category.upsert({
    where: { slug: def.slug },
    create: {
      name: def.name,
      slug: def.slug,
      description: def.description,
    },
    update: {
      name: def.name,
      description: def.description,
    },
  });
  return row.id;
}

async function upsertProduct(
  prisma: PrismaClient,
  categoryId: string,
  def: SeedProductDef,
): Promise<string> {
  const row = await prisma.product.upsert({
    where: { slug: def.slug },
    create: {
      name: def.name,
      slug: def.slug,
      description: def.description,
      price_list: def.price_list,
      status: ProductStatus.published,
      category_id: categoryId,
      featured: def.featured,
      seo_title: def.seo_title,
      seo_description: def.seo_description,
    },
    update: {
      name: def.name,
      description: def.description,
      price_list: def.price_list,
      status: ProductStatus.published,
      category_id: categoryId,
      featured: def.featured,
      seo_title: def.seo_title,
      seo_description: def.seo_description,
    },
  });

  for (const variant of def.variants) {
    await prisma.variant.upsert({
      where: { sku: variant.sku },
      create: {
        product_id: row.id,
        sku: variant.sku,
        color: variant.color,
        size: variant.size,
        stock_on_hand: variant.stock_on_hand,
        stock_reserved: 0,
      },
      update: {
        product_id: row.id,
        color: variant.color,
        size: variant.size,
        stock_on_hand: variant.stock_on_hand,
      },
    });
  }

  return row.id;
}

async function ensurePhoto(
  prisma: PrismaClient,
  storage: CatalogSeedStorage,
  productId: string,
  productSlug: string,
  productName: string,
): Promise<string> {
  const key = photoKey(productId, productSlug);
  await storage.putObject(key, PLACEHOLDER_PNG, PLACEHOLDER_MIME);

  const existing = await prisma.productPhoto.findFirst({
    where: { product_id: productId },
    orderBy: { position: 'asc' },
  });

  if (existing) {
    if (existing.minio_key !== key) {
      await prisma.productPhoto.update({
        where: { id: existing.id },
        data: { minio_key: key, alt: productName },
      });
    }
  } else {
    await prisma.productPhoto.create({
      data: {
        product_id: productId,
        minio_key: key,
        position: 0,
        alt: productName,
      },
    });
  }

  return key;
}

async function buildSearchDocument(
  prisma: PrismaClient,
  productId: string,
  objectUrl: (minioKey: string) => string,
): Promise<ProductSearchDocument | null> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    include: {
      category: true,
      photos: { orderBy: { position: 'asc' }, take: 1 },
      variants: true,
    },
  });
  if (!product || product.status !== ProductStatus.published) {
    return null;
  }

  const colors = [
    ...new Set(
      product.variants.map((v) => v.color).filter((c): c is string => Boolean(c && c.length > 0)),
    ),
  ];
  const sizes = [
    ...new Set(
      product.variants.map((v) => v.size).filter((s): s is string => Boolean(s && s.length > 0)),
    ),
  ];
  const cover = product.photos[0];

  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    description: product.description,
    price_list: product.price_list,
    status: product.status,
    category_id: product.category_id,
    category_slug: product.category.slug,
    category_name: product.category.name,
    featured: product.featured,
    in_stock: product.variants.some((v) => v.stock_on_hand - v.stock_reserved > 0),
    colors,
    sizes,
    cover_url: cover ? objectUrl(cover.minio_key) : null,
    updated_at: product.updated_at.toISOString(),
  };
}

/**
 * Semilla idempotente del catálogo: 60 productos (15×4 categorías), variantes, stock,
 * fotos en MinIO (`catalog`) e indexación Meilisearch vía job `catalog.index` (+ upsert directo).
 */
export async function seedCatalog(deps: CatalogSeedDeps): Promise<CatalogSeedResult> {
  const { prisma, storage, indexer, queue, objectUrl } = deps;

  await indexer.ensureIndex();

  const categoryIds = new Map<string, string>();
  for (const cat of SEED_CATEGORIES) {
    categoryIds.set(cat.slug, await upsertCategory(prisma, cat));
  }

  const productIds: string[] = [];
  let photos = 0;

  for (const cat of SEED_CATEGORIES) {
    const categoryId = categoryIds.get(cat.slug);
    if (!categoryId) {
      throw new Error(`Missing category id for ${cat.slug}`);
    }
    const products = SEED_PRODUCTS_BY_CATEGORY[cat.slug] ?? [];
    for (const def of products) {
      const productId = await upsertProduct(prisma, categoryId, def);
      await ensurePhoto(prisma, storage, productId, def.slug, def.name);
      photos += 1;
      productIds.push(productId);
    }
  }

  if (productIds.length !== SEED_PRODUCT_COUNT) {
    throw new Error(`Expected ${SEED_PRODUCT_COUNT} products, seeded ${productIds.length}`);
  }

  let indexed = 0;
  for (const productId of productIds) {
    await queue.addIndexJob(productId);
    const doc = await buildSearchDocument(prisma, productId, objectUrl);
    if (doc) {
      await indexer.upsertDocument(doc);
      indexed += 1;
    }
  }

  return {
    categories: SEED_CATEGORIES.length,
    products: productIds.length,
    photos,
    indexed,
    photoOrigin: PLACEHOLDER_ORIGIN,
  };
}

function parseRedisConnection(redisUrl: string): {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: object;
} {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    username: url.username || undefined,
    password: url.password || undefined,
    db: Number(url.pathname.slice(1) || 0),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

async function createRuntimeDeps(): Promise<{
  deps: CatalogSeedDeps;
  dispose: () => Promise<void>;
}> {
  loadEnv({ path: [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')], quiet: true });

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    throw new Error('REDIS_URL is required');
  }

  const meiliHost = process.env.MEILISEARCH_HOST;
  const meiliKey = process.env.MEILISEARCH_API_KEY;
  if (!meiliHost || !meiliKey) {
    throw new Error('MEILISEARCH_HOST and MEILISEARCH_API_KEY are required');
  }

  const minioEndpoint = process.env.MINIO_ENDPOINT ?? 'localhost';
  const minioPort = Number(process.env.MINIO_PORT ?? 9000);
  const minioUseSsl = process.env.MINIO_USE_SSL === 'true' || process.env.MINIO_USE_SSL === '1';
  const minioAccessKey = process.env.MINIO_ACCESS_KEY ?? 'minioadmin';
  const minioSecretKey = process.env.MINIO_SECRET_KEY ?? 'minioadmin';
  const minioBucket = process.env.MINIO_CATALOG_BUCKET ?? 'catalog';

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });

  const minio = new Minio.Client({
    endPoint: minioEndpoint,
    port: minioPort,
    useSSL: minioUseSsl,
    accessKey: minioAccessKey,
    secretKey: minioSecretKey,
  });

  const meili = new Meilisearch({ host: meiliHost, apiKey: meiliKey });
  const queue = new Queue(CATALOG_QUEUE, {
    connection: parseRedisConnection(redisUrl),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: false,
    },
  });

  const storage: CatalogSeedStorage = {
    async putObject(key, body, contentType) {
      const exists = await minio.bucketExists(minioBucket);
      if (!exists) {
        await minio.makeBucket(minioBucket, '');
      }
      await minio.putObject(minioBucket, key, body, body.length, { 'Content-Type': contentType });
    },
  };

  const indexer: CatalogSeedIndexer = {
    async ensureIndex() {
      try {
        await meili.createIndex(PRODUCTS_INDEX, { primaryKey: 'id' }).waitTask();
      } catch (error) {
        const code =
          error && typeof error === 'object' && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
        if (code !== 'index_already_exists') {
          throw error;
        }
      }
      await meili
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
      await meili.index<ProductSearchDocument>(PRODUCTS_INDEX).addDocuments([doc]).waitTask();
    },
  };

  const catalogQueue: CatalogSeedQueue = {
    async addIndexJob(productId) {
      // Sin jobId fijo: re-ejecutar la semilla no choca con jobs previos en Redis.
      await queue.add(CATALOG_JOBS.INDEX, { product_id: productId });
    },
  };

  const objectUrl = (minioKey: string) =>
    catalogObjectUrl(
      {
        MINIO_ENDPOINT: minioEndpoint,
        MINIO_PORT: minioPort,
        MINIO_USE_SSL: minioUseSsl,
        MINIO_CATALOG_BUCKET: minioBucket,
      },
      minioKey,
    );

  return {
    deps: { prisma, storage, indexer, queue: catalogQueue, objectUrl },
    async dispose() {
      await queue.close();
      await prisma.$disconnect();
    },
  };
}

/** Bootstrap CLI / `prisma db seed`: Postgres + MinIO + Meilisearch + cola `catalog`. */
export async function runCatalogSeedCli(): Promise<CatalogSeedResult> {
  const runId = randomUUID();
  console.log(JSON.stringify({ msg: 'catalog.seed start', runId, photoOrigin: PLACEHOLDER_ORIGIN }));

  const { deps, dispose } = await createRuntimeDeps();
  try {
    const result = await seedCatalog(deps);
    console.log(JSON.stringify({ msg: 'catalog.seed done', runId, ...result }));
    return result;
  } finally {
    await dispose();
  }
}

const entry = process.argv[1]?.replace(/\\/g, '/') ?? '';
if (entry.endsWith('/catalog.seed.ts') || entry.endsWith('/catalog.seed.js')) {
  void runCatalogSeedCli().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
