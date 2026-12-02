import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { PROMOTIONS_JOBS, PROMOTIONS_QUEUE, productPricingCacheKey } from '../promotions.constants';
import { PromotionsCacheService } from '../services/promotions-cache.service';

@Processor(PROMOTIONS_QUEUE)
export class PriceHistoryProcessor extends WorkerHost {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PromotionsCacheService) private readonly cache: PromotionsCacheService,
  ) { super(); }

  async process(job: Job<{ event: string; product_id: string }>): Promise<void> {
    if (job.name !== PROMOTIONS_JOBS.CATALOG_EVENT) throw new UnrecoverableError(`Unknown promotions job: ${job.name}`);
    if (job.data.event !== 'product.updated') return;
    const product = await this.prisma.product.findUnique({
      where: { id: job.data.product_id },
      select: { id: true, price_list: true, variants: { select: { id: true } } },
    });
    if (!product) return;
    const latest = await this.prisma.priceListHistory.findFirst({
      where: { product_id: product.id, variant_id: null }, orderBy: { recorded_at: 'desc' },
    });
    if (!latest || latest.price_list !== product.price_list) {
      await this.prisma.priceListHistory.create({ data: { product_id: product.id, price_list: product.price_list } });
    }
    await Promise.all([null, ...product.variants.map((variant) => variant.id)]
      .map((variantId) => this.cache.del(productPricingCacheKey(product.id, variantId))));
  }
}
