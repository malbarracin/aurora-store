import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  Category as CategoryContract,
  Collection as CollectionContract,
  ProductCard,
  ProductDetail,
  ProductPhoto as ProductPhotoContract,
  ProductStatus as ProductStatusContract,
  ProductVariant as ProductVariantContract,
  StockAdjustmentResult,
} from '@aurora/contracts/catalog';
import { Prisma, ProductStatus, ReservationStatus } from '@prisma/client';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { CATALOG_JOBS, CATALOG_QUEUE } from '../catalog.constants';
import type { AdminProductQueryDto } from '../dto/admin-product-query.dto';
import type { CreateCategoryDto } from '../dto/create-category.dto';
import type { CreateCollectionDto } from '../dto/create-collection.dto';
import type { CreateProductDto } from '../dto/create-product.dto';
import type { CreateVariantDto } from '../dto/create-variant.dto';
import type { PhotosOrderDto } from '../dto/photos-order.dto';
import type { StockAdjustmentDto } from '../dto/stock-adjustment.dto';
import type { UpdateCategoryDto } from '../dto/update-category.dto';
import type { UpdateCollectionDto } from '../dto/update-collection.dto';
import type { UpdateProductDto } from '../dto/update-product.dto';
import type { UpdateVariantDto } from '../dto/update-variant.dto';
import {
  ALLOWED_PHOTO_MIME,
  detectImageMime,
  extensionForMime,
  MAX_PHOTO_ALT_LENGTH,
  MAX_PHOTO_BYTES,
  stripImageMetadata,
} from '../utils/image-upload';
import { CatalogService } from './catalog.service';
import { MinioStorageService } from './minio-storage.service';
import { PricingClient } from './pricing.client';

type ProductAdminInclude = Prisma.ProductGetPayload<{
  include: {
    category: true;
    photos: true;
    variants: true;
    collections: { include: { collection: true } };
  };
}>;

export type AdminProductListResponse = {
  items: Array<ProductCard & { status: ProductStatusContract }>;
  total: number;
  page: number;
  limit: number;
};

@Injectable()
export class AdminCatalogService {
  private readonly logger = new Logger(AdminCatalogService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(PricingClient) private readonly pricing: PricingClient,
    @Inject(MinioStorageService) private readonly storage: MinioStorageService,
    @InjectQueue(CATALOG_QUEUE) private readonly catalogQueue: Queue,
  ) {}

  async listProducts(query: AdminProductQueryDto): Promise<AdminProductListResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.ProductWhereInput = {};
    if (query.status) {
      where.status = query.status;
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        include: {
          category: true,
          photos: { orderBy: { position: 'asc' } },
          variants: true,
          collections: { include: { collection: true } },
        },
        orderBy: { updated_at: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    const prices = await this.pricing.getFinalPrices(rows.map((row) => row.id));
    return {
      items: rows.map((row) => ({
        ...this.toProductCard(row, prices.get(row.id) ?? null),
        status: row.status,
      })),
      total,
      page,
      limit,
    };
  }

  async getProduct(id: string): Promise<ProductDetail> {
    const product = await this.findProductOrThrow(id);
    return this.toProductDetail(product);
  }

  async createProduct(dto: CreateProductDto): Promise<ProductDetail> {
    await this.ensureCategory(dto.category_id);
    const slug = dto.slug?.trim() || slugify(dto.name);
    await this.ensureUniqueProductSlug(slug);

    const created = await this.prisma.product.create({
      data: {
        name: dto.name.trim(),
        slug,
        description: dto.description ?? null,
        price_list: dto.price_list,
        category_id: dto.category_id,
        featured: dto.featured ?? false,
        seo_title: dto.seo_title ?? null,
        seo_description: dto.seo_description ?? null,
        seo_image: dto.seo_image ?? null,
        status: ProductStatus.draft,
      },
    });

    return this.getProduct(created.id);
  }

  async updateProduct(id: string, dto: UpdateProductDto): Promise<ProductDetail> {
    await this.findProductOrThrow(id);
    if (dto.category_id) {
      await this.ensureCategory(dto.category_id);
    }
    if (dto.slug) {
      await this.ensureUniqueProductSlug(dto.slug, id);
    }

    await this.prisma.product.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.price_list !== undefined ? { price_list: dto.price_list } : {}),
        ...(dto.category_id !== undefined ? { category_id: dto.category_id } : {}),
        ...(dto.featured !== undefined ? { featured: dto.featured } : {}),
        ...(dto.seo_title !== undefined ? { seo_title: dto.seo_title } : {}),
        ...(dto.seo_description !== undefined ? { seo_description: dto.seo_description } : {}),
        ...(dto.seo_image !== undefined ? { seo_image: dto.seo_image } : {}),
      },
    });

    const product = await this.getProduct(id);
    if (product.status === 'published') {
      await this.enqueueProductUpdated(product.id, product.status);
    }
    return product;
  }

  async publishProduct(id: string): Promise<ProductDetail> {
    const product = await this.findProductOrThrow(id);
    if (product.variants.length === 0) {
      throw new UnprocessableEntityException({
        message: 'El producto debe tener al menos una variante para publicarse',
        details: { variants: ['El producto debe tener al menos una variante para publicarse'] },
      });
    }

    await this.prisma.product.update({
      where: { id },
      data: { status: ProductStatus.published },
    });

    const updated = await this.getProduct(id);
    await this.enqueueProductUpdated(updated.id, updated.status);
    this.logger.log({ msg: 'Product published', product_id: updated.id, status: updated.status });
    return updated;
  }

  async archiveProduct(id: string): Promise<ProductDetail> {
    await this.findProductOrThrow(id);
    await this.prisma.product.update({
      where: { id },
      data: { status: ProductStatus.archived },
    });
    const updated = await this.getProduct(id);
    await this.enqueueProductUpdated(updated.id, updated.status);
    this.logger.log({ msg: 'Product archived', product_id: updated.id, status: updated.status });
    return updated;
  }

  async uploadPhoto(
    productId: string,
    file: Express.Multer.File | undefined,
    alt?: string,
  ): Promise<ProductPhotoContract> {
    await this.findProductOrThrow(productId);
    if (!file) {
      throw new UnprocessableEntityException({
        message: 'Datos inválidos',
        details: { file: ['El archivo es obligatorio'] },
      });
    }
    if (file.size > MAX_PHOTO_BYTES) {
      throw new UnprocessableEntityException({
        message: 'Datos inválidos',
        details: { file: ['El archivo supera el máximo de 5 MB'] },
      });
    }

    const mime = detectImageMime(file.buffer);
    if (!mime || !ALLOWED_PHOTO_MIME.has(mime)) {
      throw new UnprocessableEntityException({
        message: 'Datos inválidos',
        details: { file: ['Tipo de archivo no permitido (jpeg, png o webp)'] },
      });
    }

    if (alt !== undefined && alt.length > MAX_PHOTO_ALT_LENGTH) {
      throw new UnprocessableEntityException({
        message: 'Datos inválidos',
        details: { alt: [`Máximo ${MAX_PHOTO_ALT_LENGTH} caracteres`] },
      });
    }

    const cleaned = stripImageMetadata(file.buffer, mime);
    const ext = extensionForMime(mime);
    const key = `products/${productId}/${randomUUID()}.${ext}`;
    await this.storage.putObject(key, cleaned, mime);

    const maxPosition = await this.prisma.productPhoto.aggregate({
      where: { product_id: productId },
      _max: { position: true },
    });
    const position = (maxPosition._max.position ?? -1) + 1;

    const photo = await this.prisma.productPhoto.create({
      data: {
        product_id: productId,
        minio_key: key,
        position,
        alt: alt ?? null,
      },
    });

    return {
      id: photo.id,
      url: this.catalog.buildPublicObjectUrl(photo.minio_key),
      alt: photo.alt,
      position: photo.position,
    };
  }

  async reorderPhotos(productId: string, dto: PhotosOrderDto): Promise<ProductPhotoContract[]> {
    const product = await this.findProductOrThrow(productId);
    const existingIds = new Set(product.photos.map((photo) => photo.id));
    for (const item of dto.order) {
      if (!existingIds.has(item.id)) {
        throw new UnprocessableEntityException({
          message: 'Datos inválidos',
          details: { order: [`La foto ${item.id} no pertenece al producto`] },
        });
      }
    }

    await this.prisma.$transaction(
      dto.order.map((item) =>
        this.prisma.productPhoto.update({
          where: { id: item.id },
          data: { position: item.position },
        }),
      ),
    );

    const photos = await this.prisma.productPhoto.findMany({
      where: { product_id: productId },
      orderBy: { position: 'asc' },
    });

    return photos.map((photo) => ({
      id: photo.id,
      url: this.catalog.buildPublicObjectUrl(photo.minio_key),
      alt: photo.alt,
      position: photo.position,
    }));
  }

  async deletePhoto(productId: string, photoId: string): Promise<void> {
    await this.findProductOrThrow(productId);
    const photo = await this.prisma.productPhoto.findFirst({
      where: { id: photoId, product_id: productId },
    });
    if (!photo) {
      throw new NotFoundException('Foto no encontrada');
    }
    await this.storage.removeObject(photo.minio_key);
    await this.prisma.productPhoto.delete({ where: { id: photoId } });
  }

  async createCategory(dto: CreateCategoryDto): Promise<CategoryContract> {
    const slug = dto.slug?.trim() || slugify(dto.name);
    await this.ensureUniqueCategorySlug(slug);
    const row = await this.prisma.category.create({
      data: {
        name: dto.name.trim(),
        slug,
        description: dto.description ?? null,
        image_url: dto.image_url ?? null,
      },
    });
    return this.toCategory(row);
  }

  async updateCategory(id: string, dto: UpdateCategoryDto): Promise<CategoryContract> {
    const existing = await this.prisma.category.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Categoría no encontrada');
    }
    if (dto.slug) {
      await this.ensureUniqueCategorySlug(dto.slug, id);
    }
    const row = await this.prisma.category.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.image_url !== undefined ? { image_url: dto.image_url } : {}),
      },
    });
    return this.toCategory(row);
  }

  async createCollection(dto: CreateCollectionDto): Promise<CollectionContract> {
    const slug = dto.slug?.trim() || slugify(dto.name);
    await this.ensureUniqueCollectionSlug(slug);
    if (dto.productId) {
      await this.findProductOrThrow(dto.productId);
    }

    const row = await this.prisma.collection.create({
      data: {
        name: dto.name.trim(),
        slug,
        active: dto.active ?? true,
        image_url: dto.image_url ?? null,
        ...(dto.productId
          ? { products: { create: [{ product_id: dto.productId }] } }
          : {}),
      },
    });
    return this.toCollection(row);
  }

  async updateCollection(id: string, dto: UpdateCollectionDto): Promise<CollectionContract> {
    const existing = await this.prisma.collection.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Colección no encontrada');
    }
    if (dto.slug) {
      await this.ensureUniqueCollectionSlug(dto.slug, id);
    }
    const row = await this.prisma.collection.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        ...(dto.image_url !== undefined ? { image_url: dto.image_url } : {}),
      },
    });
    return this.toCollection(row);
  }

  async associateProduct(collectionId: string, productId: string): Promise<CollectionContract> {
    const collection = await this.prisma.collection.findUnique({ where: { id: collectionId } });
    if (!collection) {
      throw new NotFoundException('Colección no encontrada');
    }
    await this.findProductOrThrow(productId);
    await this.prisma.productCollection.upsert({
      where: {
        product_id_collection_id: { product_id: productId, collection_id: collectionId },
      },
      create: { product_id: productId, collection_id: collectionId },
      update: {},
    });
    return this.toCollection(collection);
  }

  async dissociateProduct(collectionId: string, productId: string): Promise<void> {
    const link = await this.prisma.productCollection.findUnique({
      where: {
        product_id_collection_id: { product_id: productId, collection_id: collectionId },
      },
    });
    if (!link) {
      throw new NotFoundException('Asociación no encontrada');
    }
    await this.prisma.productCollection.delete({
      where: {
        product_id_collection_id: { product_id: productId, collection_id: collectionId },
      },
    });
  }

  async createVariant(productId: string, dto: CreateVariantDto): Promise<ProductVariantContract> {
    const product = await this.findProductOrThrow(productId);
    const sku = dto.sku.trim();
    await this.ensureUniqueSku(sku);

    const variant = await this.prisma.variant
      .create({
        data: {
          product_id: productId,
          sku,
          color: dto.color?.trim() ?? null,
          size: dto.size?.trim() ?? null,
          stock_on_hand: 0,
          stock_reserved: 0,
        },
      })
      .catch((error: unknown) => this.rethrowDuplicateSku(error));

    await this.enqueueProductUpdated(product.id, product.status);
    return this.toVariant(variant);
  }

  async updateVariant(variantId: string, dto: UpdateVariantDto): Promise<ProductVariantContract> {
    const existing = await this.findVariantOrThrow(variantId);
    if (dto.sku !== undefined) {
      await this.ensureUniqueSku(dto.sku.trim(), variantId);
    }

    const variant = await this.prisma.variant
      .update({
        where: { id: variantId },
        data: {
          ...(dto.sku !== undefined ? { sku: dto.sku.trim() } : {}),
          ...(dto.color !== undefined ? { color: dto.color.trim() } : {}),
          ...(dto.size !== undefined ? { size: dto.size.trim() } : {}),
        },
      })
      .catch((error: unknown) => this.rethrowDuplicateSku(error));

    const product = await this.prisma.product.findUniqueOrThrow({
      where: { id: existing.product_id },
      select: { id: true, status: true },
    });
    await this.enqueueProductUpdated(product.id, product.status);

    return this.toVariant(variant);
  }

  async deleteVariant(variantId: string): Promise<void> {
    const existing = await this.findVariantOrThrow(variantId);

    await this.prisma.$transaction(async (tx) => {
      const pendingCount = await tx.stockReservation.count({
        where: { variant_id: variantId, status: ReservationStatus.pending },
      });
      if (pendingCount > 0) {
        throw new UnprocessableEntityException({
          message: 'No se puede eliminar la variante: tiene reservas pendientes',
          details: {
            variant_id: ['No se puede eliminar la variante: tiene reservas pendientes'],
          },
        });
      }

      await tx.stockAdjustment.deleteMany({ where: { variant_id: variantId } });
      await tx.stockReservation.deleteMany({ where: { variant_id: variantId } });
      await tx.variant.delete({ where: { id: variantId } });
    });

    const product = await this.prisma.product.findUniqueOrThrow({
      where: { id: existing.product_id },
      select: { id: true, status: true },
    });
    await this.enqueueProductUpdated(product.id, product.status);
  }

  async adjustStock(
    variantId: string,
    dto: StockAdjustmentDto,
    createdBy: string,
  ): Promise<StockAdjustmentResult> {
    const reason = dto.reason.trim();
    if (!reason) {
      throw new UnprocessableEntityException({
        message: 'El motivo es obligatorio',
        details: { reason: ['El motivo es obligatorio'] },
      });
    }
    if (dto.delta === 0) {
      throw new UnprocessableEntityException({
        message: 'Datos inválidos',
        details: { delta: ['delta no puede ser 0'] },
      });
    }

    type LockedVariant = {
      id: string;
      product_id: string;
      stock_on_hand: number;
      stock_reserved: number;
    };

    const result = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedVariant[]>`
        SELECT id, product_id, stock_on_hand, stock_reserved
        FROM "Variant"
        WHERE id = ${variantId}
        FOR UPDATE
      `;
      const locked = rows[0];
      if (!locked) {
        throw new NotFoundException('Variante no encontrada');
      }

      const onHandBefore = Number(locked.stock_on_hand);
      const reserved = Number(locked.stock_reserved);
      const availableBefore = onHandBefore - reserved;
      const onHandAfter = onHandBefore + dto.delta;

      if (onHandAfter < 0) {
        throw new UnprocessableEntityException({
          message: 'El stock resultante no puede ser negativo',
          details: { delta: ['El stock resultante no puede ser negativo'] },
        });
      }
      if (onHandAfter < reserved) {
        throw new UnprocessableEntityException({
          message: 'El stock resultante no puede ser negativo',
          details: { delta: ['El stock resultante no puede ser menor que el reservado'] },
        });
      }

      const updated = await tx.variant.update({
        where: { id: locked.id },
        data: { stock_on_hand: onHandAfter },
      });

      const adjustment = await tx.stockAdjustment.create({
        data: {
          variant_id: locked.id,
          product_id: locked.product_id,
          delta: dto.delta,
          reason,
          created_by: createdBy,
        },
      });

      const availableAfter = updated.stock_on_hand - updated.stock_reserved;
      return {
        adjustment,
        productId: locked.product_id,
        variantId: locked.id,
        availableBefore,
        availableAfter,
        stockOnHand: updated.stock_on_hand,
      };
    });

    const updatedAt = new Date().toISOString();
    await this.catalogQueue.add(CATALOG_JOBS.INDEX, { product_id: result.productId });
    await this.catalogQueue.add(CATALOG_JOBS.EVENT, {
      event: 'stock.changed',
      variant_id: result.variantId,
      product_id: result.productId,
      stock_available: result.availableAfter,
      updated_at: updatedAt,
    });
    if (result.availableBefore === 0 && result.availableAfter > 0) {
      await this.catalogQueue.add(CATALOG_JOBS.EVENT, {
        event: 'stock.back_in_stock',
        variant_id: result.variantId,
        product_id: result.productId,
        updated_at: updatedAt,
      });
    }

    this.logger.log({
      msg: 'Stock adjusted',
      variant_id: result.variantId,
      delta: dto.delta,
      reason,
    });

    return {
      adjustment_id: result.adjustment.id,
      variant_id: result.variantId,
      delta: dto.delta,
      reason,
      stock_on_hand: result.stockOnHand,
      created_at: result.adjustment.created_at.toISOString(),
    };
  }

  private async findVariantOrThrow(id: string) {
    const variant = await this.prisma.variant.findUnique({ where: { id } });
    if (!variant) {
      throw new NotFoundException('Variante no encontrada');
    }
    return variant;
  }

  private async ensureUniqueSku(sku: string, excludeId?: string): Promise<void> {
    const existing = await this.prisma.variant.findUnique({ where: { sku } });
    if (existing && existing.id !== excludeId) {
      throw new UnprocessableEntityException({
        message: 'SKU duplicado',
        details: { sku: ['SKU duplicado'] },
      });
    }
  }

  private rethrowDuplicateSku(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new UnprocessableEntityException({
        message: 'SKU duplicado',
        details: { sku: ['SKU duplicado'] },
      });
    }
    throw error;
  }

  private async enqueueProductUpdated(productId: string, status: string): Promise<void> {
    const updatedAt = new Date().toISOString();
    await this.catalogQueue.add(CATALOG_JOBS.INDEX, { product_id: productId });
    await this.catalogQueue.add(CATALOG_JOBS.EVENT, {
      event: 'product.updated',
      product_id: productId,
      status,
      updated_at: updatedAt,
    });
  }

  private async findProductOrThrow(id: string): Promise<ProductAdminInclude> {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        photos: { orderBy: { position: 'asc' } },
        variants: { orderBy: { created_at: 'asc' } },
        collections: { include: { collection: true } },
      },
    });
    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }
    return product;
  }

  private async ensureCategory(categoryId: string): Promise<void> {
    const category = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!category) {
      throw new UnprocessableEntityException({
        message: 'Datos inválidos',
        details: { category_id: ['La categoría no existe'] },
      });
    }
  }

  private async ensureUniqueProductSlug(slug: string, excludeId?: string): Promise<void> {
    const existing = await this.prisma.product.findUnique({ where: { slug } });
    if (existing && existing.id !== excludeId) {
      throw new UnprocessableEntityException({
        message: 'El slug ya existe',
        details: { slug: ['El slug ya existe'] },
      });
    }
  }

  private async ensureUniqueCategorySlug(slug: string, excludeId?: string): Promise<void> {
    const existing = await this.prisma.category.findUnique({ where: { slug } });
    if (existing && existing.id !== excludeId) {
      throw new UnprocessableEntityException({
        message: 'slug duplicado',
        details: { slug: ['slug duplicado'] },
      });
    }
  }

  private async ensureUniqueCollectionSlug(slug: string, excludeId?: string): Promise<void> {
    const existing = await this.prisma.collection.findUnique({ where: { slug } });
    if (existing && existing.id !== excludeId) {
      throw new UnprocessableEntityException({
        message: 'slug duplicado',
        details: { slug: ['slug duplicado'] },
      });
    }
  }

  private async toProductDetail(product: ProductAdminInclude): Promise<ProductDetail> {
    const prices = await this.pricing.getFinalPrices([product.id]);
    const card = this.toProductCard(product, prices.get(product.id) ?? null);
    return {
      ...card,
      status: product.status,
      description: product.description,
      variants: product.variants.map((variant) => this.toVariant(variant)),
      photos: product.photos.map((photo) => ({
        id: photo.id,
        url: this.catalog.buildPublicObjectUrl(photo.minio_key),
        alt: photo.alt,
        position: photo.position,
      })),
      collections: product.collections.map((link) => this.toCollection(link.collection)),
      seo_title: product.seo_title,
      seo_description: product.seo_description,
      seo_image: product.seo_image,
    };
  }

  private toProductCard(product: ProductAdminInclude, priceFinal: number | null): ProductCard {
    const cover = product.photos[0];
    const inStock = product.variants.some(
      (variant) => variant.stock_on_hand - variant.stock_reserved > 0,
    );
    return {
      id: product.id,
      name: product.name,
      slug: product.slug,
      price_list: product.price_list,
      price_final: priceFinal,
      featured: product.featured,
      in_stock: inStock,
      cover_url: cover ? this.catalog.buildPublicObjectUrl(cover.minio_key) : null,
      category: {
        id: product.category.id,
        name: product.category.name,
        slug: product.category.slug,
      },
    };
  }

  private toVariant(variant: ProductAdminInclude['variants'][number]): ProductVariantContract {
    const stockAvailable = variant.stock_on_hand - variant.stock_reserved;
    return {
      id: variant.id,
      sku: variant.sku,
      color: variant.color,
      size: variant.size,
      stock_on_hand: variant.stock_on_hand,
      stock_reserved: variant.stock_reserved,
      stock_available: stockAvailable,
      in_stock: stockAvailable > 0,
      low_stock: stockAvailable > 0 && stockAvailable <= 3,
    };
  }

  private toCategory(row: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    image_url: string | null;
  }): CategoryContract {
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      image_url: row.image_url,
    };
  }

  private toCollection(row: {
    id: string;
    name: string;
    slug: string;
    active: boolean;
    image_url: string | null;
  }): CollectionContract {
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      active: row.active,
      image_url: row.image_url,
    };
  }
}

export function slugify(value: string): string {
  let slug = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  while (slug.startsWith('-')) {
    slug = slug.slice(1);
  }
  while (slug.endsWith('-')) {
    slug = slug.slice(0, -1);
  }
  return slug.slice(0, 220);
}

