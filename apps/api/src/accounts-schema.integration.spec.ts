import { execFileSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('Accounts schema on PostgreSQL', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let sequence = 0;

  const createAccount = (data: { email?: string; googleId?: string } = {}) => {
    sequence += 1;
    return prisma.account.create({
      data: {
        firstName: 'Ana',
        lastName: 'Pérez',
        email: data.email ?? `ana${sequence}@example.com`,
        googleId: data.googleId,
        acceptedTermsAt: new Date(),
      },
    });
  };
  const inOneHour = () => new Date(Date.now() + 3_600_000);
  const addressData = { street: 'Calle', number: '12', city: 'Rosario', province: 'Santa Fe', postalCode: '2000' };

  beforeAll(async () => {
    container = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();
    const url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await container?.stop();
  });

  it('creates the five tables and the one-time token enum', async () => {
    const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'`;
    expect(tables.map((row) => row.tablename)).toEqual(
      expect.arrayContaining(['Account', 'RefreshToken', 'OneTimeToken', 'Address', 'Preference']),
    );
    const labels = await prisma.$queryRaw<Array<{ enumlabel: string }>>`
      SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'OneTimeTokenType' ORDER BY e.enumsortorder`;
    expect(labels.map((row) => row.enumlabel)).toEqual(['EMAIL_VERIFICATION', 'PASSWORD_RESET', 'EMAIL_CHANGE']);
  });

  it('creates every index the schema declares', async () => {
    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`;
    expect(indexes.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        'Account_email_key',
        'Account_googleId_key',
        'RefreshToken_tokenHash_key',
        'RefreshToken_accountId_idx',
        'RefreshToken_tokenHash_idx',
        'OneTimeToken_tokenHash_key',
        'OneTimeToken_accountId_idx',
        'OneTimeToken_tokenHash_idx',
        'Address_accountId_idx',
      ]),
    );
  });

  it('applies the account defaults', async () => {
    const account = await createAccount();
    expect(account).toMatchObject({
      isEmailVerified: false,
      isActive: true,
      passwordHash: null,
      googleId: null,
      dni: null,
      phone: null,
      birthDate: null,
    });
    expect(account.id).toBeTruthy();
    expect(account.createdAt).toBeInstanceOf(Date);
    expect(account.updatedAt).toBeInstanceOf(Date);
  });

  it('RN-1 rejects a second account with the same email', async () => {
    const account = await createAccount();
    await expect(createAccount({ email: account.email })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('keeps googleId unique but lets several accounts have none', async () => {
    await createAccount({ googleId: 'google-1' });
    await expect(createAccount({ googleId: 'google-1' })).rejects.toMatchObject({ code: 'P2002' });
    await createAccount();
    await expect(createAccount()).resolves.toMatchObject({ googleId: null });
  });

  it('requires the terms acceptance date', async () => {
    await expect(
      prisma.$executeRaw`INSERT INTO "Account" ("id", "firstName", "lastName", "email", "updatedAt")
        VALUES ('no-terms', 'Ana', 'Pérez', 'no-terms@example.com', now())`,
    ).rejects.toThrow();
  });

  it('rejects values longer than the column allows', async () => {
    const account = await createAccount();
    await expect(
      prisma.account.update({ where: { id: account.id }, data: { firstName: 'a'.repeat(61) } }),
    ).rejects.toThrow();
    await expect(
      prisma.account.update({ where: { id: account.id }, data: { dni: '123456789' } }),
    ).rejects.toThrow();
    await expect(
      prisma.address.create({ data: { ...addressData, accountId: account.id, postalCode: '20000' } }),
    ).rejects.toThrow();
  });

  it('keeps token hashes unique for refresh and one-time tokens', async () => {
    const account = await createAccount();
    await prisma.refreshToken.create({ data: { accountId: account.id, tokenHash: 'refresh-1', expiresAt: inOneHour() } });
    await expect(
      prisma.refreshToken.create({ data: { accountId: account.id, tokenHash: 'refresh-1', expiresAt: inOneHour() } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await prisma.oneTimeToken.create({
      data: { accountId: account.id, tokenHash: 'once-1', type: 'EMAIL_VERIFICATION', expiresAt: inOneHour() },
    });
    await expect(
      prisma.oneTimeToken.create({
        data: { accountId: account.id, tokenHash: 'once-1', type: 'PASSWORD_RESET', expiresAt: inOneHour() },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('stores tokens as active and unused by default', async () => {
    const account = await createAccount();
    const refresh = await prisma.refreshToken.create({
      data: { accountId: account.id, tokenHash: 'refresh-default', expiresAt: inOneHour() },
    });
    expect(refresh).toMatchObject({ revokedAt: null, userAgent: null });
    const once = await prisma.oneTimeToken.create({
      data: {
        accountId: account.id,
        tokenHash: 'once-default',
        type: 'EMAIL_CHANGE',
        newEmail: 'nueva@example.com',
        expiresAt: inOneHour(),
      },
    });
    expect(once).toMatchObject({ usedAt: null, newEmail: 'nueva@example.com', type: 'EMAIL_CHANGE' });
  });

  it('rejects a one-time token type outside the enum', async () => {
    const account = await createAccount();
    await expect(
      prisma.$executeRaw`INSERT INTO "OneTimeToken" ("id", "accountId", "tokenHash", "type", "expiresAt")
        VALUES ('bad-type', ${account.id}, 'bad-type', 'MAGIC_LINK', now())`,
    ).rejects.toThrow();
  });

  it('rejects tokens, addresses and preferences of an account that does not exist', async () => {
    await expect(
      prisma.refreshToken.create({ data: { accountId: 'missing', tokenHash: 'orphan-r', expiresAt: inOneHour() } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(
      prisma.oneTimeToken.create({
        data: { accountId: 'missing', tokenHash: 'orphan-o', type: 'PASSWORD_RESET', expiresAt: inOneHour() },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await expect(prisma.address.create({ data: { ...addressData, accountId: 'missing' } })).rejects.toMatchObject({
      code: 'P2003',
    });
    await expect(prisma.preference.create({ data: { accountId: 'missing' } })).rejects.toMatchObject({ code: 'P2003' });
  });

  it('applies the address and preference defaults and allows one preference per account', async () => {
    const account = await createAccount();
    const address = await prisma.address.create({ data: { ...addressData, accountId: account.id } });
    expect(address).toMatchObject({ country: 'AR', isDefault: false, label: null, floor: null, apartment: null });
    const preference = await prisma.preference.create({ data: { accountId: account.id } });
    expect(preference).toEqual({ accountId: account.id, newsletter: false, defaultSize: null });
    await expect(prisma.preference.create({ data: { accountId: account.id } })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('removes tokens, addresses and preferences when the account row is deleted', async () => {
    const account = await createAccount();
    const other = await createAccount();
    for (const owner of [account, other]) {
      await prisma.refreshToken.create({
        data: { accountId: owner.id, tokenHash: `cascade-r-${owner.id}`, expiresAt: inOneHour() },
      });
      await prisma.oneTimeToken.create({
        data: { accountId: owner.id, tokenHash: `cascade-o-${owner.id}`, type: 'PASSWORD_RESET', expiresAt: inOneHour() },
      });
      await prisma.address.create({ data: { ...addressData, accountId: owner.id } });
      await prisma.preference.create({ data: { accountId: owner.id } });
    }

    await prisma.account.delete({ where: { id: account.id } });

    const count = async (accountId: string) => [
      await prisma.refreshToken.count({ where: { accountId } }),
      await prisma.oneTimeToken.count({ where: { accountId } }),
      await prisma.address.count({ where: { accountId } }),
      await prisma.preference.count({ where: { accountId } }),
    ];
    expect(await count(account.id)).toEqual([0, 0, 0, 0]);
    expect(await count(other.id)).toEqual([1, 1, 1, 1]);
  });
});
