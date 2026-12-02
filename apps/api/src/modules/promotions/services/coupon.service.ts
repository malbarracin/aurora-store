import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { CouponValidateRequest, CouponValidation } from '@aurora/contracts/promotions';
import type { Coupon } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { DATE_PROVIDER, type DateProvider } from '../clock';
import { PromotionsMetricsService } from '../metrics/promotions.metrics';
import { CartPricingService } from './cart-pricing.service';
import { directDiscountAmount, isDirectDiscount } from './pricing-rules';

type Rejection = Extract<CouponValidation, { valid: false }>;
type RejectionReason = Rejection['reason'];

export interface CouponValidationOptions {
  /**
   * Informa `EXPIRED` para un cupón vencido. Solo para quien ya puede ver los cupones (gestión, checkout):
   * en las rutas públicas un vencido responde `NOT_FOUND`, igual que uno que no existe.
   */
  revealExpired?: boolean;
}

/** Motivos que puede devolver el cálculo del carrito para un cupón que no aplica. */
const CART_REASONS: readonly RejectionReason[] = ['MAX_USES_REACHED', 'NOT_COMBINABLE', 'NO_ELIGIBLE_ITEMS', 'BELOW_MINIMUM'];

@Injectable()
export class CouponService {
  private readonly logger = new Logger(CouponService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CartPricingService) private readonly cart: CartPricingService,
    @Inject(DATE_PROVIDER) private readonly clock: DateProvider,
    @Optional() @Inject(PromotionsMetricsService) private readonly metrics?: PromotionsMetricsService,
  ) {}

  async validate(request: CouponValidateRequest, options: CouponValidationOptions = {}): Promise<CouponValidation> {
    const now = this.clock.now();
    const coupon = await this.prisma.coupon.findUnique({ where: { code: normalizeCouponCode(request.code) } });
    const result = await this.evaluate(coupon, request, now, options);
    // Ni el código ni el cliente van al log.
    this.logger.debug({ msg: 'Cupón validado', valid: result.valid, reason: result.valid ? null : result.reason });
    this.metrics?.recordCouponValidation(result.valid);
    return result;
  }

  private async evaluate(
    coupon: Coupon | null,
    request: CouponValidateRequest,
    now: Date,
    options: CouponValidationOptions,
  ): Promise<CouponValidation> {
    if (!coupon || !isDirectDiscount(coupon.type)) return rejected('NOT_FOUND');
    const unavailable =
      availabilityRejection(coupon, now, options.revealExpired === true) ??
      (request.customer_id ? await this.customerRejection(coupon, request.customer_id) : null);
    if (unavailable) return rejected(unavailable);

    if (request.items) return this.validateAgainstCart(coupon, request.items, now);

    if (coupon.min_amount !== null && request.subtotal < coupon.min_amount) {
      return rejected('BELOW_MINIMUM', coupon.min_amount - request.subtotal);
    }
    return accepted(coupon, directDiscountAmount(request.subtotal, coupon.type, coupon.value));
  }

  private async customerRejection(coupon: Coupon, customerId: string): Promise<RejectionReason | null> {
    if (coupon.max_uses_per_customer !== null) {
      const uses = await this.prisma.couponUse.count({ where: { coupon_id: coupon.id, customer_id: customerId } });
      if (uses >= coupon.max_uses_per_customer) return 'CUSTOMER_MAX_USES_REACHED';
    }
    if (coupon.first_purchase_only && (await this.hasPurchaseHistory(customerId))) return 'FIRST_PURCHASE_ONLY';
    return null;
  }

  /**
   * Todavía no hay pedidos en este backend: la única huella de una compra anterior que tiene este módulo
   * es un cupón usado. Cuando exista el módulo de pedidos, la consulta va contra sus pedidos pagados.
   */
  private async hasPurchaseHistory(customerId: string): Promise<boolean> {
    return (await this.prisma.couponUse.count({ where: { customer_id: customerId } })) > 0;
  }

  /** Con los ítems, el carrito decide si el cupón es combinable, si hay ítems de sus categorías y cuánto descuenta. */
  private async validateAgainstCart(
    coupon: Coupon,
    items: NonNullable<CouponValidateRequest['items']>,
    now: Date,
  ): Promise<CouponValidation> {
    const { coupon: outcome } = await this.cart.priceCart({ items, coupon_code: coupon.code }, { at: now });
    if (outcome?.applied) return accepted(coupon, outcome.discount_amount ?? 0);
    const reason = CART_REASONS.find((known) => known === outcome?.reason) ?? 'NOT_FOUND';
    return rejected(reason, outcome?.missing_amount);
  }
}

/** Los códigos se guardan en mayúsculas: la búsqueda no distingue mayúsculas de minúsculas. */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

function availabilityRejection(coupon: Coupon, now: Date, revealExpired: boolean): RejectionReason | null {
  if (!coupon.active || coupon.starts_at > now) return 'NOT_FOUND';
  if (coupon.expires_at !== null && coupon.expires_at <= now) return revealExpired ? 'EXPIRED' : 'NOT_FOUND';
  if (coupon.max_uses !== null && coupon.uses_count >= coupon.max_uses) return 'MAX_USES_REACHED';
  return null;
}

function rejected(reason: RejectionReason, missingAmount?: number): Rejection {
  return { valid: false, reason, ...(missingAmount === undefined ? {} : { missing_amount: missingAmount }) };
}

function accepted(coupon: Coupon, amount: number): CouponValidation {
  if (!isDirectDiscount(coupon.type)) return rejected('NOT_FOUND');
  return { valid: true, discount_type: coupon.type, discount_value: coupon.value, discount_amount: amount };
}
