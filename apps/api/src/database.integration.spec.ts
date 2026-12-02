import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait } from 'testcontainers';
import { describe, expect, it } from 'vitest';

const catalogTables = [
  'Category',
  'Collection',
  'Product',
  'ProductCollection',
  'ProductPhoto',
  'StockAdjustment',
  'StockReservation',
  'Variant',
] as const;

const promotionTables = [
  'Campaign',
  'Coupon',
  'CouponUse',
  'Discount',
  'FlashOffer',
  'Installment',
  'PromotionAuditLog',
  'PriceListHistory',
] as const;

describe('PostgreSQL integration', () => {
  it('CA-TASK-28#4 migration SQL does not alter catalog tables', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'prisma/migrations/20261202_e4_promotions/migration.sql'),
      'utf8',
    );
    for (const table of catalogTables) {
      expect(sql).not.toMatch(new RegExp(`ALTER TABLE\\s+"${table}"`, 'i'));
      expect(sql).not.toMatch(new RegExp(`DROP TABLE\\s+"${table}"`, 'i'));
      expect(sql).not.toMatch(new RegExp(`CREATE TABLE\\s+"${table}"`, 'i'));
    }
  });

  it('CA-TASK-28#1#2#3 migrate deploy creates promotion tables, enums and indexes on a clean database', async () => {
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
        '20261202_e4_promotions_price_history',
      ]);

      const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename <> '_prisma_migrations'
        ORDER BY tablename
      `;
      expect(tables.map((row) => row.tablename)).toEqual(
        [...catalogTables, ...promotionTables].sort((a, b) => a.localeCompare(b)),
      );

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
      expect(enums.map((row) => row.typname)).toEqual(
        expect.arrayContaining([
          'DiscountType',
          'DiscountScope',
          'CampaignStatus',
          'CampaignTheme',
          'FlashOfferStatus',
        ]),
      );
      const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
        SELECT indexname FROM pg_indexes WHERE schemaname = 'public'
      `;
      expect(indexes.map((row) => row.indexname)).toEqual(
        expect.arrayContaining([
          'Discount_scope_scope_id_idx',
          'Discount_starts_at_ends_at_idx',
          'Discount_campaign_id_idx',
          'Coupon_code_idx',
          'Coupon_expires_at_idx',
          'Coupon_active_idx',
          'Campaign_slug_idx',
          'Campaign_status_idx',
          'Campaign_starts_at_ends_at_idx',
          'FlashOffer_product_id_idx',
          'FlashOffer_status_starts_at_ends_at_idx',
        ]),
      );

      const productColumns = await prisma.$queryRaw<Array<{ column_name: string }>>`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'Product'
        ORDER BY column_name
      `;
      expect(productColumns.map((row) => row.column_name)).toEqual([
        'category_id',
        'created_at',
        'description',
        'featured',
        'id',
        'name',
        'price_list',
        'seo_description',
        'seo_image',
        'seo_title',
        'slug',
        'status',
        'updated_at',
      ]);
    } finally {
      await prisma.$disconnect();
      await container.stop();
    }
  }, 120_000);
});
