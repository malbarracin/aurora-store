import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Environment } from '../../config/env';
import { CATALOG_QUEUE } from './catalog.constants';
import { AdminCatalogController } from './controllers/admin-catalog.controller';
import { AdminVariantsController } from './controllers/admin-variants.controller';
import { CatalogController } from './controllers/catalog.controller';
import { InternalStockController } from './controllers/internal-stock.controller';
import { ReadyController } from './controllers/ready.controller';
import { SearchController } from './controllers/search.controller';
import { InternalTokenGuard } from './guards/internal-token.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { AdminCatalogService } from './services/admin-catalog.service';
import { CatalogService } from './services/catalog.service';
import { MeilisearchIndexService } from './services/meilisearch-index.service';
import { MinioStorageService } from './services/minio-storage.service';
import { PricingClient } from './services/pricing.client';
import { SearchService } from './services/search.service';
import { StockService } from './services/stock.service';
import { EventsProcessor } from './workers/events.processor';
import { ExpirationProcessor } from './workers/expiration.processor';
import { IndexingProcessor } from './workers/indexing.processor';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'promotions' }),
    BullModule.registerQueue({
      name: CATALOG_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    }),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
      }),
    }),
  ],
  controllers: [
    CatalogController,
    SearchController,
    ReadyController,
    InternalStockController,
    AdminCatalogController,
    AdminVariantsController,
  ],
  providers: [
    InternalTokenGuard,
    JwtAuthGuard,
    RolesGuard,
    MeilisearchIndexService,
    CatalogService,
    SearchService,
    StockService,
    PricingClient,
    MinioStorageService,
    AdminCatalogService,
    EventsProcessor,
    ExpirationProcessor,
    IndexingProcessor,
  ],
  exports: [
    BullModule,
    InternalTokenGuard,
    JwtAuthGuard,
    RolesGuard,
    MeilisearchIndexService,
    CatalogService,
    SearchService,
    StockService,
    PricingClient,
    MinioStorageService,
    AdminCatalogService,
  ],
})
export class CatalogModule {}
