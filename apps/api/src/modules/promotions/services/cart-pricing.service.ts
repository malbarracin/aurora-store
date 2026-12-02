import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CartPricing, PricingCartRequest, ProductPricing } from '@aurora/contracts/promotions';
import type { Coupon } from '@prisma/client';
import type { Environment } from '../../../config/env';
import { PrismaService } from '../../../prisma/prisma.service';
import { activeDiscountsWhere, discountInclude, type DiscountWithRelations } from './discount-query';
import {
  bestQuantityPromotion,
  directDiscountAmount,
  installmentsFor,
  isDirectDiscount,
  isNonCombinable,
  rankDirectDiscounts,
  type PricingTarget,
} from './pricing-rules';
import { PricingService, type PricingOptions } from './pricing.service';

type CartItem = PricingCartRequest['items'][number];
type CartLine = CartPricing['line_items'][number];
type CouponResult = NonNullable<CartPricing['coupon']>;

interface PricedLine {
  line: CartLine;
  category_id: string;
  /** Algún descuento o promoción aplicado a la línea no admite cupones. */
  non_combinable: boolean;
}

const PROMOTION_LABELS = {
  quantity_3x2: { type: '3x2', label: '3x2' },
  quantity_2nd_half: { type: '2nd_half', label: '2° al 50 %' },
} as const;

export const EMPTY_CART_ERROR = { code: 'EMPTY_CART', message: 'El carrito no puede estar vacío' } as const;

@Injectable()
export class CartPricingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(ConfigService) private readonly config: ConfigService<Environment, true>,
  ) {}

  async priceCart(request: PricingCartRequest, options: PricingOptions = {}): Promise<CartPricing> {
    if (request.items.length === 0) throw new BadRequestException(EMPTY_CART_ERROR);
    const now = options.at ?? new Date();

    const targets = await this.loadTargets(request.items);
    const [priced, discounts, coupon, installments] = await Promise.all([
      this.pricing.priceProducts(request.items, options),
      this.prisma.discount.findMany({ where: activeDiscountsWhere([...targets.values()], now), include: discountInclude }),
      request.coupon_code ? this.prisma.coupon.findUnique({ where: { code: request.coupon_code } }) : null,
      this.prisma.installment.findMany({ orderBy: { count: 'asc' }, select: { count: true, min_amount: true } }),
    ]);

    const lines = request.items.map((item, index) => {
      const price = priced.items[index];
      const target = targets.get(item);
      if (!price || price.error || !target) {
        throw new BadRequestException({
          message: 'Producto o variante inexistente',
          details: { product_id: item.product_id, variant_id: item.variant_id ?? null },
        });
      }
      return priceLine(item, price, target, discounts, now);
    });

    // RN-15: el umbral de envío y el mínimo del cupón miran el subtotal antes del cupón.
    const subtotal = lines.reduce((sum, { line }) => sum + line.price_line, 0);
    const couponResult = request.coupon_code ? evaluateCoupon(request.coupon_code, coupon, lines, subtotal, now) : null;
    const shipping = this.shippingFor(subtotal);
    const total = subtotal - (couponResult?.discount_amount ?? 0) + shipping.amount;

    return {
      line_items: lines.map(({ line }) => line),
      subtotal,
      discounts: lines.flatMap(({ line }) => line.discounts),
      promotions: lines.flatMap(({ line }) => line.promotions),
      coupon: couponResult,
      shipping,
      total,
      installments: installmentsFor(installments, total),
    };
  }

  private async loadTargets(items: CartItem[]): Promise<Map<CartItem, PricingTarget>> {
    const products = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(items.map((item) => item.product_id))] }, status: 'published' },
      select: { id: true, category_id: true, collections: { select: { collection_id: true } } },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    const targets = new Map<CartItem, PricingTarget>();
    for (const item of items) {
      const product = byId.get(item.product_id);
      if (!product) continue;
      targets.set(item, {
        product_id: product.id,
        variant_id: item.variant_id ?? null,
        category_id: product.category_id,
        collection_ids: product.collections.map((entry) => entry.collection_id),
      });
    }
    return targets;
  }

  /** Umbral 0 significa que el envío nunca es gratis por monto. */
  private shippingFor(subtotal: number): CartPricing['shipping'] {
    const threshold = this.config.get('PROMOTIONS_FREE_SHIPPING_THRESHOLD', { infer: true });
    const free = threshold > 0 && subtotal >= threshold;
    return {
      free,
      amount: free ? 0 : this.config.get('PROMOTIONS_SHIPPING_AMOUNT', { infer: true }),
      missing_for_free: threshold > 0 ? Math.max(0, threshold - subtotal) : 0,
    };
  }
}

function priceLine(
  item: CartItem,
  price: ProductPricing,
  target: PricingTarget,
  discounts: DiscountWithRelations[],
  now: Date,
): PricedLine {
  const gross = price.price_final * item.quantity;
  const floor = Math.floor((price.price_list * item.quantity) / 10);
  const best = bestQuantityPromotion(discounts, target, price.price_final, item.quantity, now);
  // La promoción por cantidad tampoco puede dejar la línea por debajo del 10 % del precio de lista.
  const saved = Math.min(best?.saved ?? 0, Math.max(0, gross - floor));
  const promotion = best && saved > 0 ? best : null;
  const direct = price.price_final < price.price_list ? rankDirectDiscounts(discounts, target, price.price_list, now)[0] : undefined;

  return {
    category_id: target.category_id,
    non_combinable:
      (direct !== undefined && isNonCombinable(direct.discount)) || (promotion !== null && isNonCombinable(promotion.promotion)),
    line: {
      product_id: item.product_id,
      variant_id: item.variant_id ?? null,
      quantity: item.quantity,
      qty_charged: promotion?.type === 'quantity_3x2' ? item.quantity - Math.floor(item.quantity / 3) : item.quantity,
      price_list: price.price_list,
      price_unit: price.price_final,
      price_line: gross - saved,
      discounts: price.breakdown.filter((entry) => entry.applied),
      promotions: promotion ? [{ ...PROMOTION_LABELS[promotion.type], saved }] : [],
      flash: price.flash,
    },
  };
}

/**
 * Decide si el cupón aplica al carrito. Los límites por cliente y de primera compra no se pueden
 * comprobar acá (el carrito no identifica al cliente): los valida `POST /coupons/validate` y el checkout.
 */
function evaluateCoupon(code: string, coupon: Coupon | null, lines: PricedLine[], subtotal: number, now: Date): CouponResult {
  const rejected = (reason: string, extra: Partial<CouponResult> = {}): CouponResult => ({ code, applied: false, reason, ...extra });

  // Respuesta uniforme: inexistente, inactivo, sin empezar o vencido no se distinguen (evita enumerar códigos).
  if (!coupon || !coupon.active || coupon.starts_at > now || (coupon.expires_at !== null && coupon.expires_at <= now)) {
    return rejected('NOT_FOUND');
  }
  if (coupon.max_uses !== null && coupon.uses_count >= coupon.max_uses) return rejected('MAX_USES_REACHED');
  if (lines.some((entry) => entry.non_combinable)) return rejected('NOT_COMBINABLE');

  const eligible = lines.filter(
    (entry) => coupon.category_ids.length === 0 || coupon.category_ids.includes(entry.category_id),
  );
  if (eligible.length === 0) return rejected('NO_ELIGIBLE_ITEMS');
  if (coupon.min_amount !== null && subtotal < coupon.min_amount) {
    return rejected('BELOW_MINIMUM', { missing_amount: coupon.min_amount - subtotal });
  }

  const eligibleSubtotal = eligible.reduce((sum, { line }) => sum + line.price_line, 0);
  const amount = isDirectDiscount(coupon.type) ? directDiscountAmount(eligibleSubtotal, coupon.type, coupon.value) : 0;
  return { code, applied: true, discount_amount: amount };
}
