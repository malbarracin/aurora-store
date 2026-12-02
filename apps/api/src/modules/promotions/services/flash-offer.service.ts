import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { AdminFlashOffer } from '@aurora/contracts/promotions';
import type { FlashOffer as FlashOfferRow } from '@prisma/client';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import type { CreateFlashOfferDto } from '../dto/create-flash-offer.dto';
import type { UpdateFlashOfferDto } from '../dto/update-flash-offer.dto';
import { actorId, assertWindow, domainError } from './admin-support';
import { AuditService } from './audit.service';
import { PricingInvalidationService } from './pricing-invalidation.service';

const UNPROCESSABLE = 422;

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

/** Alta y edición de ofertas relámpago: un descuento con unidades contadas y una ventana corta. */
@Injectable()
export class FlashOfferService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PricingInvalidationService) private readonly invalidation: PricingInvalidationService,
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
