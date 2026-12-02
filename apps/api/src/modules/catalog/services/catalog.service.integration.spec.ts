import { execFileSync } from 'node:child_process';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CatalogService } from './catalog.service';
import { PricingClient } from './pricing.client';

describe('CatalogService product detail integration', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let service: CatalogService;
  let publishedSlug: string;
  let archivedSlug: string;
  let draftSlug: string;

  beforeAll(async () => {
    container = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();

    const url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });

    const category = await prisma.category.create({
      data: { name: 'Mujer', slug: 'mujer', description: 'Catálogo mujer' },
    });

    const published = await prisma.product.create({
      data: {
        name: 'Zapatilla Running Negra',
        slug: 'zapatilla-running-negra',
        description: 'Zapatilla de running',
        price_list: 1299900,
        status: 'published',
        category_id: category.id,
        featured: false,
        seo_title: 'Zapatilla Running Negra | Aurora Store',
        seo_description: 'Zapatilla de running ligera',
        seo_image: 'http://localhost:9000/catalog/products/seo.jpg',
        variants: {
          create: [
            {
              sku: 'ZRN-38-NGR',
              color: 'negro',
              size: '38',
              stock_on_hand: 5,
              stock_reserved: 2,
            },
            {
              sku: 'ZRN-39-NGR',
              color: 'negro',
              size: '39',
              stock_on_hand: 0,
              stock_reserved: 0,
            },
          ],
        },
        photos: {
          create: [
            {
              minio_key: 'products/zapatilla/foto1.jpg',
              position: 0,
              alt: 'Vista lateral',
            },
          ],
        },
      },
    });
    publishedSlug = published.slug;

    const archived = await prisma.product.create({
      data: {
        name: 'Archivado',
        slug: 'producto-archivado',
        price_list: 1000,
        status: 'archived',
        category_id: category.id,
      },
    });
    archivedSlug = archived.slug;

    const draft = await prisma.product.create({
      data: {
        name: 'Borrador',
        slug: 'producto-borrador',
        price_list: 2000,
        status: 'draft',
        category_id: category.id,
      },
    });
    draftSlug = draft.slug;

    const config = {
      get: (key: string) => {
        const values: Record<string, string | number | boolean> = {
          DATABASE_URL: url,
          MINIO_ENDPOINT: 'localhost',
          MINIO_PORT: 9000,
          MINIO_USE_SSL: false,
          MINIO_CATALOG_BUCKET: 'catalog',
          E4_API_URL: '',
        };
        return values[key];
      },
    } as unknown as ConfigService;

    const pricing = {
      getPriceFinal: vi.fn().mockResolvedValue(null),
    } as unknown as PricingClient;

    // CatalogService expects PrismaService; the generated client is compatible for these queries.
    service = new CatalogService(prisma as never, config, pricing);
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  it('CA-3.1 returns ProductDetail with variants, photos, SEO, prices', async () => {
    const detail = await service.getProductBySlug(publishedSlug);
    expect(detail.slug).toBe(publishedSlug);
    expect(detail.price_list).toBe(1299900);
    expect(detail.price_final).toBeNull();
    expect(detail.seo_title).toBeTruthy();
    expect(detail.seo_description).toBeTruthy();
    expect(detail.variants.length).toBe(2);
    expect(detail.photos.length).toBe(1);
    expect(detail.category.slug).toBe('mujer');
    expect(detail.collections).toEqual([]);
  });

  it('CA-3.2 returns 404 for missing, archived or draft slug', async () => {
    await expect(service.getProductBySlug('no-existe')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getProductBySlug(archivedSlug)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.getProductBySlug(draftSlug)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('CA-3.4 exposes in_stock false for zero stock and low_stock when available ≤ 3', async () => {
    const detail = await service.getProductBySlug(publishedSlug);
    const empty = detail.variants.find((variant) => variant.sku === 'ZRN-39-NGR');
    const low = detail.variants.find((variant) => variant.sku === 'ZRN-38-NGR');
    expect(empty?.in_stock).toBe(false);
    expect(empty?.low_stock).toBe(false);
    expect(low?.stock_available).toBe(3);
    expect(low?.in_stock).toBe(true);
    expect(low?.low_stock).toBe(true);
  });

  it('CA-3.5 photos[0].url has MinIO host', async () => {
    const detail = await service.getProductBySlug(publishedSlug);
    expect(detail.photos[0]?.url).toContain('localhost:9000');
    expect(detail.photos[0]?.url).toContain('/catalog/');
    expect(detail.cover_url).toBe(detail.photos[0]?.url);
  });
});
