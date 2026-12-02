import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, Wait } from 'testcontainers';
import { describe, expect, it } from 'vitest';

describe('PostgreSQL integration', () => {
  it('CA-4.3 applies migrations and connects Prisma to PostgreSQL', async () => {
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
    } finally {
      await prisma.$disconnect();
      await container.stop();
    }
  });
});
