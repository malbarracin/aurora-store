import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait } from 'testcontainers';
import { describe, expect, it } from 'vitest';

describe('PostgreSQL integration', () => {
  it('CA-4.3 / CA-TASK-3 #1 #2 #4 applies migrations and creates catalog tables only', async () => {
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
      ]);

      const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
        SELECT tablename
        FROM pg_tables
        WHERE schemaname = 'public'
          AND tablename <> '_prisma_migrations'
        ORDER BY tablename
      `;
      expect(tables.map((row) => row.tablename)).toEqual([
        'Category',
        'Collection',
        'Product',
        'ProductCollection',
        'ProductPhoto',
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
        'ProductCollection_collection_id_fkey',
        'ProductCollection_product_id_fkey',
        'ProductPhoto_product_id_fkey',
        'Product_category_id_fkey',
        'StockAdjustment_product_id_fkey',
        'StockAdjustment_variant_id_fkey',
        'StockReservation_variant_id_fkey',
        'Variant_product_id_fkey',
      ]);
    } finally {
      await prisma.$disconnect();
      await container.stop();
    }
  });
});
