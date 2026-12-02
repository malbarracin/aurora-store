import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const prismaCli = require.resolve('prisma/build/index.js');

describe('accounts migration on a clean PostgreSQL', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let url: string;

  const runPrisma = (...args: string[]) =>
    execFileSync(process.execPath, [prismaCli, ...args], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    }).toString();

  const createAccount = (email: string) =>
    prisma.account.create({
      data: { firstName: 'Ana', lastName: 'Paz', email, acceptedTermsAt: new Date() },
    });

  beforeAll(async () => {
    container = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();
    url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    runPrisma('migrate', 'deploy');
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  it('creates the five account tables', async () => {
    const rows = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`;
    expect(rows.map((row) => row.tablename)).toEqual([
      'Account',
      'Address',
      'OneTimeToken',
      'Preference',
      'RefreshToken',
    ]);
  });

  it('creates the OneTimeTokenType enum with its three values', async () => {
    const rows = await prisma.$queryRaw<Array<{ enumlabel: string }>>`
      SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'OneTimeTokenType' ORDER BY e.enumsortorder`;
    expect(rows.map((row) => row.enumlabel)).toEqual([
      'EMAIL_VERIFICATION',
      'PASSWORD_RESET',
      'EMAIL_CHANGE',
    ]);
  });

  it('creates every index and unique key of the specification', async () => {
    const rows = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY indexname`;
    expect(rows.map((row) => row.indexname).sort()).toEqual(
      [
        'Account_email_key',
        'Account_googleId_key',
        'Account_pkey',
        'Address_accountId_idx',
        'Address_pkey',
        'OneTimeToken_accountId_idx',
        'OneTimeToken_pkey',
        'OneTimeToken_tokenHash_idx',
        'OneTimeToken_tokenHash_key',
        'Preference_pkey',
        'RefreshToken_accountId_idx',
        'RefreshToken_pkey',
        'RefreshToken_sessionId_key',
        'RefreshToken_tokenHash_idx',
        'RefreshToken_tokenHash_key',
      ].sort(),
    );
  });

  it('leaves no difference between the migrated database and the Prisma schema', () => {
    // --exit-code makes Prisma exit with 2 (and execFileSync throw) when there is drift.
    const output = runPrisma(
      'migrate',
      'diff',
      '--from-config-datasource',
      '--to-schema',
      'prisma/schema.prisma',
      '--exit-code',
    );
    expect(output).toMatch(/No difference detected/);
  });

  it('applies column defaults', async () => {
    const account = await createAccount('defaults@example.com');
    expect(account).toMatchObject({ isEmailVerified: false, isActive: true, passwordHash: null });
    const address = await prisma.address.create({
      data: {
        accountId: account.id,
        street: 'Av. Corrientes',
        number: '1234',
        city: 'CABA',
        province: 'Buenos Aires',
        postalCode: '1043',
      },
    });
    expect(address).toMatchObject({ country: 'AR', isDefault: false });
    const preference = await prisma.preference.create({ data: { accountId: account.id } });
    expect(preference).toMatchObject({ newsletter: false, defaultSize: null });
  });

  it('rejects a repeated email, google id or token hash', async () => {
    const account = await createAccount('unique@example.com');
    await expect(createAccount('unique@example.com')).rejects.toMatchObject({ code: 'P2002' });

    await prisma.account.update({ where: { id: account.id }, data: { googleId: 'g-1' } });
    await expect(
      prisma.account.create({
        data: {
          firstName: 'Bea',
          lastName: 'Sol',
          email: 'other@example.com',
          googleId: 'g-1',
          acceptedTermsAt: new Date(),
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const refresh = { accountId: account.id, tokenHash: 'same-hash', expiresAt: new Date() };
    await prisma.refreshToken.create({ data: refresh });
    await expect(prisma.refreshToken.create({ data: refresh })).rejects.toMatchObject({
      code: 'P2002',
    });

    const oneTime = { ...refresh, type: 'EMAIL_VERIFICATION' as const };
    await prisma.oneTimeToken.create({ data: oneTime });
    await expect(prisma.oneTimeToken.create({ data: oneTime })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('rejects rows that point to an account that does not exist', async () => {
    await expect(
      prisma.refreshToken.create({
        data: { accountId: 'missing', tokenHash: 'orphan', expiresAt: new Date() },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('rejects values longer than the column allows', async () => {
    const account = await createAccount('long@example.com');
    await expect(
      prisma.address.create({
        data: {
          accountId: account.id,
          street: 'Calle',
          number: '1',
          city: 'CABA',
          province: 'Buenos Aires',
          postalCode: '10430',
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.account.update({ where: { id: account.id }, data: { firstName: 'a'.repeat(61) } }),
    ).rejects.toThrow();
  });

  it('deletes tokens, addresses and preferences together with their account', async () => {
    const account = await createAccount('cascade@example.com');
    const accountId = account.id;
    const expiresAt = new Date();
    await prisma.refreshToken.create({ data: { accountId, tokenHash: 'cascade-r', expiresAt } });
    await prisma.oneTimeToken.create({
      data: { accountId, tokenHash: 'cascade-o', type: 'PASSWORD_RESET', expiresAt },
    });
    await prisma.address.create({
      data: {
        accountId,
        street: 'Calle',
        number: '1',
        city: 'CABA',
        province: 'Buenos Aires',
        postalCode: '1043',
      },
    });
    await prisma.preference.create({ data: { accountId, newsletter: true } });

    await prisma.account.delete({ where: { id: accountId } });

    expect(await prisma.refreshToken.count({ where: { accountId } })).toBe(0);
    expect(await prisma.oneTimeToken.count({ where: { accountId } })).toBe(0);
    expect(await prisma.address.count({ where: { accountId } })).toBe(0);
    expect(await prisma.preference.count({ where: { accountId } })).toBe(0);
  });
});
