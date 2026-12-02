import { Inject, Injectable } from '@nestjs/common';
import type { PricingProductItem, ProductPricing } from '@aurora/contracts/promotions';
import { PrismaService } from '../../../prisma/prisma.service';
import { applyPriceFloor, directDiscountAmount } from './pricing-rules';

@Injectable()
export class PricingService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async priceProducts(items: PricingProductItem[]): Promise<{ items: ProductPricing[] }> {
    const now = new Date();
    const ids = [...new Set(items.map((item) => item.product_id))];
    const [products, discounts, histories, installments] = await Promise.all([
      this.prisma.product.findMany({ where: { id: { in: ids } }, include: { collections: true, variants: true } }),
      this.prisma.discount.findMany({ where: { starts_at: { lte: now }, OR: [{ ends_at: null }, { ends_at: { gt: now } }] }, include: { campaign: true, flash_offers: true } }),
      this.prisma.priceListHistory.findMany({ where: { product_id: { in: ids }, recorded_at: { gte: new Date(now.getTime() - 30 * 86400000), lte: now } } }),
      this.prisma.installment.findMany({ orderBy: { count: 'asc' } }),
    ]);
    return { items: items.map((item) => {
      const product = products.find((p) => p.id === item.product_id);
      const variantId = item.variant_id ?? null;
      const list = item.price_list ?? product?.price_list ?? 0;
      const empty: ProductPricing = { product_id: item.product_id, variant_id: variantId, price_list: list, price_final: list, price_before: null, discount_pct: 0, ribbon: null, installments: [], flash: null, breakdown: [] };
      if (!product || (variantId && !product.variants.some((v) => v.id === variantId))) return { ...empty, error: 'NOT_FOUND' };
      const eligible = discounts.filter((d) => {
        const matches = (d.scope === 'product' && d.scope_id === product.id) || (d.scope === 'variant' && d.scope_id === variantId) || (d.scope === 'category' && d.scope_id === product.category_id) || (d.scope === 'collection' && product.collections.some((c) => c.collection_id === d.scope_id));
        const campaignActive = !d.campaign || (d.campaign.starts_at <= now && d.campaign.ends_at > now && d.campaign.status !== 'ended');
        const flashActive = !d.flash_offers.length || d.flash_offers.some((f) => f.product_id === product.id && (!f.variant_id || f.variant_id === variantId) && f.starts_at <= now && f.ends_at > now && f.status !== 'sold_out' && f.status !== 'ended' && f.stock_sold < f.stock);
        return matches && campaignActive && flashActive && (d.type === 'percentage' || d.type === 'fixed_amount');
      });
      const ranked = eligible.map((d) => ({ d, saved: directDiscountAmount(list, d.type as 'percentage' | 'fixed_amount', d.value) })).sort((a, b) => b.saved - a.saved);
      const best = ranked[0];
      const final = applyPriceFloor(list, list - (best?.saved ?? 0));
      const pct = list ? Math.floor(((list - final) * 10000) / list) / 100 : 0;
      const flash = best?.d.flash_offers.find((f) => f.product_id === product.id && (!f.variant_id || f.variant_id === variantId) && f.starts_at <= now && f.ends_at > now && f.stock_sold < f.stock && f.status !== 'sold_out' && f.status !== 'ended');
      const breakdown: ProductPricing['breakdown'] = ranked.map(({ d, saved }, index) => ({ type: d.campaign ? 'campaign_discount' : `${d.scope}_discount`, label: d.campaign?.name ?? d.scope, discount_pct: list ? Math.floor(saved * 10000 / list) / 100 : 0, applied: index === 0, ...(index ? { reason: 'superado por otro descuento' } : {}) }));
      if (best && list - best.saved < final) breakdown.push({ type: 'cap', label: 'tope 90 %', applied: true });
      return { ...empty, price_final: final, price_before: histories.some((h) => h.product_id === product.id && h.variant_id === variantId && h.price_list === list) ? list : null, discount_pct: pct, ribbon: pct ? `${pct} % OFF` : null, installments: installments.filter((i) => i.min_amount === null || final >= i.min_amount).map((i) => ({ count: i.count, amount: Math.floor(final / i.count) })), flash: flash ? { units_left: flash.stock - flash.stock_sold, ends_at: flash.ends_at.toISOString() } : null, breakdown };
    }) };
  }
}
