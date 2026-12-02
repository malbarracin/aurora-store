import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ReservationStatus } from '@prisma/client';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { CATALOG_JOBS, CATALOG_QUEUE } from '../catalog.constants';
import type { ReserveStockDto } from '../dto/reserve-stock.dto';

/** TTL de una reserva pending (RN-5): 15 minutos. */
export const STOCK_RESERVATION_TTL_MS = 15 * 60 * 1000;

type LockedVariantRow = {
  id: string;
  product_id: string;
  stock_on_hand: number;
  stock_reserved: number;
};

export type StockReserveResult = {
  reservation_id: string;
  expires_at: string;
};

export type StockOkResult = { ok: true };

type CatalogDomainEvent =
  | {
      event: 'stock.changed';
      variant_id: string;
      product_id: string;
      stock_available: number;
      updated_at: string;
    }
  | {
      event: 'stock.back_in_stock';
      variant_id: string;
      product_id: string;
      updated_at: string;
    };

@Injectable()
export class StockService {
  private readonly logger = new Logger(StockService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @InjectQueue(CATALOG_QUEUE) private readonly catalogQueue: Queue,
  ) {}

  /**
   * Reserva unidades con SELECT FOR UPDATE. TTL 15 min.
   * Lanza ConflictException (409) si no hay stock suficiente.
   */
  async reserve(dto: ReserveStockDto): Promise<StockReserveResult> {
    const expiresAt = new Date(Date.now() + STOCK_RESERVATION_TTL_MS);
    const events: CatalogDomainEvent[] = [];

    const reservation = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedVariantRow[]>`
        SELECT id, product_id, stock_on_hand, stock_reserved
        FROM "Variant"
        WHERE id = ${dto.variant_id}
        FOR UPDATE
      `;
      const variant = rows[0];
      if (!variant) {
        throw new NotFoundException('Variante no encontrada');
      }

      const available = Number(variant.stock_on_hand) - Number(variant.stock_reserved);
      if (available < dto.quantity) {
        throw new ConflictException('Stock insuficiente para la variante solicitada');
      }

      const updated = await tx.variant.update({
        where: { id: variant.id },
        data: { stock_reserved: { increment: dto.quantity } },
      });

      const created = await tx.stockReservation.create({
        data: {
          variant_id: variant.id,
          quantity: dto.quantity,
          order_id: dto.order_id,
          status: ReservationStatus.pending,
          expires_at: expiresAt,
        },
      });

      events.push(
        stockChangedEvent(variant.product_id, variant.id, updated.stock_on_hand - updated.stock_reserved),
      );

      return created;
    });

    await this.publishEvents(events);

    this.logger.log({
      reservation_id: reservation.id,
      variant_id: reservation.variant_id,
      quantity: reservation.quantity,
      msg: 'stock reserved',
    });

    return {
      reservation_id: reservation.id,
      expires_at: reservation.expires_at.toISOString(),
    };
  }

  /**
   * Consolida la reserva: baja stock_on_hand y stock_reserved; status=confirmed.
   */
  async confirm(reservationId: string): Promise<StockOkResult> {
    const events: CatalogDomainEvent[] = [];

    await this.prisma.$transaction(async (tx) => {
      const reservation = await tx.stockReservation.findUnique({ where: { id: reservationId } });
      if (!reservation) {
        throw new NotFoundException('Reserva no encontrada');
      }

      if (reservation.status !== ReservationStatus.pending || reservation.expires_at.getTime() <= Date.now()) {
        throw new ConflictException('La reserva no está pendiente o ya expiró');
      }

      const rows = await tx.$queryRaw<LockedVariantRow[]>`
        SELECT id, product_id, stock_on_hand, stock_reserved
        FROM "Variant"
        WHERE id = ${reservation.variant_id}
        FOR UPDATE
      `;
      const variant = rows[0];
      if (!variant) {
        throw new NotFoundException('Variante no encontrada');
      }

      if (Number(variant.stock_reserved) < reservation.quantity) {
        throw new ConflictException('Stock reservado inconsistente');
      }

      const updated = await tx.variant.update({
        where: { id: variant.id },
        data: {
          stock_on_hand: { decrement: reservation.quantity },
          stock_reserved: { decrement: reservation.quantity },
        },
      });

      await tx.stockReservation.update({
        where: { id: reservation.id },
        data: { status: ReservationStatus.confirmed },
      });

      events.push(
        stockChangedEvent(variant.product_id, variant.id, updated.stock_on_hand - updated.stock_reserved),
      );
    });

    await this.publishEvents(events);
    this.logger.log({ reservation_id: reservationId, msg: 'stock reservation confirmed' });
    return { ok: true };
  }

  /**
   * Libera unidades reservadas. Emite stock.back_in_stock si el disponible pasa de 0 a >0.
   */
  async release(reservationId: string): Promise<StockOkResult> {
    const events: CatalogDomainEvent[] = [];

    await this.prisma.$transaction(async (tx) => {
      const reservation = await tx.stockReservation.findUnique({ where: { id: reservationId } });
      if (!reservation) {
        throw new NotFoundException('Reserva no encontrada');
      }
      if (reservation.status !== ReservationStatus.pending) {
        throw new ConflictException('La reserva no está pendiente');
      }

      const rows = await tx.$queryRaw<LockedVariantRow[]>`
        SELECT id, product_id, stock_on_hand, stock_reserved
        FROM "Variant"
        WHERE id = ${reservation.variant_id}
        FOR UPDATE
      `;
      const variant = rows[0];
      if (!variant) {
        throw new NotFoundException('Variante no encontrada');
      }

      const availableBefore = Number(variant.stock_on_hand) - Number(variant.stock_reserved);

      const updated = await tx.variant.update({
        where: { id: variant.id },
        data: { stock_reserved: { decrement: reservation.quantity } },
      });

      await tx.stockReservation.update({
        where: { id: reservation.id },
        data: { status: ReservationStatus.released },
      });

      const availableAfter = updated.stock_on_hand - updated.stock_reserved;
      events.push(stockChangedEvent(variant.product_id, variant.id, availableAfter));
      if (availableBefore === 0 && availableAfter > 0) {
        events.push(backInStockEvent(variant.product_id, variant.id));
      }
    });

    await this.publishEvents(events);
    this.logger.log({ reservation_id: reservationId, msg: 'stock reservation released' });
    return { ok: true };
  }

  /**
   * Expira reservas pending con TTL vencido (lo usa el worker `catalog.expire-reservations`).
   * Emite stock.changed; y stock.back_in_stock si el disponible pasa de 0 a >0.
   */
  async expirePendingReservations(now: Date = new Date()): Promise<number> {
    const expiredIds = await this.prisma.stockReservation.findMany({
      where: {
        status: ReservationStatus.pending,
        expires_at: { lte: now },
      },
      select: { id: true },
    });

    let count = 0;
    for (const { id } of expiredIds) {
      const didExpire = await this.expireOne(id);
      if (didExpire) {
        count += 1;
      }
    }
    return count;
  }

  private async expireOne(reservationId: string): Promise<boolean> {
    const events: CatalogDomainEvent[] = [];

    const didExpire = await this.prisma.$transaction(async (tx) => {
      const reservation = await tx.stockReservation.findUnique({ where: { id: reservationId } });
      if (!reservation || reservation.status !== ReservationStatus.pending) {
        return false;
      }
      if (reservation.expires_at.getTime() > Date.now()) {
        return false;
      }

      const rows = await tx.$queryRaw<LockedVariantRow[]>`
        SELECT id, product_id, stock_on_hand, stock_reserved
        FROM "Variant"
        WHERE id = ${reservation.variant_id}
        FOR UPDATE
      `;
      const variant = rows[0];
      if (!variant) {
        return false;
      }

      const availableBefore = Number(variant.stock_on_hand) - Number(variant.stock_reserved);

      const updated = await tx.variant.update({
        where: { id: variant.id },
        data: { stock_reserved: { decrement: reservation.quantity } },
      });

      await tx.stockReservation.update({
        where: { id: reservation.id },
        data: { status: ReservationStatus.expired },
      });

      const availableAfter = updated.stock_on_hand - updated.stock_reserved;
      events.push(stockChangedEvent(variant.product_id, variant.id, availableAfter));
      if (availableBefore === 0 && availableAfter > 0) {
        events.push(backInStockEvent(variant.product_id, variant.id));
      }

      this.logger.log({
        reservation_id: reservation.id,
        variant_id: variant.id,
        msg: 'stock reservation expired',
      });
      return true;
    });

    if (didExpire) {
      await this.publishEvents(events);
    }
    return didExpire;
  }

  private async publishEvents(events: CatalogDomainEvent[]): Promise<void> {
    for (const payload of events) {
      await this.catalogQueue.add(CATALOG_JOBS.EVENT, payload);
    }
  }
}

function stockChangedEvent(
  productId: string,
  variantId: string,
  stockAvailable: number,
): CatalogDomainEvent {
  return {
    event: 'stock.changed',
    variant_id: variantId,
    product_id: productId,
    stock_available: stockAvailable,
    updated_at: new Date().toISOString(),
  };
}

function backInStockEvent(productId: string, variantId: string): CatalogDomainEvent {
  return {
    event: 'stock.back_in_stock',
    variant_id: variantId,
    product_id: productId,
    updated_at: new Date().toISOString(),
  };
}
