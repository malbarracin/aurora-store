ALTER TYPE "DiscountType" ADD VALUE IF NOT EXISTS 'quantity_3x2';
ALTER TYPE "DiscountType" ADD VALUE IF NOT EXISTS 'quantity_2nd_half';

CREATE TABLE "PriceListHistory" (
    "id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "variant_id" UUID,
    "price_list" INTEGER NOT NULL,
    "recorded_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PriceListHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PriceListHistory_product_id_recorded_at_idx" ON "PriceListHistory"("product_id", "recorded_at");
CREATE INDEX "PriceListHistory_variant_id_recorded_at_idx" ON "PriceListHistory"("variant_id", "recorded_at");
