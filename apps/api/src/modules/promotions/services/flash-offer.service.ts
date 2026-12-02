import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { AdminFlashOffer, DecrementFlashStockRequest, DecrementFlashStockResponse } from '@aurora/contracts/promotions';
import type { FlashOffer as FlashOfferRow, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import type { CreateFlashOfferDto } from '../dto/create-flash-offer.dto';
import type { UpdateFlashOfferDto } from '../dto/update-flash-offer.dto';
import { PromotionsMetricsService } from '../metrics/promotions.metrics';
import { PROMOTIONS_JOBS, PROMOTIONS_QUEUE } from '../promotions.constants';
import type { FlashOfferSoldOutEvent } from '../workers/events.processor';
import { actorId, assertWindow, domainError } from './admin-support';
import { AuditService } from './audit.service';
import { PricingInvalidationService } from './pricing-invalidation.service';

const UNPROCESSABLE = 422;
const CONFLICT = 409;

type TxClient = Prisma.TransactionClient;

type LockedFlashOfferRow = {
  id: string;
  product_id: string;
  variant_id: string | null;
  stock: number;
  stock_sold: number;
  status: string;
};

export function toAdminFlashOffer(row: FlashOfferRow): AdminFlashOffer {
  return {
    id: row.id,
    product_id: row.product_id,
    variant_id: row.variant_id,
    discount_id: row.discount_id,
    campaign_id: row.campaign_id,
    stock: row.stock,
    stock_sold: row.stock_sold,
    starts_at: row.starts_at.toISOString(),
    ends_at: row.ends_at.toISOString(),
    status: row.status,
  };
}

/** Alta, edición y descuento atómico de stock de ofertas relámpago. */
@Injectable()
export class FlashOfferService {
  private readonly logger = new Logger(FlashOfferService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PricingInvalidationService) private readonly invalidation: PricingInvalidationService,
    @InjectQueue(PROMOTIONS_QUEUE) private readonly queue: Queue,
    @Optional() @Inject(PromotionsMetricsService) private readonly metrics?: PromotionsMetricsService,
  ) {}

  async create(input: CreateFlashOfferDto, user: AuthUser): Promise<AdminFlashOffer> {
    const performedBy = actorId(user);
    const startsAt = new Date(input.starts_at);
    const endsAt = new Date(input.ends_at);
    const variantId = input.variant_id ?? null;
    assertWindow(startsAt, endsAt);
    await this.assertProductExists(input.product_id, variantId);
    const campaignId = await this.usableDiscountCampaign(input.discount_id, endsAt);

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.flashOffer.create({
        data: {
          product_id: input.product_id,
          variant_id: variantId,
          discount_id: input.discount_id,
          campaign_id: campaignId,
          stock: input.stock,
          starts_at: startsAt,
          ends_at: endsAt,
          created_by: performedBy,
        },
      });
      await this.audit.record(tx, {
        entity_type: 'flash_offer',
        entity_id: row.id,
        action: 'create',
        performed_by: performedBy,
        after: toAdminFlashOffer(row),
      });
      return row;
    });
    await this.invalidation.forProducts([created.product_id]);
    return toAdminFlashOffer(created);
  }

  async update(id: string, input: UpdateFlashOfferDto, user: AuthUser): Promise<AdminFlashOffer> {
    const performedBy = actorId(user);
    const current = await this.prisma.flashOffer.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Oferta relámpago no encontrada');
    // El estado lo mueve un proceso cada minuto: una oferta que ya empezó tampoco se edita aunque siga "upcoming".
    if (current.status !== 'upcoming' || current.starts_at <= new Date()) {
      throw domainError(UNPROCESSABLE, 'CANNOT_EDIT_ACTIVE', 'Solo se puede editar una oferta relámpago que todavía no empezó');
    }

    const startsAt = input.starts_at ? new Date(input.starts_at) : current.starts_at;
    const endsAt = input.ends_at ? new Date(input.ends_at) : current.ends_at;
    const discountId = input.discount_id ?? current.discount_id;
    assertWindow(startsAt, endsAt);
    const campaignId =
      discountId === current.discount_id ? current.campaign_id : await this.usableDiscountCampaign(discountId, endsAt);

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.flashOffer.update({
        where: { id },
        data: {
          discount_id: discountId,
          campaign_id: campaignId,
          stock: input.stock ?? current.stock,
          starts_at: startsAt,
          ends_at: endsAt,
        },
      });
      await this.audit.record(tx, {
        entity_type: 'flash_offer',
        entity_id: id,
        action: 'update',
        performed_by: performedBy,
        before: toAdminFlashOffer(current),
        after: toAdminFlashOffer(row),
      });
      return row;
    });
    await this.invalidation.forProducts([updated.product_id]);
    return toAdminFlashOffer(updated);
  }

  /**
   * Descuenta stock al confirmar un pago (E6). Atómico con `SELECT FOR UPDATE`.
   * CA-5.2: la última unidad encola `flash_offer.sold_out`; si no alcanza → 409.
   */
  async decrementStock(input: DecrementFlashStockRequest): Promise<DecrementFlashStockResponse> {
    const result = await this.prisma.$transaction(async (tx) => {
      const offer = await this.lockFlashOffer(tx, input.flash_offer_id);
      if (!offer) throw new NotFoundException('Oferta relámpago no encontrada');

      const stock = Number(offer.stock);
      const stockSold = Number(offer.stock_sold);
      if (stockSold + input.quantity > stock || offer.status === 'sold_out' || offer.status === 'ended') {
        throw domainError(CONFLICT, 'FLASH_OFFER_SOLD_OUT', 'El stock de la oferta relámpago se agotó');
      }

      const nextSold = stockSold + input.quantity;
      const soldOut = nextSold >= stock;
      await tx.flashOffer.update({
        where: { id: offer.id },
        data: {
          stock_sold: nextSold,
          ...(soldOut ? { status: 'sold_out' as const } : {}),
        },
      });

      const soldOutEvent: FlashOfferSoldOutEvent | null = soldOut
        ? {
            event: 'flash_offer.sold_out',
            flash_offer_id: offer.id,
            product_id: offer.product_id,
            variant_id: offer.variant_id,
            sold_out_at: new Date().toISOString(),
          }
        : null;

      return {
        productId: offer.product_id,
        stockRemaining: stock - nextSold,
        soldOutEvent,
      };
    });

    await this.invalidation.forProducts([result.productId]);
    this.metrics?.setFlashStockRemaining(input.flash_offer_id, result.stockRemaining);
    if (result.soldOutEvent) {
      await this.queue.add(PROMOTIONS_JOBS.EVENT, result.soldOutEvent);
      this.logger.log({
        msg: 'flash offer sold out',
        flash_offer_id: result.soldOutEvent.flash_offer_id,
        product_id: result.soldOutEvent.product_id,
        order_id: input.order_id,
      });
    } else {
      this.logger.log({
        msg: 'flash offer stock decremented',
        flash_offer_id: input.flash_offer_id,
        quantity: input.quantity,
        stock_remaining: result.stockRemaining,
        order_id: input.order_id,
      });
    }

    return { stock_remaining: result.stockRemaining };
  }

  private async lockFlashOffer(tx: TxClient, flashOfferId: string): Promise<LockedFlashOfferRow | null> {
    const rows = await tx.$queryRaw<LockedFlashOfferRow[]>`
      SELECT id, product_id, variant_id, stock, stock_sold, status
      FROM "FlashOffer"
      WHERE id = ${flashOfferId}
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  private async assertProductExists(productId: string, variantId: string | null): Promise<void> {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { variants: { where: { id: variantId ?? undefined }, select: { id: true }, take: 1 } },
    });
    if (!product || (variantId !== null && product.variants.length === 0)) {
      throw domainError(UNPROCESSABLE, 'PRODUCT_NOT_FOUND', 'El producto o la variante de la oferta no existe');
    }
  }

  /** El descuento tiene que ser directo y seguir vigente cuando termine la oferta. Devuelve su campaña. */
  private async usableDiscountCampaign(discountId: string, offerEndsAt: Date): Promise<string | null> {
    const discount = await this.prisma.discount.findUnique({ where: { id: discountId } });
    const isDirect = discount?.type === 'percentage' || discount?.type === 'fixed_amount';
    if (!discount || !isDirect || (discount.ends_at !== null && discount.ends_at < offerEndsAt)) {
      throw domainError(UNPROCESSABLE, 'DISCOUNT_INACTIVE', 'El descuento no existe o no está vigente durante la oferta');
    }
    return discount.campaign_id;
  }
}
