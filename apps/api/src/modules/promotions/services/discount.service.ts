import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PERCENTAGE_MAX_VALUE } from '@aurora/contracts/promotions';
import type { Discount } from '@aurora/contracts/promotions';
import type { Discount as DiscountRow } from '@prisma/client';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import type { CreateDiscountDto } from '../dto/create-discount.dto';
import type { UpdateDiscountDto } from '../dto/update-discount.dto';
import { actorId, assertWindow, domainError, invalidData, isCampaignRunning, toDateOrNull } from './admin-support';
import { AuditService } from './audit.service';
import { PricingInvalidationService, type ScopeRef } from './pricing-invalidation.service';

const UNPROCESSABLE = 422;

type DiscountData = Pick<
  DiscountRow,
  'type' | 'value' | 'scope' | 'scope_id' | 'starts_at' | 'ends_at' | 'campaign_id' | 'non_combinable'
>;

export function toDiscount(row: DiscountRow): Discount {
  return {
    id: row.id,
    type: row.type,
    value: row.value,
    scope: row.scope,
    scope_id: row.scope_id,
    starts_at: row.starts_at.toISOString(),
    ends_at: row.ends_at?.toISOString() ?? null,
    campaign_id: row.campaign_id,
    non_combinable: row.non_combinable,
  };
}

/** Reglas que cruzan campos: el valor depende del tipo y la vigencia tiene que cerrar después de abrir. */
export function assertDiscountRules(data: Pick<DiscountData, 'type' | 'value' | 'starts_at' | 'ends_at'>): void {
  if (data.type === 'percentage' && (data.value < 1 || data.value > PERCENTAGE_MAX_VALUE)) {
    throw invalidData([{ path: 'value', message: `tiene que estar entre 1 y ${PERCENTAGE_MAX_VALUE} (10000 = 100 %)` }]);
  }
  if (data.type === 'fixed_amount' && data.value < 1) {
    throw invalidData([{ path: 'value', message: 'debe ser mayor a 0' }]);
  }
  assertWindow(data.starts_at, data.ends_at);
}

@Injectable()
export class DiscountService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PricingInvalidationService) private readonly invalidation: PricingInvalidationService,
  ) {}

  async create(input: CreateDiscountDto, user: AuthUser): Promise<Discount> {
    const performedBy = actorId(user);
    const data: DiscountData = {
      type: input.type,
      value: input.value,
      scope: input.scope,
      scope_id: input.scope_id,
      starts_at: new Date(input.starts_at),
      ends_at: toDateOrNull(input.ends_at),
      campaign_id: input.campaign_id ?? null,
      non_combinable: input.non_combinable ?? false,
    };
    assertDiscountRules(data);
    await this.assertScopeExists(data);
    await this.assertCampaignExists(data.campaign_id);

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.discount.create({ data: { ...data, created_by: performedBy } });
      await this.audit.record(tx, {
        entity_type: 'discount',
        entity_id: row.id,
        action: 'create',
        performed_by: performedBy,
        after: toDiscount(row),
      });
      return row;
    });
    await this.invalidation.forScopes([created]);
    return toDiscount(created);
  }

  async update(id: string, input: UpdateDiscountDto, user: AuthUser): Promise<Discount> {
    const performedBy = actorId(user);
    const current = await this.findOrFail(id);
    const data: DiscountData = {
      type: input.type ?? current.type,
      value: input.value ?? current.value,
      scope: input.scope ?? current.scope,
      scope_id: input.scope_id ?? current.scope_id,
      starts_at: input.starts_at ? new Date(input.starts_at) : current.starts_at,
      ends_at: input.ends_at === undefined ? current.ends_at : toDateOrNull(input.ends_at),
      campaign_id: input.campaign_id === undefined ? current.campaign_id : input.campaign_id,
      non_combinable: input.non_combinable ?? current.non_combinable,
    };
    assertDiscountRules(data);
    if (data.scope !== current.scope || data.scope_id !== current.scope_id) await this.assertScopeExists(data);
    if (data.campaign_id !== current.campaign_id) await this.assertCampaignExists(data.campaign_id);

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.discount.update({ where: { id }, data });
      await this.audit.record(tx, {
        entity_type: 'discount',
        entity_id: id,
        action: 'update',
        performed_by: performedBy,
        before: toDiscount(current),
        after: toDiscount(row),
      });
      return row;
    });
    // El ámbito anterior también cambia de precio: deja de tener el descuento.
    await this.invalidation.forScopes(distinctScopes(current, updated));
    return toDiscount(updated);
  }

  async remove(id: string, user: AuthUser): Promise<void> {
    const performedBy = actorId(user);
    const current = await this.prisma.discount.findUnique({
      where: { id },
      include: { campaign: true, _count: { select: { flash_offers: true } } },
    });
    if (!current) throw new NotFoundException('Descuento no encontrado');
    if (current.campaign && isCampaignRunning(current.campaign, new Date())) {
      throw domainError(UNPROCESSABLE, 'CAMPAIGN_ACTIVE', 'El descuento es de una campaña activa: no se puede eliminar');
    }
    if (current._count.flash_offers > 0) {
      throw domainError(UNPROCESSABLE, 'DISCOUNT_IN_USE', 'El descuento tiene ofertas relámpago asociadas');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.discount.delete({ where: { id } });
      await this.audit.record(tx, {
        entity_type: 'discount',
        entity_id: id,
        action: 'delete',
        performed_by: performedBy,
        before: toDiscount(current),
      });
    });
    await this.invalidation.forScopes([current]);
  }

  private async findOrFail(id: string): Promise<DiscountRow> {
    const row = await this.prisma.discount.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Descuento no encontrado');
    return row;
  }

  private async assertScopeExists({ scope, scope_id }: ScopeRef): Promise<void> {
    const where = { where: { id: scope_id } };
    const lookups: Record<ScopeRef['scope'], () => Promise<number>> = {
      product: () => this.prisma.product.count(where),
      variant: () => this.prisma.variant.count(where),
      category: () => this.prisma.category.count(where),
      collection: () => this.prisma.collection.count(where),
    };
    if ((await lookups[scope]()) === 0) {
      throw domainError(UNPROCESSABLE, 'SCOPE_NOT_FOUND', `No existe ${scope} con ese scope_id`);
    }
  }

  private async assertCampaignExists(campaignId: string | null): Promise<void> {
    if (campaignId === null) return;
    if ((await this.prisma.campaign.count({ where: { id: campaignId } })) === 0) {
      throw domainError(UNPROCESSABLE, 'CAMPAIGN_NOT_FOUND', 'No existe una campaña con ese campaign_id');
    }
  }
}

function distinctScopes(...rows: ScopeRef[]): ScopeRef[] {
  const seen = new Map(rows.map((row) => [`${row.scope}:${row.scope_id}`, { scope: row.scope, scope_id: row.scope_id }]));
  return [...seen.values()];
}
