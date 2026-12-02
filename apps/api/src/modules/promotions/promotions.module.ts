import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DATE_PROVIDER, systemDateProvider } from './clock';
import { PROMOTIONS_QUEUE } from './promotions.constants';
import { PromotionsCacheService } from './services/promotions-cache.service';
import { PriceHistoryProcessor } from './workers/price-history.processor';
import { PricingService } from './services/pricing.service';
import { CartPricingService } from './services/cart-pricing.service';
import { CouponService } from './services/coupon.service';
import { CampaignService } from './services/campaign.service';
import { PricingController } from './controllers/pricing.controller';
import { CouponsController } from './controllers/coupons.controller';
import { CampaignsController } from './controllers/campaigns.controller';

@Module({
  imports: [BullModule.registerQueue({ name: PROMOTIONS_QUEUE })],
  controllers: [PricingController, CouponsController, CampaignsController],
  providers: [
    { provide: DATE_PROVIDER, useValue: systemDateProvider },
    PromotionsCacheService,
    PriceHistoryProcessor,
    PricingService,
    CartPricingService,
    CouponService,
    CampaignService,
  ],
  exports: [DATE_PROVIDER, PromotionsCacheService, PricingService, CartPricingService, CouponService, CampaignService],
})
export class PromotionsModule {}
