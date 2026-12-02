-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('percentage', 'fixed_amount');

-- CreateEnum
CREATE TYPE "DiscountScope" AS ENUM ('product', 'variant', 'category', 'collection');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('upcoming', 'active', 'ended');

-- CreateEnum
CREATE TYPE "CampaignTheme" AS ENUM ('default', 'black_friday', 'cyber_monday', 'hot_sale');

-- CreateEnum
CREATE TYPE "FlashOfferStatus" AS ENUM ('upcoming', 'active', 'sold_out', 'ended');

-- CreateTable
CREATE TABLE "Discount" (
    "id" TEXT NOT NULL,
    "type" "DiscountType" NOT NULL,
    "value" INTEGER NOT NULL,
    "scope" "DiscountScope" NOT NULL,
    "scope_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ,
    "campaign_id" TEXT,
    "non_combinable" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Discount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Coupon" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "type" "DiscountType" NOT NULL,
    "value" INTEGER NOT NULL,
    "min_amount" INTEGER,
    "max_uses" INTEGER,
    "max_uses_per_customer" INTEGER,
    "first_purchase_only" BOOLEAN NOT NULL DEFAULT false,
    "category_ids" UUID[],
    "starts_at" TIMESTAMPTZ NOT NULL,
    "expires_at" TIMESTAMPTZ,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "uses_count" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Coupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CouponUse" (
    "id" TEXT NOT NULL,
    "coupon_id" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CouponUse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "banner_image_url" TEXT,
    "banner_text" VARCHAR(200),
    "banner_href" TEXT,
    "theme" "CampaignTheme" NOT NULL DEFAULT 'default',
    "non_combinable" BOOLEAN NOT NULL DEFAULT false,
    "status" "CampaignStatus" NOT NULL DEFAULT 'upcoming',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FlashOffer" (
    "id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "discount_id" TEXT NOT NULL,
    "campaign_id" TEXT,
    "stock" INTEGER NOT NULL,
    "stock_sold" INTEGER NOT NULL DEFAULT 0,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "status" "FlashOfferStatus" NOT NULL DEFAULT 'upcoming',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FlashOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Installment" (
    "id" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "min_amount" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Installment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PromotionAuditLog" (
    "id" TEXT NOT NULL,
    "entity_type" VARCHAR(50) NOT NULL,
    "entity_id" UUID NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "diff" JSONB NOT NULL,
    "performed_by" UUID NOT NULL,
    "performed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PromotionAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Discount_scope_scope_id_idx" ON "Discount"("scope", "scope_id");

-- CreateIndex
CREATE INDEX "Discount_starts_at_ends_at_idx" ON "Discount"("starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "Discount_campaign_id_idx" ON "Discount"("campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "Coupon_code_key" ON "Coupon"("code");

-- CreateIndex
CREATE INDEX "Coupon_code_idx" ON "Coupon"("code");

-- CreateIndex
CREATE INDEX "Coupon_expires_at_idx" ON "Coupon"("expires_at");

-- CreateIndex
CREATE INDEX "Coupon_active_idx" ON "Coupon"("active");

-- CreateIndex
CREATE INDEX "CouponUse_coupon_id_customer_id_idx" ON "CouponUse"("coupon_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "Campaign_slug_key" ON "Campaign"("slug");

-- CreateIndex
CREATE INDEX "Campaign_slug_idx" ON "Campaign"("slug");

-- CreateIndex
CREATE INDEX "Campaign_status_idx" ON "Campaign"("status");

-- CreateIndex
CREATE INDEX "Campaign_starts_at_ends_at_idx" ON "Campaign"("starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "FlashOffer_product_id_idx" ON "FlashOffer"("product_id");

-- CreateIndex
CREATE INDEX "FlashOffer_status_starts_at_ends_at_idx" ON "FlashOffer"("status", "starts_at", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "Installment_count_key" ON "Installment"("count");

-- CreateIndex
CREATE INDEX "PromotionAuditLog_entity_type_entity_id_idx" ON "PromotionAuditLog"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "PromotionAuditLog_performed_at_idx" ON "PromotionAuditLog"("performed_at");

-- AddForeignKey
ALTER TABLE "Discount" ADD CONSTRAINT "Discount_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CouponUse" ADD CONSTRAINT "CouponUse_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "Coupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlashOffer" ADD CONSTRAINT "FlashOffer_discount_id_fkey" FOREIGN KEY ("discount_id") REFERENCES "Discount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FlashOffer" ADD CONSTRAINT "FlashOffer_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
