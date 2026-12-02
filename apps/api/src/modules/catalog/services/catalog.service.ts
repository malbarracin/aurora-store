import type {
  Category as CategoryContract,
  Collection as CollectionContract,
  Facets,
  ProductCard,
  ProductDetail,
  ProductPhoto,
} from '@aurora/contracts/catalog';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, ProductStatus, ReservationStatus } from '@prisma/client';
import type { Environment } from '../../../config/env';
import { PrismaService } from '../../../prisma/prisma.service';
import { ProductOrder, type ProductQueryDto } from '../dto/product-query.dto';
import { catalogObjectUrl } from './minio-url';
import { PricingClient } from './pricing.client';
import { toProductVariant } from './variant-stock';

type ProductWithRelations = Prisma.ProductGetPayload<{
  include: {
    category: true;
    photos: true;
    variants: true;
    collections: { include: { collection: true } };
  };
}>;

export type ProductListResponse = {
  items: ProductCard[];
  total: number;
  page: number;
  limit: number;
  facets: Facets;
};

export type HomeResponse = {
  featured: ProductCard[];
  collections: CollectionContract[];
  best_sellers: ProductCard[];
};

const PRICE_RANGE_BUCKETS: Array<{ min: number; max: number }> = [
  { min: 0, max: 500_000 },
  { min: 500_000, max: 1_500_000 },
  { min: 1_500_000, max: 3_000_000 },
  { min: 3_000_000, max: Number.MAX_SAFE_INTEGER },
];

@Injectable()
export class CatalogService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PricingClient) private readonly pricing: PricingClient,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
  ) {}

  async getProductBySlug(slug: string): Promise<ProductDetail> {
    const product = await this.prisma.product.findFirst({
      where: { slug, status: ProductStatus.published },
      include: {
        category: true,
        variants: { orderBy: [{ color: 'asc' }, { size: 'asc' }, { sku: 'asc' }] },
        photos: { orderBy: { position: 'asc' } },
        collections: { include: { collection: true } },
      },
    });

    if (!product) {
      throw new NotFoundException('Producto no encontrado');
    }

    const photos: ProductPhoto[] = product.photos.map((photo) => ({
      id: photo.id,
      url: this.buildPublicObjectUrl(photo.minio_key),
      alt: photo.alt,
      position: photo.position,
    }));

    const collections: CollectionContract[] = product.collections.map(({ collection }) =>
      this.toCollection(collection),
    );

    const variants = product.variants.map(toProductVariant);
    const inStock = variants.some((variant) => variant.in_stock);
    const priceFinal = await this.pricing.getPriceFinal(product.id);

    return {
      id: product.id,
      name: product.name,
      slug: product.slug,
      price_list: product.price_list,
      price_final: priceFinal,
      featured: product.featured,
      in_stock: inStock,
      cover_url: photos[0]?.url ?? null,
      category: {
        id: product.category.id,
        name: product.category.name,
        slug: product.category.slug,
      },
      status: product.status,
      description: product.description,
      variants,
      photos,
      collections,
      seo_title: product.seo_title,
      seo_description: product.seo_description,
      seo_image: product.seo_image,
    };
  }

  async listCategories(): Promise<{ items: CategoryContract[] }> {
    const rows = await this.prisma.category.findMany({ orderBy: { name: 'asc' } });
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        description: row.description,
        image_url: row.image_url,
      })),
    };
  }

  async listCollections(): Promise<{ items: CollectionContract[] }> {
    const rows = await this.prisma.collection.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
    });
    return {
      items: rows.map((row) => this.toCollection(row)),
    };
  }

  async getCollectionBySlug(slug: string): Promise<CollectionContract> {
    const row = await this.prisma.collection.findUnique({ where: { slug } });
    if (!row) {
      throw new NotFoundException('Colección no encontrada');
    }
    return this.toCollection(row);
  }

  async listProductsByCategorySlug(slug: string, query: ProductQueryDto): Promise<ProductListResponse> {
    const category = await this.prisma.category.findUnique({ where: { slug } });
    if (!category) {
      throw new NotFoundException('Categoría no encontrada');
    }
    return this.listProducts({ ...query, category: slug });
  }

  async listProductsByCollectionSlug(slug: string, query: ProductQueryDto): Promise<ProductListResponse> {
    const collection = await this.prisma.collection.findUnique({ where: { slug } });
    if (!collection) {
      throw new NotFoundException('Colección no encontrada');
    }
    return this.listProducts({ ...query, collection: slug });
  }

  async listProducts(query: ProductQueryDto): Promise<ProductListResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const order = query.order ?? ProductOrder.NEWEST;
    const where = await this.buildProductWhere(query);

    const matching = await this.prisma.product.findMany({
      where,
      include: {
        category: true,
        photos: { orderBy: { position: 'asc' } },
        variants: true,
        collections: { include: { collection: true } },
      },
    });

    const salesByProduct =
      order === ProductOrder.BEST_SELLER || order === ProductOrder.RELEVANCE
        ? await this.loadSalesByProductIds(matching.map((product) => product.id))
        : new Map<string, number>();

    const sorted = this.sortProducts(matching, order, salesByProduct);
    const total = sorted.length;
    const pageItems = sorted.slice((page - 1) * limit, page * limit);
    const items = await this.toProductCards(pageItems);
    const facets = this.buildFacets(sorted);

    return { items, total, page, limit, facets };
  }

  async getHome(): Promise<HomeResponse> {
    const featuredMax = this.config.get('HOME_FEATURED_MAX', { infer: true });
    const bestSellersMax = this.config.get('HOME_BEST_SELLERS_MAX', { infer: true });

    const [featuredRows, collectionRows, sales] = await Promise.all([
      this.prisma.product.findMany({
        where: { status: ProductStatus.published, featured: true },
        include: {
          category: true,
          photos: { orderBy: { position: 'asc' } },
          variants: true,
          collections: { include: { collection: true } },
        },
        orderBy: { updated_at: 'desc' },
        take: featuredMax,
      }),
      this.prisma.collection.findMany({
        where: { active: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.stockReservation.groupBy({
        by: ['variant_id'],
        where: { status: ReservationStatus.confirmed },
        _sum: { quantity: true },
      }),
    ]);

    const variantIds = sales.map((row) => row.variant_id);
    const variants = variantIds.length
      ? await this.prisma.variant.findMany({
          where: { id: { in: variantIds } },
          select: { id: true, product_id: true },
        })
      : [];
    const variantToProduct = new Map(variants.map((variant) => [variant.id, variant.product_id]));
    const soldByProduct = new Map<string, number>();
    for (const row of sales) {
      const productId = variantToProduct.get(row.variant_id);
      if (!productId) continue;
      soldByProduct.set(productId, (soldByProduct.get(productId) ?? 0) + (row._sum.quantity ?? 0));
    }

    const bestSellerIds = [...soldByProduct.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, bestSellersMax)
      .map(([productId]) => productId);

    const bestSellerRows = bestSellerIds.length
      ? await this.prisma.product.findMany({
          where: { id: { in: bestSellerIds }, status: ProductStatus.published },
          include: {
            category: true,
            photos: { orderBy: { position: 'asc' } },
            variants: true,
            collections: { include: { collection: true } },
          },
        })
      : [];

    const bestSellerOrder = new Map(bestSellerIds.map((id, index) => [id, index]));
    bestSellerRows.sort((a, b) => (bestSellerOrder.get(a.id) ?? 0) - (bestSellerOrder.get(b.id) ?? 0));

    const [featured, best_sellers] = await Promise.all([
      this.toProductCards(featuredRows),
      this.toProductCards(bestSellerRows),
    ]);

    return {
      featured,
      collections: collectionRows.map((row) => this.toCollection(row)),
      best_sellers,
    };
  }

  buildPublicObjectUrl(minioKey: string): string {
    return catalogObjectUrl(
      {
        MINIO_ENDPOINT: this.config.get('MINIO_ENDPOINT', { infer: true }),
        MINIO_PORT: this.config.get('MINIO_PORT', { infer: true }),
        MINIO_USE_SSL: this.config.get('MINIO_USE_SSL', { infer: true }),
        MINIO_CATALOG_BUCKET: this.config.get('MINIO_CATALOG_BUCKET', { infer: true }),
      },
      minioKey,
    );
  }

  private async buildProductWhere(query: ProductQueryDto): Promise<Prisma.ProductWhereInput> {
    const where: Prisma.ProductWhereInput = {
      status: ProductStatus.published,
    };

    if (query.category) {
      where.category = { slug: query.category };
    }

    if (query.collection) {
      where.collections = { some: { collection: { slug: query.collection } } };
    }

    if (query.min_price !== undefined || query.max_price !== undefined) {
      where.price_list = {};
      if (query.min_price !== undefined) {
        where.price_list.gte = query.min_price;
      }
      if (query.max_price !== undefined) {
        where.price_list.lte = query.max_price;
      }
    }

    const variantFilter: Prisma.VariantWhereInput = {};
    if (query.color) {
      variantFilter.color = { equals: query.color, mode: 'insensitive' };
    }
    if (query.size) {
      variantFilter.size = { equals: query.size, mode: 'insensitive' };
    }
    if (query.color || query.size) {
      where.variants = { some: variantFilter };
    }

    return where;
  }

  private sortProducts(
    products: ProductWithRelations[],
    order: ProductOrder,
    salesByProduct: Map<string, number>,
  ): ProductWithRelations[] {
    const copy = [...products];
    switch (order) {
      case ProductOrder.PRICE_ASC:
        return copy.sort((a, b) => a.price_list - b.price_list || a.name.localeCompare(b.name));
      case ProductOrder.PRICE_DESC:
        return copy.sort((a, b) => b.price_list - a.price_list || a.name.localeCompare(b.name));
      case ProductOrder.NEWEST:
        return copy.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
      case ProductOrder.BEST_SELLER:
        return copy.sort(
          (a, b) =>
            (salesByProduct.get(b.id) ?? 0) - (salesByProduct.get(a.id) ?? 0) ||
            b.created_at.getTime() - a.created_at.getTime(),
        );
      case ProductOrder.RELEVANCE:
      default:
        return copy.sort(
          (a, b) =>
            Number(b.featured) - Number(a.featured) ||
            (salesByProduct.get(b.id) ?? 0) - (salesByProduct.get(a.id) ?? 0) ||
            b.updated_at.getTime() - a.updated_at.getTime(),
        );
    }
  }

  private async loadSalesByProductIds(productIds: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (productIds.length === 0) {
      return result;
    }

    const variants = await this.prisma.variant.findMany({
      where: { product_id: { in: productIds } },
      select: { id: true, product_id: true },
    });
    if (variants.length === 0) {
      return result;
    }

    const sales = await this.prisma.stockReservation.groupBy({
      by: ['variant_id'],
      where: {
        status: ReservationStatus.confirmed,
        variant_id: { in: variants.map((variant) => variant.id) },
      },
      _sum: { quantity: true },
    });

    const variantToProduct = new Map(variants.map((variant) => [variant.id, variant.product_id]));
    for (const row of sales) {
      const productId = variantToProduct.get(row.variant_id);
      if (!productId) continue;
      result.set(productId, (result.get(productId) ?? 0) + (row._sum.quantity ?? 0));
    }
    return result;
  }

  private buildFacets(products: ProductWithRelations[]): Facets {
    const categoryCounts = new Map<string, { label: string; count: number }>();
    const colorCounts = new Map<string, number>();
    const sizeCounts = new Map<string, number>();
    const priceRangeCounts = PRICE_RANGE_BUCKETS.map((bucket) => ({ ...bucket, count: 0 }));

    for (const product of products) {
      const categoryKey = product.category.slug;
      const existingCategory = categoryCounts.get(categoryKey);
      if (existingCategory) {
        existingCategory.count += 1;
      } else {
        categoryCounts.set(categoryKey, { label: product.category.name, count: 1 });
      }

      const colors = new Set(
        product.variants.map((variant) => variant.color?.toLowerCase()).filter((value): value is string => Boolean(value)),
      );
      for (const color of colors) {
        colorCounts.set(color, (colorCounts.get(color) ?? 0) + 1);
      }

      const sizes = new Set(
        product.variants.map((variant) => variant.size?.toLowerCase()).filter((value): value is string => Boolean(value)),
      );
      for (const size of sizes) {
        sizeCounts.set(size, (sizeCounts.get(size) ?? 0) + 1);
      }

      for (const bucket of priceRangeCounts) {
        if (product.price_list >= bucket.min && product.price_list < bucket.max) {
          bucket.count += 1;
          break;
        }
      }
    }

    return {
      category: [...categoryCounts.entries()]
        .map(([value, data]) => ({ value, label: data.label, count: data.count }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      color: [...colorCounts.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => a.value.localeCompare(b.value)),
      size: [...sizeCounts.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => a.value.localeCompare(b.value, undefined, { numeric: true })),
      price_ranges: priceRangeCounts
        .filter((bucket) => bucket.count > 0)
        .map((bucket) => ({
          min: bucket.min,
          max: bucket.max === Number.MAX_SAFE_INTEGER ? 99_999_999 : bucket.max,
          count: bucket.count,
        })),
    };
  }

  private async toProductCards(products: ProductWithRelations[]): Promise<ProductCard[]> {
    const prices = await this.pricing.getFinalPrices(products.map((product) => product.id));
    return products.map((product) => this.toProductCard(product, prices.get(product.id) ?? null));
  }

  private toProductCard(product: ProductWithRelations, priceFinal: number | null): ProductCard {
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
      cover_url: cover ? this.buildPublicObjectUrl(cover.minio_key) : null,
      category: {
        id: product.category.id,
        name: product.category.name,
        slug: product.category.slug,
      },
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
