import { describe, expect, it, vi } from 'vitest';
import {
  BLACK_FRIDAY_END,
  BLACK_FRIDAY_SLUG,
  BLACK_FRIDAY_START,
  COUPON_CODE,
  FLASH_OFFER_END,
  FLASH_PRODUCT_SLUG,
  MUJER_CATEGORY_SLUG,
  SEED_IDS,
  seedPromotions,
} from './promotions.seed';

const MUJER_ID = '00000000-0000-4000-8000-0000000000c1';
const PRODUCT_ID = '00000000-0000-4000-8000-0000000000p1';

function prismaMock() {
  const campaign = {
    id: SEED_IDS.campaign,
    slug: BLACK_FRIDAY_SLUG,
    starts_at: BLACK_FRIDAY_START,
    ends_at: BLACK_FRIDAY_END,
  };
  const coupon = { id: SEED_IDS.coupon, code: COUPON_CODE };
  return {
    category: { findUnique: vi.fn().mockResolvedValue({ id: MUJER_ID, slug: MUJER_CATEGORY_SLUG }) },
    product: { findUnique: vi.fn().mockResolvedValue({ id: PRODUCT_ID, slug: FLASH_PRODUCT_SLUG }) },
    campaign: { upsert: vi.fn().mockResolvedValue(campaign) },
    discount: { upsert: vi.fn().mockResolvedValue({}) },
    flashOffer: { upsert: vi.fn().mockResolvedValue({ id: SEED_IDS.flashOffer }) },
    coupon: { upsert: vi.fn().mockResolvedValue(coupon) },
    installment: { upsert: vi.fn().mockResolvedValue({}) },
  };
}

describe('promotions.seed', () => {
  it('CA-TASK-33 #1 crea Black Friday 30 %, flash de 50 unidades y cupón BFRIDAY30', async () => {
    const prisma = prismaMock();
    const result = await seedPromotions({ prisma: prisma as never });

    expect(result).toMatchObject({
      campaignId: SEED_IDS.campaign,
      discountBf30Id: SEED_IDS.discountBf30,
      flashOfferId: SEED_IDS.flashOffer,
      couponId: SEED_IDS.coupon,
      flashProductId: PRODUCT_ID,
      mujerCategoryId: MUJER_ID,
    });
    expect(prisma.campaign.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { slug: BLACK_FRIDAY_SLUG },
        create: expect.objectContaining({
          starts_at: BLACK_FRIDAY_START,
          ends_at: BLACK_FRIDAY_END,
          theme: 'black_friday',
          non_combinable: true,
        }),
      }),
    );
    expect(prisma.discount.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: SEED_IDS.discountBf30 },
        create: expect.objectContaining({
          type: 'percentage',
          value: 3000,
          scope: 'category',
          scope_id: MUJER_ID,
          campaign_id: SEED_IDS.campaign,
        }),
      }),
    );
    expect(prisma.flashOffer.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: SEED_IDS.flashOffer },
        create: expect.objectContaining({
          product_id: PRODUCT_ID,
          stock: 50,
          starts_at: BLACK_FRIDAY_START,
          ends_at: FLASH_OFFER_END,
        }),
      }),
    );
    expect(prisma.coupon.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { code: COUPON_CODE },
        create: expect.objectContaining({ code: COUPON_CODE, value: 3000, min_amount: 500_000 }),
      }),
    );
  });

  it('CA-TASK-33 #2 es idempotente: usa upsert y no falla si ya existe', async () => {
    const prisma = prismaMock();
    await seedPromotions({ prisma: prisma as never });
    await seedPromotions({ prisma: prisma as never });
    expect(prisma.campaign.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.coupon.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.flashOffer.upsert).toHaveBeenCalledTimes(2);
  });

  it('exige catálogo sembrado (categoría y producto)', async () => {
    const prisma = prismaMock();
    prisma.category.findUnique.mockResolvedValueOnce(null);
    await expect(seedPromotions({ prisma: prisma as never })).rejects.toThrow(/categoría/);
    prisma.category.findUnique.mockResolvedValueOnce({ id: MUJER_ID, slug: MUJER_CATEGORY_SLUG });
    prisma.product.findUnique.mockResolvedValueOnce(null);
    await expect(seedPromotions({ prisma: prisma as never })).rejects.toThrow(/producto/);
  });
});
