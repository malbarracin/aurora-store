import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ProductStatus } from '@prisma/client';
import { UnrecoverableError, type Job } from 'bullmq';
import type { Environment } from '../../../config/env';
import { PrismaService } from '../../../prisma/prisma.service';
import { CATALOG_JOBS, CATALOG_QUEUE, PRODUCTS_INDEX } from '../catalog.constants';
import type { ProductSearchDocument } from '../services/search.service';
import { MeilisearchIndexService } from '../services/meilisearch-index.service';
import { catalogObjectUrl } from '../services/minio-url';
import { EventsProcessor, type CatalogEventJobData } from './events.processor';
import { ExpirationProcessor } from './expiration.processor';

export type CatalogIndexJobData = {
  product_id: string;
};

/**
 * Worker BullMQ de la cola `catalog`.
 * Despacha por nombre de job: indexación Meilisearch, eventos de dominio y expiración de reservas.
 * `addDocuments` es upsert por `id` → reintentos no duplican documentos (CA-10.3).
 */
@Processor(CATALOG_QUEUE)
@Injectable()
export class IndexingProcessor extends WorkerHost {
  private readonly logger = new Logger(IndexingProcessor.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MeilisearchIndexService) private readonly meilisearch: MeilisearchIndexService,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
    @Inject(EventsProcessor) private readonly events: EventsProcessor,
    @Inject(ExpirationProcessor) private readonly expiration: ExpirationProcessor,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case CATALOG_JOBS.INDEX:
        await this.indexProduct(job as Job<CatalogIndexJobData>);
        return;
      case CATALOG_JOBS.EVENT:
        await this.events.handle(job as Job<CatalogEventJobData>);
        return;
      case CATALOG_JOBS.EXPIRE_RESERVATIONS:
        await this.expiration.handle(job);
        return;
      default:
        throw new UnrecoverableError(`Unknown catalog job: ${job.name}`);
    }
  }

  /** Indexa o elimina el producto en Meilisearch según su estado. */
  async indexProduct(job: Job<CatalogIndexJobData>): Promise<void> {
    const productId = job.data?.product_id;
    if (!productId || typeof productId !== 'string') {
      throw new UnrecoverableError('catalog.index requires product_id');
    }

    const attempt = job.attemptsMade + 1;
    this.logger.log({
      msg: 'catalog.index start',
      product_id: productId,
      jobId: job.id,
      attempt,
    });

    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        category: true,
        photos: { orderBy: { position: 'asc' }, take: 1 },
        variants: true,
      },
    });

    const index = this.meilisearch.getClient().index<ProductSearchDocument>(PRODUCTS_INDEX);

    if (!product || product.status !== ProductStatus.published) {
      // Idempotente: borrar un id inexistente no falla en Meilisearch.
      await index.deleteDocument(productId).waitTask();
      this.logger.log({
        msg: 'catalog.index deleted',
        product_id: productId,
        status: product?.status ?? 'missing',
        jobId: job.id,
        attempt,
      });
      return;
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
    const inStock = product.variants.some((v) => v.stock_on_hand - v.stock_reserved > 0);
    const cover = product.photos[0];

    const document: ProductSearchDocument = {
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
      in_stock: inStock,
      colors,
      sizes,
      cover_url: cover
        ? catalogObjectUrl(
            {
              MINIO_ENDPOINT: this.config.get('MINIO_ENDPOINT', { infer: true }),
              MINIO_PORT: this.config.get('MINIO_PORT', { infer: true }),
              MINIO_USE_SSL: this.config.get('MINIO_USE_SSL', { infer: true }),
              MINIO_CATALOG_BUCKET: this.config.get('MINIO_CATALOG_BUCKET', { infer: true }),
            },
            cover.minio_key,
          )
        : null,
      updated_at: product.updated_at.toISOString(),
    };

    // Upsert por primary key `id`: reintentos actualizan el mismo documento (sin duplicar).
    await index.addDocuments([document]).waitTask();

    this.logger.log({
      msg: 'catalog.index upserted',
      product_id: productId,
      jobId: job.id,
      attempt,
    });
  }
}
