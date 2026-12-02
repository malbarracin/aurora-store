import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Environment } from '../../config/env';
import { JwtAuthGuard } from '../catalog/guards/jwt-auth.guard';
import { RolesGuard } from '../catalog/guards/roles.guard';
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
import { AdminCampaignsController } from './controllers/admin-campaigns.controller';
import { AdminCouponsController } from './controllers/admin-coupons.controller';
import { AdminDiscountsController } from './controllers/admin-discounts.controller';
import { AdminFlashOffersController } from './controllers/admin-flash-offers.controller';
import { AdminImportController } from './controllers/admin-import.controller';
import { AdminPreviewController } from './controllers/admin-preview.controller';
import { AuditService } from './services/audit.service';
import { CampaignAdminService } from './services/campaign-admin.service';
import { CouponAdminService } from './services/coupon-admin.service';
import { CsvImportService } from './services/csv-import.service';
import { DiscountService } from './services/discount.service';
import { FlashOfferService } from './services/flash-offer.service';
import { InstallmentService } from './services/installment.service';
import { PricingInvalidationService } from './services/pricing-invalidation.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: PROMOTIONS_QUEUE }),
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
    // Antes que AdminDiscountsController: `/admin/discounts/import` no tiene que caer en `/admin/discounts/:id`.
    AdminImportController,
    AdminDiscountsController,
    AdminCampaignsController,
    AdminCouponsController,
    AdminFlashOffersController,
    AdminPreviewController,
  ],
  providers: [
    { provide: DATE_PROVIDER, useValue: systemDateProvider },
    PromotionsCacheService,
    PriceHistoryProcessor,
    PricingService,
    CartPricingService,
    CouponService,
    CampaignService,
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
  ],
  exports: [
    DATE_PROVIDER,
    PromotionsCacheService,
    PricingService,
    CartPricingService,
    CouponService,
    CampaignService,
    CsvImportService,
    InstallmentService,
  ],
})
export class PromotionsModule {}
