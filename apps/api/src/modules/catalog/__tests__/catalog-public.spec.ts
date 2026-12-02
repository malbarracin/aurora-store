import { execFileSync } from 'node:child_process';
import { ConfigService } from '@nestjs/config';
import { NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, ProductStatus, ReservationStatus } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductOrder, ProductQueryDto } from '../dto/product-query.dto';
import { CatalogService } from '../services/catalog.service';
import { PricingClient } from '../services/pricing.client';

describe('Catalog public endpoints (integration)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let catalog: CatalogService;
  let databaseUrl: string;

  beforeAll(async () => {
    container = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();

    databaseUrl = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
  }, 120_000);

  afterAll(async () => {
    await prisma.$disconnect();
    await container.stop();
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

    const config = {
      get: (key: string) => {
        switch (key) {
          case 'HOME_FEATURED_MAX':
            return 12;
          case 'HOME_BEST_SELLERS_MAX':
            return 8;
          case 'MINIO_ENDPOINT':
            return 'localhost';
          case 'MINIO_PORT':
            return 9000;
          case 'MINIO_USE_SSL':
            return false;
          case 'MINIO_CATALOG_BUCKET':
            return 'catalog';
          case 'E4_API_URL':
            return '';
          default:
            return undefined;
        }
      },
    } as unknown as ConfigService;

    const pricing = new PricingClient(config);
    catalog = new CatalogService(prisma as never, pricing, config);
  });

  async function seedBaseCatalog() {
    const mujer = await prisma.category.create({
      data: { name: 'Mujer', slug: 'mujer', description: 'Catálogo mujer' },
    });
    const hombre = await prisma.category.create({
      data: { name: 'Hombre', slug: 'hombre' },
    });
    const collection = await prisma.collection.create({
      data: { name: 'Nueva temporada', slug: 'nueva-temporada', active: true, image_url: 'http://img/col.jpg' },
    });
    await prisma.collection.create({
      data: { name: 'Inactiva', slug: 'inactiva', active: false },
    });

    const cheap = await prisma.product.create({
      data: {
        name: 'Remera Básica',
        slug: 'remera-basica',
        price_list: 500_000,
        status: ProductStatus.published,
        category_id: mujer.id,
        featured: true,
        created_at: new Date('2026-01-01T00:00:00.000Z'),
        variants: {
          create: [{ sku: 'REM-N-S', color: 'negro', size: '38', stock_on_hand: 5, stock_reserved: 0 }],
        },
        photos: { create: [{ minio_key: 'products/cheap/a.jpg', position: 0, alt: 'frente' }] },
      },
    });
    const mid = await prisma.product.create({
      data: {
        name: 'Zapatilla Running Negra',
        slug: 'zapatilla-running-negra',
        price_list: 1_299_900,
        status: ProductStatus.published,
        category_id: mujer.id,
        featured: true,
        created_at: new Date('2026-01-02T00:00:00.000Z'),
        variants: {
          create: [
            { sku: 'ZRN-38-NGR', color: 'negro', size: '38', stock_on_hand: 3, stock_reserved: 0 },
            { sku: 'ZRN-39-NGR', color: 'negro', size: '39', stock_on_hand: 2, stock_reserved: 0 },
          ],
        },
        photos: { create: [{ minio_key: 'products/mid/a.jpg', position: 0 }] },
      },
    });
    const expensive = await prisma.product.create({
      data: {
        name: 'Campera Premium',
        slug: 'campera-premium',
        price_list: 2_500_000,
        status: ProductStatus.published,
        category_id: mujer.id,
        featured: false,
        created_at: new Date('2026-01-03T00:00:00.000Z'),
        variants: {
          create: [{ sku: 'CAM-B-M', color: 'blanco', size: '40', stock_on_hand: 1, stock_reserved: 0 }],
        },
      },
    });
    // Prisma @updatedAt can overwrite timestamps on create; pin created_at after insert.
    await prisma.product.update({ where: { id: cheap.id }, data: { created_at: new Date('2026-01-01T00:00:00.000Z') } });
    await prisma.product.update({ where: { id: mid.id }, data: { created_at: new Date('2026-01-02T00:00:00.000Z') } });
    await prisma.product.update({ where: { id: expensive.id }, data: { created_at: new Date('2026-01-03T00:00:00.000Z') } });
    const archived = await prisma.product.create({
      data: {
        name: 'Archivado',
        slug: 'archivado',
        price_list: 100_000,
        status: ProductStatus.archived,
        category_id: mujer.id,
        variants: { create: [{ sku: 'ARC-1', stock_on_hand: 9, stock_reserved: 0 }] },
      },
    });
    const draft = await prisma.product.create({
      data: {
        name: 'Borrador',
        slug: 'borrador',
        price_list: 100_000,
        status: ProductStatus.draft,
        category_id: mujer.id,
        variants: { create: [{ sku: 'DRF-1', stock_on_hand: 9, stock_reserved: 0 }] },
      },
    });
    const hombreProduct = await prisma.product.create({
      data: {
        name: 'Jean Hombre',
        slug: 'jean-hombre',
        price_list: 900_000,
        status: ProductStatus.published,
        category_id: hombre.id,
        featured: true,
        variants: { create: [{ sku: 'JHN-42', color: 'azul', size: '42', stock_on_hand: 4, stock_reserved: 0 }] },
      },
    });

    await prisma.productCollection.createMany({
      data: [
        { product_id: cheap.id, collection_id: collection.id },
        { product_id: mid.id, collection_id: collection.id },
      ],
    });

    const midVariant = await prisma.variant.findFirstOrThrow({ where: { sku: 'ZRN-38-NGR' } });
    await prisma.stockReservation.create({
      data: {
        variant_id: midVariant.id,
        quantity: 5,
        order_id: 'ord-best-1',
        status: ReservationStatus.confirmed,
        expires_at: new Date('2026-01-01T00:00:00.000Z'),
      },
    });

    return { mujer, collection, cheap, mid, expensive, archived, draft, hombreProduct };
  }

  it('CA-1.1 GET /categories returns Category[] and category products only published', async () => {
    await seedBaseCatalog();

    const categories = await catalog.listCategories();
    expect(categories.items.map((item) => item.slug).sort()).toEqual(['hombre', 'mujer']);

    const products = await catalog.listProductsByCategorySlug('mujer', { page: 1, limit: 20 });
    expect(products.items).toHaveLength(3);
    expect(products.items.every((item) => item.category.slug === 'mujer')).toBe(true);
    expect(products.items.some((item) => item.slug === 'archivado')).toBe(false);
    expect(products.items.some((item) => item.slug === 'borrador')).toBe(false);
    expect(products.total).toBe(3);
    expect(products.facets.category.some((facet) => facet.value === 'mujer' && facet.count === 3)).toBe(true);
  });

  it('CA-1.2 orders by price_asc', async () => {
    await seedBaseCatalog();
    const products = await catalog.listProductsByCategorySlug('mujer', {
      order: ProductOrder.PRICE_ASC,
      page: 1,
      limit: 20,
    });
    expect(products.items[0]?.price_list).toBeLessThanOrEqual(products.items[1]?.price_list ?? Number.MAX_SAFE_INTEGER);
    expect(products.items.map((item) => item.slug)).toEqual([
      'remera-basica',
      'zapatilla-running-negra',
      'campera-premium',
    ]);
  });

  it('CA-1.3 orders by price_desc, newest and best_seller', async () => {
    await seedBaseCatalog();

    const byPriceDesc = await catalog.listProductsByCategorySlug('mujer', {
      order: ProductOrder.PRICE_DESC,
      page: 1,
      limit: 20,
    });
    expect(byPriceDesc.items[0]?.slug).toBe('campera-premium');

    const byNewest = await catalog.listProductsByCategorySlug('mujer', {
      order: ProductOrder.NEWEST,
      page: 1,
      limit: 20,
    });
    expect(byNewest.items[0]?.slug).toBe('campera-premium');

    const byBestSeller = await catalog.listProductsByCategorySlug('mujer', {
      order: ProductOrder.BEST_SELLER,
      page: 1,
      limit: 20,
    });
    expect(byBestSeller.items[0]?.slug).toBe('zapatilla-running-negra');
  });

  it('CA-1.4 returns empty items with correct total for page out of range', async () => {
    await seedBaseCatalog();
    const products = await catalog.listProductsByCategorySlug('mujer', { page: 999, limit: 20 });
    expect(products.items).toEqual([]);
    expect(products.total).toBe(3);
    expect(products.page).toBe(999);
  });

  it('CA-1.5 combines price range, color and size filters and facets count the filtered set', async () => {
    await seedBaseCatalog();
    const products = await catalog.listProductsByCategorySlug('mujer', {
      color: 'negro',
      size: '38',
      min_price: 400_000,
      max_price: 1_500_000,
      page: 1,
      limit: 20,
    });
    expect(products.items.map((item) => item.slug).sort()).toEqual([
      'remera-basica',
      'zapatilla-running-negra',
    ]);
    expect(products.items.some((item) => item.slug === 'campera-premium')).toBe(false);
    expect(products.total).toBe(2);
    expect(products.facets.color.every((facet) => facet.value === 'negro')).toBe(true);
    expect(products.facets.size.some((facet) => facet.value === '38' && facet.count === 2)).toBe(true);
  });

  it('CA-1.6 GET /collections/:slug/products matches category listing shape', async () => {
    await seedBaseCatalog();
    const collections = await catalog.listCollections();
    expect(collections.items.map((item) => item.slug)).toEqual(['nueva-temporada']);

    const detail = await catalog.getCollectionBySlug('nueva-temporada');
    expect(detail.slug).toBe('nueva-temporada');
    expect(detail.image_url).toBe('http://img/col.jpg');

    const products = await catalog.listProductsByCollectionSlug('nueva-temporada', { page: 1, limit: 20 });
    expect(products).toMatchObject({
      page: 1,
      limit: 20,
      total: 2,
    });
    expect(products.items).toHaveLength(2);
    expect(products.facets).toBeDefined();
    expect(products.facets.color.length).toBeGreaterThan(0);
  });

  it('CA-1.1 / CA-1.6 returns 404 when slug does not exist', async () => {
    await seedBaseCatalog();
    await expect(catalog.listProductsByCategorySlug('no-existe', { page: 1, limit: 20 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(catalog.listProductsByCollectionSlug('no-existe', { page: 1, limit: 20 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(catalog.getCollectionBySlug('no-existe')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('ProductQueryDto clamps limit above 100 to 100', () => {
    const dto = plainToInstance(ProductQueryDto, { limit: '250' });
    expect(dto.limit).toBe(100);
  });

  it('GET /products lists published products with filters and pagination', async () => {
    await seedBaseCatalog();
    const products = await catalog.listProducts({
      min_price: 400_000,
      max_price: 1_000_000,
      page: 1,
      limit: 10,
    });
    expect(products.items.every((item) => item.price_list >= 400_000 && item.price_list <= 1_000_000)).toBe(true);
    expect(products.items.some((item) => item.slug === 'archivado')).toBe(false);
  });

  it('CA-4.1 CA-4.2 CA-4.3 CA-4.4 GET /home returns featured, collections and best_sellers', async () => {
    const seeded = await seedBaseCatalog();
    for (let i = 0; i < 12; i += 1) {
      await prisma.product.create({
        data: {
          name: `Destacado extra ${i}`,
          slug: `destacado-extra-${i}`,
          price_list: 100_000 + i,
          status: ProductStatus.published,
          category_id: seeded.mujer.id,
          featured: true,
          variants: { create: [{ sku: `FEAT-${i}`, stock_on_hand: 1, stock_reserved: 0 }] },
        },
      });
    }

    const home = await catalog.getHome();

    expect(home.featured.length).toBe(12);
    expect(home.featured.every((item) => item.featured)).toBe(true);

    expect(home.collections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          slug: 'nueva-temporada',
          name: 'Nueva temporada',
          image_url: 'http://img/col.jpg',
          active: true,
        }),
      ]),
    );
    expect(home.collections.some((item) => item.slug === 'inactiva')).toBe(false);

    expect(home.best_sellers[0]?.slug).toBe('zapatilla-running-negra');
    expect(home.best_sellers.length).toBeLessThanOrEqual(8);
  });

  it('CA-4.4 empty home sections return [] without error', async () => {
    const home = await catalog.getHome();
    expect(home).toEqual({ featured: [], collections: [], best_sellers: [] });
  });

  it('RN-1 / CA-3.3 ProductCard includes price_list and price_final null when E4 is down', async () => {
    await seedBaseCatalog();
    const config = {
      get: (key: string) => {
        if (key === 'E4_API_URL') return 'http://localhost:4100';
        if (key === 'HOME_FEATURED_MAX') return 12;
        if (key === 'HOME_BEST_SELLERS_MAX') return 8;
        if (key === 'MINIO_ENDPOINT') return 'localhost';
        if (key === 'MINIO_PORT') return 9000;
        if (key === 'MINIO_USE_SSL') return false;
        if (key === 'MINIO_CATALOG_BUCKET') return 'catalog';
        return undefined;
      },
    } as unknown as ConfigService;
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('E4 down')));
    const pricing = new PricingClient(config);
    const service = new CatalogService(prisma as never, pricing, config);

    const products = await service.listProducts({ page: 1, limit: 20 });
    expect(products.items.length).toBeGreaterThan(0);
    expect(products.items.every((item) => typeof item.price_list === 'number')).toBe(true);
    expect(products.items.every((item) => item.price_final === null)).toBe(true);
    const withCover = products.items.find((item) => item.cover_url !== null);
    expect(withCover?.cover_url).toMatch(/^http:\/\/localhost:9000\/catalog\//);

    vi.unstubAllGlobals();
  });
});
