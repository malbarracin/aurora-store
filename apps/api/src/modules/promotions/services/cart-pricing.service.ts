import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PricingCartRequest, CartPricing } from '@aurora/contracts/promotions';
import { PrismaService } from '../../../prisma/prisma.service';
import type { Environment } from '../../../config/env';
import { PricingService } from './pricing.service';
import { directDiscountAmount, quantityPromotionSavings } from './pricing-rules';

@Injectable()
export class CartPricingService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(PricingService) private readonly pricing: PricingService, @Inject(ConfigService) private readonly config: ConfigService<Environment, true>) {}

  async priceCart(request: PricingCartRequest): Promise<CartPricing> {
    if (!request.items.length) throw new BadRequestException({ code: 'EMPTY_CART', message: 'El carrito está vacío' });
    const now = new Date();
    const [priced, products, promotions, coupon, installments] = await Promise.all([
      this.pricing.priceProducts(request.items),
      this.prisma.product.findMany({ where: { id: { in: request.items.map((i) => i.product_id) } }, include: { collections: true } }),
      this.prisma.discount.findMany({ where: { type: { in: ['quantity_3x2', 'quantity_2nd_half'] }, starts_at: { lte: now }, OR: [{ ends_at: null }, { ends_at: { gt: now } }] }, include: { campaign: true } }),
      request.coupon_code ? this.prisma.coupon.findUnique({ where: { code: request.coupon_code } }) : null,
      this.prisma.installment.findMany({ orderBy: { count: 'asc' } }),
    ]);
    if (priced.items.some((p) => p.error)) throw new BadRequestException({ code: 'NOT_FOUND', message: 'Producto o variante inexistente' });
    const line_items = request.items.map((item, index) => {
      const price = priced.items[index]!;
      const product = products.find((p) => p.id === item.product_id)!;
      const candidates = promotions.filter((p) => (!p.campaign || (p.campaign.starts_at <= now && p.campaign.ends_at > now && p.campaign.status !== 'ended')) && ((p.scope === 'product' && p.scope_id === product.id) || (p.scope === 'variant' && p.scope_id === item.variant_id) || (p.scope === 'category' && p.scope_id === product.category_id) || (p.scope === 'collection' && product.collections.some((c) => c.collection_id === p.scope_id))));
      const best = candidates.map((p) => ({ p, saved: quantityPromotionSavings(price.price_final, item.quantity, p.type as 'quantity_3x2' | 'quantity_2nd_half') })).sort((a, b) => b.saved - a.saved)[0];
      const saved = Math.min(best?.saved ?? 0, Math.max(0, price.price_final * item.quantity - Math.floor(price.price_list * item.quantity / 10)));
      const entries = best && saved ? [{ type: best.p.type === 'quantity_3x2' ? '3x2' : '2nd_half', label: best.p.type === 'quantity_3x2' ? '3x2' : '2° al 50 %', saved }] : [];
      return { product_id: item.product_id, variant_id: item.variant_id ?? null, quantity: item.quantity, qty_charged: best?.p.type === 'quantity_3x2' && saved ? item.quantity - Math.floor(item.quantity / 3) : item.quantity, price_list: price.price_list, price_unit: price.price_final, price_line: price.price_final * item.quantity - saved, discounts: price.breakdown.filter((d) => d.applied), promotions: entries, flash: price.flash };
    });
    const subtotal = line_items.reduce((sum, line) => sum + line.price_line, 0);
    let couponResult: CartPricing['coupon'] = null;
    let couponAmount = 0;
    if (request.coupon_code) {
      let reason: string | undefined;
      if (!coupon) reason = 'NOT_FOUND';
      else if (!coupon.active || coupon.starts_at > now || (coupon.expires_at && coupon.expires_at <= now)) reason = 'EXPIRED';
      else if (coupon.max_uses !== null && coupon.uses_count >= coupon.max_uses) reason = 'MAX_USES_REACHED';
      else if (coupon.min_amount !== null && subtotal < coupon.min_amount) reason = 'BELOW_MINIMUM';
      else if (coupon.first_purchase_only || coupon.max_uses_per_customer !== null) reason = 'CUSTOMER_REQUIRED';
      else if (coupon.category_ids.length && !products.some((p) => coupon.category_ids.includes(p.category_id))) reason = 'NO_ELIGIBLE_ITEMS';
      if (coupon && !reason && (coupon.type === 'percentage' || coupon.type === 'fixed_amount')) {
        const eligibleSubtotal = line_items.reduce((sum, line) => sum + (!coupon.category_ids.length || coupon.category_ids.includes(products.find((p) => p.id === line.product_id)!.category_id) ? line.price_line : 0), 0);
        couponAmount = directDiscountAmount(eligibleSubtotal, coupon.type, coupon.value);
      }
      couponResult = { code: request.coupon_code, applied: !reason, ...(reason ? { reason } : { discount_amount: couponAmount }), ...(reason === 'BELOW_MINIMUM' && coupon?.min_amount ? { missing_amount: coupon.min_amount - subtotal } : {}) };
    }
    const threshold = this.config.get('PROMOTIONS_FREE_SHIPPING_THRESHOLD', { infer: true });
    const free = subtotal >= threshold;
    const shipping = { free, amount: free ? 0 : this.config.get('PROMOTIONS_SHIPPING_AMOUNT', { infer: true }), missing_for_free: Math.max(0, threshold - subtotal) };
    const total = subtotal - couponAmount + shipping.amount;
    return { line_items, subtotal, discounts: line_items.flatMap((line) => line.discounts), promotions: line_items.flatMap((line) => line.promotions), coupon: couponResult, shipping, total, installments: installments.filter((i) => i.min_amount === null || total >= i.min_amount).map((i) => ({ count: i.count, amount: Math.floor(total / i.count) })) };
  }
}
