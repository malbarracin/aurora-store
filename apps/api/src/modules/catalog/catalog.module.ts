import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CATALOG_QUEUE } from './catalog.constants';
import { InternalStockController } from './controllers/internal-stock.controller';
import { ReadyController } from './controllers/ready.controller';
import { InternalTokenGuard } from './guards/internal-token.guard';
import { MeilisearchIndexService } from './services/meilisearch-index.service';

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
  controllers: [ReadyController, InternalStockController],
  providers: [InternalTokenGuard, MeilisearchIndexService],
  exports: [BullModule, InternalTokenGuard, MeilisearchIndexService],
})
export class CatalogModule {}
