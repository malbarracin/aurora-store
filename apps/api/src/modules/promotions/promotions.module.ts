import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Environment } from '../../config/env';
import { InternalTokenGuard } from '../catalog/guards/internal-token.guard';
import { JwtAuthGuard } from '../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../catalog/guards/roles.guard';
import { DATE_PROVIDER, dateProviderFromEnv } from './clock';
import { PROMOTIONS_QUEUE } from './promotions.constants';
import { PromotionsMetricsService } from './metrics/promotions.metrics';
import { PromotionsCacheService } from './services/promotions-cache.service';
import { PricingService } from './services/pricing.service';
import { CartPricingService } from './services/cart-pricing.service';
import { CouponService } from './services/coupon.service';
import { CampaignService } from './services/campaign.service';
import { PricingController } from './controllers/pricing.controller';
import { CouponsController } from './controllers/coupons.controller';
import { CampaignsController } from './controllers/campaigns.controller';
import { MetricsController } from './controllers/metrics.controller';
import { AdminCampaignsController } from './controllers/admin-campaigns.controller';
import { AdminCouponsController } from './controllers/admin-coupons.controller';
import { AdminDiscountsController } from './controllers/admin-discounts.controller';
import { AdminFlashOffersController } from './controllers/admin-flash-offers.controller';
import { AdminImportController } from './controllers/admin-import.controller';
import { AdminPreviewController } from './controllers/admin-preview.controller';
import { InternalFlashController } from './controllers/internal-flash.controller';
import { AuditService } from './services/audit.service';
import { CampaignAdminService } from './services/campaign-admin.service';
import { CouponAdminService } from './services/coupon-admin.service';
import { CsvImportService } from './services/csv-import.service';
import { DiscountService } from './services/discount.service';
import { FlashOfferService } from './services/flash-offer.service';
import { InstallmentService } from './services/installment.service';
import { PricingInvalidationService } from './services/pricing-invalidation.service';
import { CampaignTransitionProcessor } from './workers/campaign-transition.processor';
import { CsvImportProcessor } from './workers/csv-import.processor';
import { EventsProcessor } from './workers/events.processor';
import { PriceHistoryProcessor } from './workers/price-history.processor';
import { PromotionsProcessor } from './workers/promotions.processor';

@Module({
  imports: [
    BullModule.registerQueue({
      name: PROMOTIONS_QUEUE,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    }),
    // Misma sesión que el resto de la gestión: los guards de administración verifican la cookie `access_token`.
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Environment, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
      }),
    }),
  ],
  controllers: [
    PricingController,
    CouponsController,
    CampaignsController,
    MetricsController,
    // Antes que AdminDiscountsController: `/admin/discounts/import` no tiene que caer en `/admin/discounts/:id`.
    AdminImportController,
    AdminDiscountsController,
    AdminCampaignsController,
    AdminCouponsController,
    AdminFlashOffersController,
    AdminPreviewController,
    InternalFlashController,
  ],
  providers: [
    { provide: DATE_PROVIDER, useFactory: () => dateProviderFromEnv() },
    PromotionsMetricsService,
    PromotionsCacheService,
    PricingService,
    CartPricingService,
    CouponService,
    CampaignService,
    InternalTokenGuard,
    JwtAuthGuard,
    RolesGuard,
    AuditService,
    PricingInvalidationService,
    DiscountService,
    CampaignAdminService,
    CouponAdminService,
    FlashOfferService,
    InstallmentService,
    CsvImportService,
    EventsProcessor,
    CampaignTransitionProcessor,
    CsvImportProcessor,
    PriceHistoryProcessor,
    PromotionsProcessor,
  ],
  exports: [
    DATE_PROVIDER,
    PromotionsMetricsService,
    PromotionsCacheService,
    PricingService,
    CartPricingService,
    CouponService,
    CampaignService,
    CsvImportService,
    InstallmentService,
    FlashOfferService,
  ],
})
export class PromotionsModule {}