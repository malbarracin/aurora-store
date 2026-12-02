import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PROMOTIONS_QUEUE } from './promotions.constants';
import { PromotionsCacheService } from './services/promotions-cache.service';
import { PriceHistoryProcessor } from './workers/price-history.processor';

@Module({
  imports: [BullModule.registerQueue({ name: PROMOTIONS_QUEUE })],
  providers: [PromotionsCacheService, PriceHistoryProcessor],
  exports: [PromotionsCacheService],
})
export class PromotionsModule {}
