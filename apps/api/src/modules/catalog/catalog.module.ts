import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CATALOG_QUEUE } from './catalog.constants';
import { CatalogController } from './controllers/catalog.controller';
import { InternalStockController } from './controllers/internal-stock.controller';
import { ReadyController } from './controllers/ready.controller';
import { SearchController } from './controllers/search.controller';
import { InternalTokenGuard } from './guards/internal-token.guard';
import { CatalogService } from './services/catalog.service';
import { MeilisearchIndexService } from './services/meilisearch-index.service';
import { PricingClient } from './services/pricing.client';
import { SearchService } from './services/search.service';
import { StockService } from './services/stock.service';

@Module({
  imports: [
    BullModule.registerQueue({
      name: CATALOG_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    }),
  ],
  controllers: [ReadyController, InternalStockController, CatalogController, SearchController],
  providers: [
    InternalTokenGuard,
    MeilisearchIndexService,
    PricingClient,
    CatalogService,
    SearchService,
    StockService,
  ],
  exports: [
    BullModule,
    InternalTokenGuard,
    MeilisearchIndexService,
    CatalogService,
    PricingClient,
    SearchService,
    StockService,
  ],
})
export class CatalogModule {}
