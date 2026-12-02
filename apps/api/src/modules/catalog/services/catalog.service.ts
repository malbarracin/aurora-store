import type { Collection, ProductDetail, ProductPhoto } from '@aurora/contracts/catalog';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from '../../../config/env';
import { PrismaService } from '../../../database/prisma.service';
import { catalogObjectUrl } from './minio-url';
import { PricingClient } from './pricing.client';
import { toProductVariant } from './variant-stock';

@Injectable()
export class CatalogService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(PricingClient) private readonly pricing: PricingClient,
  ) {}

  async getProductBySlug(slug: string): Promise<ProductDetail> {
    const product = await this.prisma.product.findFirst({
      where: { slug, status: 'published' },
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

    const env = {
      MINIO_ENDPOINT: this.config.get('MINIO_ENDPOINT', { infer: true }),
      MINIO_PORT: this.config.get('MINIO_PORT', { infer: true }),
      MINIO_USE_SSL: this.config.get('MINIO_USE_SSL', { infer: true }),
      MINIO_CATALOG_BUCKET: this.config.get('MINIO_CATALOG_BUCKET', { infer: true }),
    };

    const photos: ProductPhoto[] = product.photos.map((photo) => ({
      id: photo.id,
      url: catalogObjectUrl(env, photo.minio_key),
      alt: photo.alt,
      position: photo.position,
    }));

    const collections: Collection[] = product.collections.map(({ collection }) => ({
      id: collection.id,
      name: collection.name,
      slug: collection.slug,
      active: collection.active,
      image_url: collection.image_url,
    }));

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
      description: product.description,
      variants,
      photos,
      collections,
      seo_title: product.seo_title,
      seo_description: product.seo_description,
      seo_image: product.seo_image,
    };
  }
}
