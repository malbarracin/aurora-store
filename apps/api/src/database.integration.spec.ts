import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait } from 'testcontainers';
import { describe, expect, it } from 'vitest';

describe('PostgreSQL integration', () => {
  it('applies migrations and creates catalog and promotion tables', async () => {
    const container = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();
    const url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    try {
      execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
        cwd: process.cwd(),
        env: { ...process.env, DATABASE_URL: url },
        stdio: 'pipe',
      });
      const rows = await prisma.$queryRaw<Array<{ value: number }>>`SELECT 1 AS value`;
      expect(rows).toEqual([{ value: 1 }]);

      const applied = await prisma.$queryRaw<Array<{ migration_name: string }>>`
        SELECT migration_name
        FROM "_prisma_migrations"
        ORDER BY migration_name
      `;
      expect(applied.map((row) => row.migration_name)).toEqual([
        '20261201000000_init',
        '20261202140000_e3_catalog',
        '20261202_e4_promotions',
      ]);

      const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename <> '_prisma_migrations'
        ORDER BY tablename
      `;
      expect(tables.map((row) => row.tablename)).toEqual([
        'Campaign',
        'Category',
        'Collection',
        'Coupon',
        'CouponUse',
        'Discount',
        'FlashOffer',
        'Installment',
        'Product',
        'ProductCollection',
        'ProductPhoto',
        'PromotionAuditLog',
        'StockAdjustment',
        'StockReservation',
        'Variant',
      ]);

      const foreignKeys = await prisma.$queryRaw<Array<{ conname: string }>>`
        SELECT conname
        FROM pg_constraint
        WHERE contype = 'f'
        ORDER BY conname
      `;
      expect(foreignKeys.map((row) => row.conname)).toEqual([
        'CouponUse_coupon_id_fkey',
        'Discount_campaign_id_fkey',
        'FlashOffer_campaign_id_fkey',
        'FlashOffer_discount_id_fkey',
        'ProductCollection_collection_id_fkey',
        'ProductCollection_product_id_fkey',
        'ProductPhoto_product_id_fkey',
        'Product_category_id_fkey',
        'StockAdjustment_product_id_fkey',
        'StockAdjustment_variant_id_fkey',
        'StockReservation_variant_id_fkey',
        'Variant_product_id_fkey',
      ]);
      const enums = await prisma.$queryRaw<Array<{ typname: string }>>`
        SELECT typname FROM pg_type WHERE typtype = 'e' ORDER BY typname
      `;
      expect(enums.map((row) => row.typname)).toEqual(expect.arrayContaining([
        'DiscountType', 'DiscountScope', 'CampaignStatus', 'CampaignTheme', 'FlashOfferStatus',
      ]));
      const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
        SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
      `;
      expect(indexes.map((row) => row.indexname)).toEqual(expect.arrayContaining([
        'Discount_scope_scope_id_idx', 'Discount_starts_at_ends_at_idx', 'Discount_campaign_id_idx',
        'Coupon_code_idx', 'Coupon_expires_at_idx', 'Coupon_active_idx',
        'Campaign_slug_idx', 'Campaign_status_idx', 'Campaign_starts_at_ends_at_idx',
        'FlashOffer_product_id_idx', 'FlashOffer_status_starts_at_ends_at_idx',
      ]));
    } finally {
      await prisma.$disconnect();
      await container.stop();
    }
  });
});
