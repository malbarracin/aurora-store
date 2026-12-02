import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PERCENTAGE_MAX_VALUE } from '@aurora/contracts/promotions';
import type { Coupon } from '@aurora/contracts/promotions';
import type { Coupon as CouponRow } from '@prisma/client';
import type { AuthUser } from '../../catalog/guards/jwt-auth.guard';
import { PrismaService } from '../../../prisma/prisma.service';
import type { CreateCouponDto } from '../dto/create-coupon.dto';
import type { UpdateCouponDto } from '../dto/update-coupon.dto';
import { actorId, assertWindow, domainError, invalidData, isUniqueViolation, toDateOrNull } from './admin-support';
import { AuditService } from './audit.service';

const UNPROCESSABLE = 422;

type CouponData = Pick<
  CouponRow,
  | 'code'
  | 'type'
  | 'value'
  | 'min_amount'
  | 'max_uses'
  | 'max_uses_per_customer'
  | 'first_purchase_only'
  | 'category_ids'
  | 'starts_at'
  | 'expires_at'
  | 'active'
>;

export function toCoupon(row: CouponRow): Coupon {
  return {
    id: row.id,
    code: row.code,
    // Un cupón solo se crea como porcentaje o monto fijo; las promociones por cantidad son descuentos.
    type: row.type === 'percentage' ? 'percentage' : 'fixed_amount',
    value: row.value,
    min_amount: row.min_amount,
    max_uses: row.max_uses,
    max_uses_per_customer: row.max_uses_per_customer,
    first_purchase_only: row.first_purchase_only,
    category_ids: row.category_ids,
    starts_at: row.starts_at.toISOString(),
    expires_at: row.expires_at?.toISOString() ?? null,
    active: row.active,
    uses_count: row.uses_count,
  };
}

function assertCouponRules(data: CouponData): void {
  if (data.type === 'percentage' && data.value > PERCENTAGE_MAX_VALUE) {
    throw invalidData([{ path: 'value', message: `tiene que estar entre 1 y ${PERCENTAGE_MAX_VALUE} (10000 = 100 %)` }]);
  }
  assertWindow(data.starts_at, data.expires_at, 'expires_at');
}

/** Alta y edición de cupones. No hay borrado: un cupón se da de baja con `active: false`. */
@Injectable()
export class CouponAdminService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async create(input: CreateCouponDto, user: AuthUser): Promise<Coupon> {
    const performedBy = actorId(user);
    const data: CouponData = {
      code: input.code,
      type: input.type,
      value: input.value,
      min_amount: input.min_amount ?? null,
      max_uses: input.max_uses ?? null,
      max_uses_per_customer: input.max_uses_per_customer ?? null,
      first_purchase_only: input.first_purchase_only ?? false,
      category_ids: [...new Set(input.category_ids ?? [])],
      starts_at: new Date(input.starts_at),
      expires_at: toDateOrNull(input.expires_at),
      active: true,
    };
    assertCouponRules(data);
    await this.assertCategoriesExist(data.category_ids);

    const created = await this.saveUnique(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.coupon.create({ data: { ...data, created_by: performedBy } });
        await this.audit.record(tx, {
          entity_type: 'coupon',
          entity_id: row.id,
          action: 'create',
          performed_by: performedBy,
          after: toCoupon(row),
        });
        return row;
      }),
    );
    return toCoupon(created);
  }

  async update(id: string, input: UpdateCouponDto, user: AuthUser): Promise<Coupon> {
    const performedBy = actorId(user);
    const current = await this.prisma.coupon.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Cupón no encontrado');

    const pick = <T>(value: T | undefined, fallback: T): T => (value === undefined ? fallback : value);
    const data: CouponData = {
      code: pick(input.code, current.code),
      type: pick(input.type, current.type),
      value: pick(input.value, current.value),
      min_amount: pick(input.min_amount, current.min_amount),
      max_uses: pick(input.max_uses, current.max_uses),
      max_uses_per_customer: pick(input.max_uses_per_customer, current.max_uses_per_customer),
      first_purchase_only: pick(input.first_purchase_only, current.first_purchase_only),
      category_ids: input.category_ids ? [...new Set(input.category_ids)] : current.category_ids,
      starts_at: input.starts_at ? new Date(input.starts_at) : current.starts_at,
      expires_at: input.expires_at === undefined ? current.expires_at : toDateOrNull(input.expires_at),
      active: pick(input.active, current.active),
    };
    assertCouponRules(data);
    if (input.category_ids) await this.assertCategoriesExist(data.category_ids);

    const updated = await this.saveUnique(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.coupon.update({ where: { id }, data });
        await this.audit.record(tx, {
          entity_type: 'coupon',
          entity_id: id,
          action: 'update',
          performed_by: performedBy,
          before: toCoupon(current),
          after: toCoupon(row),
        });
        return row;
      }),
    );
    return toCoupon(updated);
  }

  private async assertCategoriesExist(categoryIds: string[]): Promise<void> {
    if (categoryIds.length === 0) return;
    const found = await this.prisma.category.count({ where: { id: { in: categoryIds } } });
    if (found !== categoryIds.length) {
      throw domainError(UNPROCESSABLE, 'SCOPE_NOT_FOUND', 'Alguna de las categorías de category_ids no existe');
    }
  }

  private async saveUnique(save: () => Promise<CouponRow>): Promise<CouponRow> {
    try {
      return await save();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw domainError(UNPROCESSABLE, 'CODE_DUPLICATE', 'Ya existe un cupón con ese código');
      }
      throw error;
    }
  }
}
