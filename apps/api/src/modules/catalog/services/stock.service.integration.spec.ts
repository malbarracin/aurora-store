import { execFileSync } from 'node:child_process';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, ReservationStatus } from '@prisma/client';
import type { Queue } from 'bullmq';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { StockService } from './stock.service';

type Httpish = { status: number; body?: unknown };

async function asHttp(fn: () => Promise<unknown>): Promise<Httpish> {
  try {
    const body = await fn();
    return { status: 200, body };
  } catch (error) {
    if (error instanceof ConflictException) {
      return { status: 409 };
    }
    if (error instanceof NotFoundException) {
      return { status: 404 };
    }
    throw error;
  }
}

describe('StockService internal reservations (integration)', () => {
  let container: StartedTestContainer;
  let prisma: PrismaClient;
  let service: StockService;
  let queueAdd: ReturnType<typeof vi.fn>;
  let categoryId: string;
  let productId: string;

  beforeAll(async () => {
    container = await new GenericContainer('postgres:17.4-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
      .start();

    const url = `postgresql://test:test@${container.getHost()}:${container.getMappedPort(5432)}/test`;
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

    execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  }, 120_000);

  afterAll(async () => {
    await prisma.$disconnect();
    await container.stop();
  });

  beforeEach(async () => {
    await prisma.stockReservation.deleteMany();
    await prisma.stockAdjustment.deleteMany();
    await prisma.productPhoto.deleteMany();
    await prisma.variant.deleteMany();
    await prisma.productCollection.deleteMany();
    await prisma.product.deleteMany();
    await prisma.collection.deleteMany();
    await prisma.category.deleteMany();

    const category = await prisma.category.create({
      data: { name: 'Mujer', slug: 'mujer' },
    });
    categoryId = category.id;

    const product = await prisma.product.create({
      data: {
        name: 'Zapatilla',
        slug: 'zapatilla-stock',
        price_list: 100_000,
        status: 'published',
        category_id: categoryId,
      },
    });
    productId = product.id;

    queueAdd = vi.fn().mockResolvedValue({ id: 'job-1' });
    const queue = { add: queueAdd } as unknown as Queue;
    service = new StockService(prisma as never, queue);
  });

  async function createVariant(stockOnHand: number, stockReserved = 0) {
    return prisma.variant.create({
      data: {
        product_id: productId,
        sku: `SKU-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        color: 'negro',
        size: '38',
        stock_on_hand: stockOnHand,
        stock_reserved: stockReserved,
      },
    });
  }

  it('CA-9.1 two concurrent reserves of the last unit: exactly one 200 and one 409', async () => {
    const variant = await createVariant(1, 0);
    const payload = { variant_id: variant.id, quantity: 1, order_id: 'ord-a' };

    const [a, b] = await Promise.all([
      asHttp(() => service.reserve({ ...payload, order_id: 'ord-1' })),
      asHttp(() => service.reserve({ ...payload, order_id: 'ord-2' })),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);

    const updated = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(updated.stock_reserved).toBe(1);
    expect(updated.stock_on_hand - updated.stock_reserved).toBe(0);

    const pending = await prisma.stockReservation.count({
      where: { variant_id: variant.id, status: ReservationStatus.pending },
    });
    expect(pending).toBe(1);
  });

  it('CA-9.2 pending → confirm: stock_reserved down, status=confirmed', async () => {
    const variant = await createVariant(5, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 2,
      order_id: 'ord-confirm',
    });

    const mid = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(mid.stock_reserved).toBe(2);

    const result = await service.confirm(reserved.reservation_id);
    expect(result).toEqual({ ok: true });

    const after = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(after.stock_reserved).toBe(0);
    expect(after.stock_on_hand).toBe(3);

    const reservation = await prisma.stockReservation.findUniqueOrThrow({
      where: { id: reserved.reservation_id },
    });
    expect(reservation.status).toBe(ReservationStatus.confirmed);
  });

  it('CA-9.3 pending → release: units returned; stock.back_in_stock when 0 → >0', async () => {
    const variant = await createVariant(1, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-release',
    });

    queueAdd.mockClear();

    const result = await service.release(reserved.reservation_id);
    expect(result).toEqual({ ok: true });

    const after = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(after.stock_reserved).toBe(0);
    expect(after.stock_on_hand).toBe(1);

    const reservation = await prisma.stockReservation.findUniqueOrThrow({
      where: { id: reserved.reservation_id },
    });
    expect(reservation.status).toBe(ReservationStatus.released);

    const events = queueAdd.mock.calls.map((call) => call[1] as { event: string });
    expect(events.some((e) => e.event === 'stock.changed')).toBe(true);
    expect(events.some((e) => e.event === 'stock.back_in_stock')).toBe(true);
  });

  it('CA-9.4 expire TTL: status=expired, stock_reserved down, stock.changed emitted', async () => {
    const variant = await createVariant(2, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-expire',
    });

    await prisma.stockReservation.update({
      where: { id: reserved.reservation_id },
      data: { expires_at: new Date(Date.now() - 1_000) },
    });

    queueAdd.mockClear();
    const count = await service.expirePendingReservations(new Date());
    expect(count).toBe(1);

    const after = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(after.stock_reserved).toBe(0);

    const reservation = await prisma.stockReservation.findUniqueOrThrow({
      where: { id: reserved.reservation_id },
    });
    expect(reservation.status).toBe(ReservationStatus.expired);

    const events = queueAdd.mock.calls.map((call) => call[1] as { event: string });
    expect(events.some((e) => e.event === 'stock.changed')).toBe(true);
  });

  it('CA-TASK-9 #6 confirming an expired reservation returns 409', async () => {
    const variant = await createVariant(2, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-expired-confirm',
    });

    await prisma.stockReservation.update({
      where: { id: reserved.reservation_id },
      data: { expires_at: new Date(Date.now() - 1_000) },
    });

    const response = await asHttp(() => service.confirm(reserved.reservation_id));
    expect(response.status).toBe(409);
  });

  it('reserve with insufficient stock returns 409 and does not change stock_reserved', async () => {
    const variant = await createVariant(1, 0);
    const response = await asHttp(() =>
      service.reserve({ variant_id: variant.id, quantity: 2, order_id: 'ord-short' }),
    );
    expect(response.status).toBe(409);

    const after = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(after.stock_reserved).toBe(0);
    expect(await prisma.stockReservation.count({ where: { variant_id: variant.id } })).toBe(0);
  });

  it('reserve of unknown variant returns 404', async () => {
    const response = await asHttp(() =>
      service.reserve({
        variant_id: '11111111-1111-1111-1111-111111111111',
        quantity: 1,
        order_id: 'ord-missing',
      }),
    );
    expect(response.status).toBe(404);
  });

  it('confirm of unknown reservation returns 404', async () => {
    const response = await asHttp(() =>
      service.confirm('11111111-1111-1111-1111-111111111111'),
    );
    expect(response.status).toBe(404);
  });

  it('release of unknown reservation returns 404', async () => {
    const response = await asHttp(() =>
      service.release('11111111-1111-1111-1111-111111111111'),
    );
    expect(response.status).toBe(404);
  });

  it('expire when available was 0 emits stock.back_in_stock (RN-15)', async () => {
    const variant = await createVariant(1, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-expire-back',
    });

    await prisma.stockReservation.update({
      where: { id: reserved.reservation_id },
      data: { expires_at: new Date(Date.now() - 1_000) },
    });

    queueAdd.mockClear();
    const count = await service.expirePendingReservations(new Date());
    expect(count).toBe(1);

    const events = queueAdd.mock.calls.map((call) => call[1] as { event: string });
    expect(events.some((e) => e.event === 'stock.changed')).toBe(true);
    expect(events.some((e) => e.event === 'stock.back_in_stock')).toBe(true);
  });

  it('confirm of already confirmed reservation returns 409', async () => {
    const variant = await createVariant(3, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-double-confirm',
    });
    await service.confirm(reserved.reservation_id);

    const response = await asHttp(() => service.confirm(reserved.reservation_id));
    expect(response.status).toBe(409);
  });

  it('release of non-pending reservation returns 409', async () => {
    const variant = await createVariant(2, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-release-twice',
    });
    await service.release(reserved.reservation_id);

    const response = await asHttp(() => service.release(reserved.reservation_id));
    expect(response.status).toBe(409);
  });

  it('release when available was already >0 does not emit stock.back_in_stock', async () => {
    const variant = await createVariant(3, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-release-partial',
    });

    queueAdd.mockClear();
    await service.release(reserved.reservation_id);

    const events = queueAdd.mock.calls.map((call) => call[1] as { event: string });
    expect(events.some((e) => e.event === 'stock.changed')).toBe(true);
    expect(events.some((e) => e.event === 'stock.back_in_stock')).toBe(false);
  });

  it('reserve sets expires_at ~15 minutes ahead (RN-5)', async () => {
    const variant = await createVariant(2, 0);
    const before = Date.now();
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-ttl',
    });
    const expiresAt = Date.parse(reserved.expires_at);
    const delta = expiresAt - before;
    expect(delta).toBeGreaterThanOrEqual(14 * 60 * 1000);
    expect(delta).toBeLessThanOrEqual(16 * 60 * 1000);
  });

  it('release and expire race on same pending reservation: one effect, stock_reserved >= 0', async () => {
    const variant = await createVariant(1, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-race-release-expire',
    });

    await prisma.stockReservation.update({
      where: { id: reserved.reservation_id },
      data: { expires_at: new Date(Date.now() - 1_000) },
    });

    const [releaseResult, expireCount] = await Promise.all([
      asHttp(() => service.release(reserved.reservation_id)),
      service.expirePendingReservations(new Date()),
    ]);

    const after = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(after.stock_reserved).toBeGreaterThanOrEqual(0);
    expect(after.stock_reserved).toBe(0);
    expect(after.stock_on_hand).toBe(1);

    const reservation = await prisma.stockReservation.findUniqueOrThrow({
      where: { id: reserved.reservation_id },
    });
    expect([ReservationStatus.released, ReservationStatus.expired]).toContain(reservation.status);

    const releaseWon = releaseResult.status === 200;
    const expireWon = expireCount === 1;
    expect(Number(releaseWon) + Number(expireWon)).toBe(1);
    if (releaseWon) {
      expect(reservation.status).toBe(ReservationStatus.released);
    } else {
      expect(reservation.status).toBe(ReservationStatus.expired);
    }
  });

  it('confirm and release race on same pending reservation: one terminal status, stock_reserved >= 0', async () => {
    const variant = await createVariant(2, 0);
    const reserved = await service.reserve({
      variant_id: variant.id,
      quantity: 1,
      order_id: 'ord-race-confirm-release',
    });

    const [confirmResult, releaseResult] = await Promise.all([
      asHttp(() => service.confirm(reserved.reservation_id)),
      asHttp(() => service.release(reserved.reservation_id)),
    ]);

    const statuses = [confirmResult.status, releaseResult.status].sort();
    expect(statuses).toEqual([200, 409]);

    const after = await prisma.variant.findUniqueOrThrow({ where: { id: variant.id } });
    expect(after.stock_reserved).toBeGreaterThanOrEqual(0);
    expect(after.stock_reserved).toBe(0);

    const reservation = await prisma.stockReservation.findUniqueOrThrow({
      where: { id: reserved.reservation_id },
    });
    expect([ReservationStatus.confirmed, ReservationStatus.released]).toContain(reservation.status);

    if (reservation.status === ReservationStatus.confirmed) {
      expect(after.stock_on_hand).toBe(1);
      expect(confirmResult.status).toBe(200);
    } else {
      expect(after.stock_on_hand).toBe(2);
      expect(releaseResult.status).toBe(200);
    }
  });
});
