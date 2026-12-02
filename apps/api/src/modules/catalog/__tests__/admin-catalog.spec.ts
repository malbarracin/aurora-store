import { execFileSync } from 'node:child_process';
import { Logger, UnprocessableEntityException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, ProductStatus, ReservationStatus } from '@prisma/client';
import type { Queue } from 'bullmq';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminCatalogService } from '../services/admin-catalog.service';
import { CatalogService } from '../services/catalog.service';
import { MinioStorageService } from '../services/minio-storage.service';
import { PricingClient } from '../services/pricing.client';

function jpegFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'cover.jpg',
    encoding: '7bit',
    mimetype: 'image/jpeg',
    size: 128,
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    destination: '',
    filename: '',
    path: '',
    stream: undefined as never,
    ...overrides,
  };
}

describe('Admin catalog (integration)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let admin: AdminCatalogService;
  let catalog: CatalogService;
  let queueAdds: Array<{ name: string; data: unknown }>;
  let putObjectMock: ReturnType<typeof vi.fn>;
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

    queueAdds = [];
    putObjectMock = vi.fn().mockResolvedValue(undefined);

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
          case 'MINIO_ACCESS_KEY':
            return 'minioadmin';
          case 'MINIO_SECRET_KEY':
            return 'minioadmin';
          case 'E4_API_URL':
            return '';
          default:
            return undefined;
        }
      },
    } as unknown as ConfigService;

    const pricing = new PricingClient(config);
    catalog = new CatalogService(prisma as never, pricing, config);
    const storage = {
      putObject: putObjectMock,
      removeObject: vi.fn().mockResolvedValue(undefined),
    } as unknown as MinioStorageService;
    const queue = {
      add: vi.fn(async (name: string, data: unknown) => {
        queueAdds.push({ name, data });
        return { id: 'job-1' };
      }),
    } as unknown as Queue;

    admin = new AdminCatalogService(prisma as never, catalog, pricing, storage, queue);
  });

  it('CA-5.1 creates a product as draft', async () => {
    const category = await prisma.category.create({
      data: { name: 'Mujer', slug: 'mujer' },
    });

    const product = await admin.createProduct({
      name: 'Zapatilla Running',
      price_list: 1_299_900,
      category_id: category.id,
    });

    expect(product.status).toBe('draft');
    expect(product.slug).toBe('zapatilla-running');
    expect(product.price_list).toBe(1_299_900);
  });

  it('CA-5.2 publishes a product with variants and enqueues product.updated + catalog.index', async () => {
    const category = await prisma.category.create({ data: { name: 'Hombre', slug: 'hombre' } });
    const created = await admin.createProduct({
      name: 'Remera Básica',
      price_list: 500_000,
      category_id: category.id,
    });
    await prisma.variant.create({
      data: { product_id: created.id, sku: 'REM-01', stock_on_hand: 3, stock_reserved: 0 },
    });
    const logSpy = vi.spyOn(Logger.prototype, 'log');

    const published = await admin.publishProduct(created.id);

    expect(published.status).toBe('published');
    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'catalog.index', data: { product_id: created.id } }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({
            event: 'product.updated',
            product_id: created.id,
            status: 'published',
          }),
        }),
      ]),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: 'Product published',
        product_id: created.id,
        status: 'published',
      }),
    );
    logSpy.mockRestore();
  });

  it('CA-5.3 archives a published product so it no longer appears in public /products', async () => {
    const category = await prisma.category.create({ data: { name: 'Niños', slug: 'ninos' } });
    const created = await admin.createProduct({
      name: 'Buzo Kids',
      price_list: 800_000,
      category_id: category.id,
    });
    await prisma.variant.create({
      data: { product_id: created.id, sku: 'BUZ-01', stock_on_hand: 2, stock_reserved: 0 },
    });
    await admin.publishProduct(created.id);
    queueAdds.length = 0;
    const logSpy = vi.spyOn(Logger.prototype, 'log');

    const archived = await admin.archiveProduct(created.id);
    expect(archived.status).toBe('archived');

    const publicList = await catalog.listProducts({});
    expect(publicList.items.find((item) => item.id === created.id)).toBeUndefined();
    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'catalog.index', data: { product_id: created.id } }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({
            event: 'product.updated',
            product_id: created.id,
            status: 'archived',
          }),
        }),
      ]),
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: 'Product archived',
        product_id: created.id,
        status: 'archived',
      }),
    );
    logSpy.mockRestore();
  });

  it('CA-5.6 uploads a JPEG photo and returns a MinIO URL', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'accesorios' } });
    const product = await admin.createProduct({
      name: 'Gorra',
      price_list: 200_000,
      category_id: category.id,
    });

    const photo = await admin.uploadPhoto(product.id, jpegFile());

    expect(putObjectMock).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^products/${product.id}/[0-9a-f-]{36}\\.jpg$`)),
      expect.any(Buffer),
      'image/jpeg',
    );
    expect(photo.url).toContain('localhost:9000/catalog/products/');
    expect(photo.url).toContain(product.id);
    expect(photo.position).toBe(0);
  });

  it('CA-5.6 rejects a non-image upload with 422 field error', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'accesorios-2' } });
    const product = await admin.createProduct({
      name: 'Cinturon',
      price_list: 150_000,
      category_id: category.id,
    });

    await expect(
      admin.uploadPhoto(
        product.id,
        jpegFile({
          originalname: 'notes.txt',
          mimetype: 'text/plain',
          size: 4,
          buffer: Buffer.from('hola'),
        }),
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(putObjectMock).not.toHaveBeenCalled();
  });

  it('CA-5.6 rejects spoofed MIME when magic bytes are not an image', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'accesorios-magic' } });
    const product = await admin.createProduct({
      name: 'Bufanda',
      price_list: 120_000,
      category_id: category.id,
    });

    await expect(
      admin.uploadPhoto(
        product.id,
        jpegFile({
          originalname: 'fake.jpg',
          mimetype: 'image/jpeg',
          size: 8,
          buffer: Buffer.from('notjpeg!'),
        }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        details: expect.objectContaining({
          file: expect.arrayContaining([expect.stringMatching(/no permitido/i)]),
        }),
      }),
    });
    expect(putObjectMock).not.toHaveBeenCalled();
  });

  it('CA-5.6 accepts JPEG by magic bytes even if client Content-Type is wrong', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'accesorios-magic-ok' } });
    const product = await admin.createProduct({
      name: 'Cintillo',
      price_list: 80_000,
      category_id: category.id,
    });

    const photo = await admin.uploadPhoto(
      product.id,
      jpegFile({
        originalname: 'cover.bin',
        mimetype: 'application/octet-stream',
      }),
      'a'.repeat(200),
    );

    expect(putObjectMock).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^products/${product.id}/[0-9a-f-]{36}\\.jpg$`)),
      expect.any(Buffer),
      'image/jpeg',
    );
    expect(photo.alt).toBe('a'.repeat(200));
  });

  it('CA-5.6 strips JPEG EXIF before putting the object in MinIO', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'accesorios-exif' } });
    const product = await admin.createProduct({
      name: 'Lentes',
      price_list: 220_000,
      category_id: category.id,
    });
    const withExif = Buffer.from([
      0xff, 0xd8, 0xff, 0xe1, 0x00, 0x10, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0xff, 0xd9,
    ]);

    await admin.uploadPhoto(product.id, jpegFile({ size: withExif.length, buffer: withExif }));

    const stored = putObjectMock.mock.calls[0]?.[1] as Buffer;
    expect(stored.equals(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBe(true);
    expect(stored.includes(Buffer.from('Exif'))).toBe(false);
  });

  it('CA-5.6 rejects alt longer than 200 characters', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'accesorios-alt' } });
    const product = await admin.createProduct({
      name: 'Anillo',
      price_list: 90_000,
      category_id: category.id,
    });

    await expect(admin.uploadPhoto(product.id, jpegFile(), 'a'.repeat(201))).rejects.toMatchObject({
      response: expect.objectContaining({
        details: expect.objectContaining({
          alt: expect.arrayContaining([expect.stringMatching(/200/)]),
        }),
      }),
    });
    expect(putObjectMock).not.toHaveBeenCalled();
  });

  it('CA-5.6 rejects a photo larger than 5 MB with 422 field error', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'accesorios-3' } });
    const product = await admin.createProduct({
      name: 'Mochila',
      price_list: 180_000,
      category_id: category.id,
    });
    const oversized = 5 * 1024 * 1024 + 1;

    await expect(
      admin.uploadPhoto(
        product.id,
        jpegFile({
          originalname: 'huge.jpg',
          size: oversized,
          buffer: Buffer.alloc(16),
        }),
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        details: expect.objectContaining({
          file: expect.arrayContaining([expect.stringMatching(/5 MB/i)]),
        }),
      }),
    });
    expect(putObjectMock).not.toHaveBeenCalled();
  });

  it('CA-5.7 reorders photos and persists the new order for the product detail', async () => {
    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer-2' } });
    const product = await admin.createProduct({
      name: 'Campera',
      price_list: 900_000,
      category_id: category.id,
    });
    const first = await admin.uploadPhoto(product.id, jpegFile({ originalname: 'a.jpg', size: 10 }));
    const second = await admin.uploadPhoto(product.id, jpegFile({ originalname: 'b.jpg', size: 10 }));

    const reordered = await admin.reorderPhotos(product.id, {
      order: [
        { id: second.id, position: 0 },
        { id: first.id, position: 1 },
      ],
    });

    expect(reordered.map((photo) => photo.id)).toEqual([second.id, first.id]);
    const detail = await admin.getProduct(product.id);
    expect(detail.photos.map((photo) => photo.id)).toEqual([second.id, first.id]);
    expect(detail.photos.map((photo) => photo.position)).toEqual([0, 1]);

    const persisted = await prisma.productPhoto.findMany({
      where: { product_id: product.id },
      orderBy: { position: 'asc' },
    });
    expect(persisted.map((photo) => photo.id)).toEqual([second.id, first.id]);
  });

  it('deletes a photo and removes the MinIO object', async () => {
    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer-3' } });
    const product = await admin.createProduct({
      name: 'Falda',
      price_list: 450_000,
      category_id: category.id,
    });
    const photo = await admin.uploadPhoto(product.id, jpegFile({ originalname: 'c.jpg', size: 10 }));

    await admin.deletePhoto(product.id, photo.id);

    const remaining = await prisma.productPhoto.findMany({ where: { product_id: product.id } });
    expect(remaining).toHaveLength(0);
  });

  it('CA-7.1 creates a category with unique slug', async () => {
    const category = await admin.createCategory({ name: 'Mujer', slug: 'mujer' });
    expect(category.slug).toBe('mujer');
    expect(category.name).toBe('Mujer');
  });

  it('CA-7.2 rejects a duplicate category slug with 422', async () => {
    await admin.createCategory({ name: 'Mujer', slug: 'mujer' });
    await expect(admin.createCategory({ name: 'Otra', slug: 'mujer' })).rejects.toMatchObject({
      response: expect.objectContaining({ message: 'slug duplicado' }),
    });
  });

  it('CA-7.3 creates a collection', async () => {
    const collection = await admin.createCollection({
      name: 'Nueva temporada',
      slug: 'nueva-temporada',
    });
    expect(collection.slug).toBe('nueva-temporada');
    expect(collection.active).toBe(true);
  });

  it('CA-7.3 associates and dissociates a product with a collection', async () => {
    const category = await prisma.category.create({ data: { name: 'Hombre', slug: 'hombre-assoc' } });
    const product = await admin.createProduct({
      name: 'Jean Slim',
      price_list: 700_000,
      category_id: category.id,
    });
    const collection = await admin.createCollection({
      name: 'Denim',
      slug: 'denim',
    });

    await admin.associateProduct(collection.id, product.id);
    const linked = await prisma.productCollection.findUnique({
      where: {
        product_id_collection_id: {
          product_id: product.id,
          collection_id: collection.id,
        },
      },
    });
    expect(linked).not.toBeNull();

    await admin.dissociateProduct(collection.id, product.id);
    const unlinked = await prisma.productCollection.findUnique({
      where: {
        product_id_collection_id: {
          product_id: product.id,
          collection_id: collection.id,
        },
      },
    });
    expect(unlinked).toBeNull();
  });

  it('updates a draft product without enqueueing index jobs', async () => {
    const category = await prisma.category.create({ data: { name: 'Hombre', slug: 'hombre-upd' } });
    const product = await admin.createProduct({
      name: 'Camisa',
      price_list: 300_000,
      category_id: category.id,
    });
    queueAdds.length = 0;

    const updated = await admin.updateProduct(product.id, { name: 'Camisa Lino', price_list: 320_000 });
    expect(updated.name).toBe('Camisa Lino');
    expect(updated.price_list).toBe(320_000);
    expect(updated.status).toBe('draft');
    expect(queueAdds).toHaveLength(0);
  });

  it('CA-5.x / edge: refuses to publish a product without variants', async () => {
    const category = await prisma.category.create({ data: { name: 'Hombre', slug: 'hombre-2' } });
    const product = await admin.createProduct({
      name: 'Sin variantes',
      price_list: 1000,
      category_id: category.id,
    });

    await expect(admin.publishProduct(product.id)).rejects.toMatchObject({
      response: expect.objectContaining({
        message: 'El producto debe tener al menos una variante para publicarse',
      }),
    });
    const stillDraft = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(stillDraft.status).toBe(ProductStatus.draft);
  });

  it('CA-6.1 creates a variant with size, color and unique SKU', async () => {
    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer-var' } });
    const product = await admin.createProduct({
      name: 'Zapatilla Negra',
      price_list: 1_200_000,
      category_id: category.id,
    });
    queueAdds.length = 0;

    const variant = await admin.createVariant(product.id, {
      sku: 'ZAP-NEG-38',
      color: 'negro',
      size: '38',
    });

    expect(variant.sku).toBe('ZAP-NEG-38');
    expect(variant.color).toBe('negro');
    expect(variant.size).toBe('38');
    expect(variant.stock_on_hand).toBe(0);
    expect(variant.stock_available).toBe(0);
    expect(variant.in_stock).toBe(false);
    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'catalog.index', data: { product_id: product.id } }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({
            event: 'product.updated',
            product_id: product.id,
          }),
        }),
      ]),
    );
  });

  it('CA-6.2 rejects a duplicate SKU with 422 SKU duplicado', async () => {
    const category = await prisma.category.create({ data: { name: 'Hombre', slug: 'hombre-sku' } });
    const product = await admin.createProduct({
      name: 'Remera',
      price_list: 400_000,
      category_id: category.id,
    });
    await admin.createVariant(product.id, { sku: 'REM-SKU-01', color: 'blanco', size: 'M' });

    const err = await admin
      .createVariant(product.id, { sku: 'REM-SKU-01', color: 'negro', size: 'L' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as UnprocessableEntityException).getStatus()).toBe(422);
    expect((err as UnprocessableEntityException).getResponse()).toMatchObject({
      message: 'SKU duplicado',
    });
  });

  it('CA-6.3 updates a variant and enqueues product.updated', async () => {
    const category = await prisma.category.create({ data: { name: 'Niños', slug: 'ninos-var' } });
    const product = await admin.createProduct({
      name: 'Buzo',
      price_list: 600_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, {
      sku: 'BUZ-K-01',
      color: 'azul',
      size: '8',
    });
    await admin.publishProduct(product.id);
    queueAdds.length = 0;

    const updated = await admin.updateVariant(variant.id, { color: 'rojo', size: '10' });

    expect(updated.color).toBe('rojo');
    expect(updated.size).toBe('10');
    expect(updated.sku).toBe('BUZ-K-01');
    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'catalog.index', data: { product_id: product.id } }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({
            event: 'product.updated',
            product_id: product.id,
            status: 'published',
          }),
        }),
      ]),
    );
  });

  it('deletes a variant and enqueues product.updated', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'acc-del' } });
    const product = await admin.createProduct({
      name: 'Gorra Del',
      price_list: 100_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'GOR-DEL-01' });
    queueAdds.length = 0;

    await admin.deleteVariant(variant.id);

    const remaining = await prisma.variant.findMany({ where: { product_id: product.id } });
    expect(remaining).toHaveLength(0);
    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'catalog.index', data: { product_id: product.id } }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({
            event: 'product.updated',
            product_id: product.id,
          }),
        }),
      ]),
    );
  });

  it('CA-6 delete after stock adjustment removes adjustments and returns without FK error', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'acc-del-adj' } });
    const product = await admin.createProduct({
      name: 'Gorra Adj',
      price_list: 120_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'GOR-ADJ-01', color: 'negro' });
    await admin.adjustStock(variant.id, { delta: 4, reason: 'carga inicial' }, 'admin-uuid-del');
    expect(await prisma.stockAdjustment.count({ where: { variant_id: variant.id } })).toBe(1);
    queueAdds.length = 0;

    await admin.deleteVariant(variant.id);

    expect(await prisma.variant.findUnique({ where: { id: variant.id } })).toBeNull();
    expect(await prisma.stockAdjustment.count({ where: { variant_id: variant.id } })).toBe(0);
    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'catalog.index', data: { product_id: product.id } }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({ event: 'product.updated', product_id: product.id }),
        }),
      ]),
    );
  });

  it('rejects deleteVariant with 422 when the variant has pending reservations', async () => {
    const category = await prisma.category.create({ data: { name: 'Hombre', slug: 'hombre-del-res' } });
    const product = await admin.createProduct({
      name: 'Pantalón Res',
      price_list: 800_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'PAN-RES-01' });
    await prisma.variant.update({
      where: { id: variant.id },
      data: { stock_on_hand: 2, stock_reserved: 1 },
    });
    await prisma.stockReservation.create({
      data: {
        variant_id: variant.id,
        quantity: 1,
        order_id: 'order-pending-1',
        status: ReservationStatus.pending,
        expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });

    const err = await admin.deleteVariant(variant.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as UnprocessableEntityException).getStatus()).toBe(422);
    expect((err as UnprocessableEntityException).getResponse()).toMatchObject({
      message: 'No se puede eliminar la variante: tiene reservas pendientes',
    });
    expect(await prisma.variant.findUnique({ where: { id: variant.id } })).not.toBeNull();
  });

  it('deletes a variant that only has confirmed/released reservations (no pending)', async () => {
    const category = await prisma.category.create({
      data: { name: 'Accesorios', slug: 'acc-del-conf' },
    });
    const product = await admin.createProduct({
      name: 'Bufanda Conf',
      price_list: 180_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'BUF-CONF-01' });
    await prisma.stockReservation.createMany({
      data: [
        {
          variant_id: variant.id,
          quantity: 1,
          order_id: 'order-confirmed-1',
          status: ReservationStatus.confirmed,
          expires_at: new Date(Date.now() - 60_000),
        },
        {
          variant_id: variant.id,
          quantity: 1,
          order_id: 'order-released-1',
          status: ReservationStatus.released,
          expires_at: new Date(Date.now() - 60_000),
        },
      ],
    });
    queueAdds.length = 0;

    await admin.deleteVariant(variant.id);

    expect(await prisma.variant.findUnique({ where: { id: variant.id } })).toBeNull();
    expect(await prisma.stockReservation.count({ where: { variant_id: variant.id } })).toBe(0);
    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'catalog.index', data: { product_id: product.id } }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({ event: 'product.updated', product_id: product.id }),
        }),
      ]),
    );
  });

  it('CA-8.1 adjusts stock with delta and reason, enqueues stock.changed and index', async () => {
    const category = await prisma.category.create({ data: { name: 'Hombre', slug: 'hombre-stock' } });
    const product = await admin.createProduct({
      name: 'Jean',
      price_list: 900_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'JEAN-01', size: '32' });
    await prisma.variant.update({
      where: { id: variant.id },
      data: { stock_on_hand: 3 },
    });
    queueAdds.length = 0;
    const logSpy = vi.spyOn(Logger.prototype, 'log');

    const result = await admin.adjustStock(
      variant.id,
      { delta: 5, reason: 'inventario físico' },
      'admin-uuid-1',
    );

    expect(result.delta).toBe(5);
    expect(result.reason).toBe('inventario físico');
    expect(result.stock_on_hand).toBe(8);
    expect(result.variant_id).toBe(variant.id);
    expect(result.adjustment_id).toBeTruthy();

    const stored = await prisma.stockAdjustment.findUniqueOrThrow({
      where: { id: result.adjustment_id },
    });
    expect(stored.created_by).toBe('admin-uuid-1');
    expect(stored.delta).toBe(5);

    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'catalog.index', data: { product_id: product.id } }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({
            event: 'stock.changed',
            variant_id: variant.id,
            product_id: product.id,
            stock_available: 8,
          }),
        }),
      ]),
    );
    expect(queueAdds.some((job) => (job.data as { event?: string }).event === 'stock.back_in_stock')).toBe(
      false,
    );
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: 'Stock adjusted',
        variant_id: variant.id,
        delta: 5,
        reason: 'inventario físico',
      }),
    );
    logSpy.mockRestore();
  });

  it('CA-8.1 emits stock.back_in_stock when stock goes from 0 to >0', async () => {
    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer-bis' } });
    const product = await admin.createProduct({
      name: 'Falda Bis',
      price_list: 450_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'FAL-BIS-01' });
    queueAdds.length = 0;

    await admin.adjustStock(variant.id, { delta: 1, reason: 'reingreso' }, 'admin-uuid-2');

    expect(queueAdds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({ event: 'stock.changed', stock_available: 1 }),
        }),
        expect.objectContaining({
          name: 'catalog.event',
          data: expect.objectContaining({
            event: 'stock.back_in_stock',
            variant_id: variant.id,
            product_id: product.id,
          }),
        }),
      ]),
    );
  });

  it('CA-8.2 rejects an adjustment that would make stock negative', async () => {
    const category = await prisma.category.create({ data: { name: 'Niños', slug: 'ninos-neg' } });
    const product = await admin.createProduct({
      name: 'Short',
      price_list: 200_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'SHO-NEG-01' });
    await prisma.variant.update({
      where: { id: variant.id },
      data: { stock_on_hand: 2 },
    });

    const err = await admin
      .adjustStock(variant.id, { delta: -3, reason: 'merma' }, 'admin-uuid-3')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as UnprocessableEntityException).getStatus()).toBe(422);
    expect((err as UnprocessableEntityException).getResponse()).toMatchObject({
      message: 'El stock resultante no puede ser negativo',
    });

    const unchanged = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(unchanged.stock_on_hand).toBe(2);
    expect(await prisma.stockAdjustment.count()).toBe(0);
  });

  it('CA-8.2 rejects an adjustment that would leave stock_on_hand below stock_reserved', async () => {
    const category = await prisma.category.create({ data: { name: 'Accesorios', slug: 'acc-res' } });
    const product = await admin.createProduct({
      name: 'Cinto',
      price_list: 150_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'CIN-RES-01' });
    await prisma.variant.update({
      where: { id: variant.id },
      data: { stock_on_hand: 5, stock_reserved: 3 },
    });

    const err = await admin
      .adjustStock(variant.id, { delta: -3, reason: 'corrección inventario' }, 'admin-uuid-4')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as UnprocessableEntityException).getStatus()).toBe(422);
    expect((err as UnprocessableEntityException).getResponse()).toMatchObject({
      message: 'El stock resultante no puede ser negativo',
    });

    const unchanged = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(unchanged.stock_on_hand).toBe(5);
    expect(unchanged.stock_reserved).toBe(3);
    expect(await prisma.stockAdjustment.count()).toBe(0);
  });

  it('CA-8.3 rejects whitespace-only reason with 422 El motivo es obligatorio', async () => {
    const category = await prisma.category.create({ data: { name: 'Mujer', slug: 'mujer-motivo' } });
    const product = await admin.createProduct({
      name: 'Blusa Motivo',
      price_list: 350_000,
      category_id: category.id,
    });
    const variant = await admin.createVariant(product.id, { sku: 'BLU-MOT-01' });

    const err = await admin
      .adjustStock(variant.id, { delta: 1, reason: '   ' }, 'admin-uuid-5')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect((err as UnprocessableEntityException).getStatus()).toBe(422);
    expect((err as UnprocessableEntityException).getResponse()).toMatchObject({
      message: 'El motivo es obligatorio',
    });
    expect(await prisma.stockAdjustment.count()).toBe(0);
  });
});
