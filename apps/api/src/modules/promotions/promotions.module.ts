import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PROMOTIONS_QUEUE } from './promotions.constants';
import { PromotionsCacheService } from './services/promotions-cache.service';
import { PriceHistoryProcessor } from './workers/price-history.processor';
import { PricingService } from './services/pricing.service';
import { CartPricingService } from './services/cart-pricing.service';
import { PricingController } from './controllers/pricing.controller';

@Module({
  imports: [BullModule.registerQueue({ name: PROMOTIONS_QUEUE })],
  controllers: [PricingController],
  providers: [PromotionsCacheService, PriceHistoryProcessor, PricingService, CartPricingService],
  exports: [PromotionsCacheService, PricingService, CartPricingService],
})
export class PromotionsModule {}
