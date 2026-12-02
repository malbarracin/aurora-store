import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { config as loadEnv } from 'dotenv';

/** UUID determinístico (v4-shaped) para upserts idempotentes de la semilla. */
export function deterministicUuid(seed: string): string {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** 00:00 America/Argentina/Buenos_Aires del 29/11/2026 en UTC. */
export const BLACK_FRIDAY_START = new Date('2026-11-29T03:00:00.000Z');
export const BLACK_FRIDAY_END = new Date('2026-11-30T03:00:00.000Z');
/** Fin de la oferta relámpago de ejemplo: 03:00 Argentina del mismo día. */
export const FLASH_OFFER_END = new Date('2026-11-29T06:00:00.000Z');

export const SEED_ADMIN_ID = '00000000-0000-4000-8000-0000000000ad';
export const BLACK_FRIDAY_SLUG = 'black-friday';
export const COUPON_CODE = 'BFRIDAY30';
export const FLASH_PRODUCT_SLUG = 'zapatilla-running-negra';
export const MUJER_CATEGORY_SLUG = 'mujer';

export const SEED_IDS = {
  campaign: deterministicUuid('promotions-seed:campaign:black-friday'),
  discountBf30: deterministicUuid('promotions-seed:discount:bf-30'),
  discountFlash: deterministicUuid('promotions-seed:discount:bf-flash'),
  discountMujer20: deterministicUuid('promotions-seed:discount:mujer-20'),
  flashOffer: deterministicUuid('promotions-seed:flash:zapatilla-running-negra'),
  coupon: deterministicUuid('promotions-seed:coupon:BFRIDAY30'),
  installment3: deterministicUuid('promotions-seed:installment:3'),
  installment6: deterministicUuid('promotions-seed:installment:6'),
  installment12: deterministicUuid('promotions-seed:installment:12'),
} as const;

export type PromotionsSeedDeps = {
  prisma: PrismaClient;
};

export type PromotionsSeedResult = {
  campaignId: string;
  discountBf30Id: string;
  flashOfferId: string;
  couponId: string;
  flashProductId: string;
  mujerCategoryId: string;
};

export async function seedPromotions(deps: PromotionsSeedDeps): Promise<PromotionsSeedResult> {
  const { prisma } = deps;

  const mujer = await prisma.category.findUnique({ where: { slug: MUJER_CATEGORY_SLUG } });
  if (!mujer) {
    throw new Error(
      `Semilla de promociones: falta la categoría "${MUJER_CATEGORY_SLUG}". Corré primero la semilla del catálogo.`,
    );
  }

  const flashProduct = await prisma.product.findUnique({ where: { slug: FLASH_PRODUCT_SLUG } });
  if (!flashProduct) {
    throw new Error(
      `Semilla de promociones: falta el producto "${FLASH_PRODUCT_SLUG}". Corré primero la semilla del catálogo.`,
    );
  }

  const campaign = await prisma.campaign.upsert({
    where: { slug: BLACK_FRIDAY_SLUG },
    create: {
      id: SEED_IDS.campaign,
      name: 'Black Friday',
      slug: BLACK_FRIDAY_SLUG,
      starts_at: BLACK_FRIDAY_START,
      ends_at: BLACK_FRIDAY_END,
      banner_image_url: '/images/black-friday.jpg',
      banner_text: 'Hasta 50 % OFF en toda la tienda',
      banner_href: '/campanas/black-friday',
      theme: 'black_friday',
      non_combinable: true,
      status: 'upcoming',
      created_by: SEED_ADMIN_ID,
    },
    update: {
      name: 'Black Friday',
      starts_at: BLACK_FRIDAY_START,
      ends_at: BLACK_FRIDAY_END,
      banner_image_url: '/images/black-friday.jpg',
      banner_text: 'Hasta 50 % OFF en toda la tienda',
      banner_href: '/campanas/black-friday',
      theme: 'black_friday',
      non_combinable: true,
      status: 'upcoming',
    },
  });

  // Descuento de categoría vigente siempre (demo: 20 % vs 30 % de campaña → gana el mayor).
  await prisma.discount.upsert({
    where: { id: SEED_IDS.discountMujer20 },
    create: {
      id: SEED_IDS.discountMujer20,
      type: 'percentage',
      value: 2000,
      scope: 'category',
      scope_id: mujer.id,
      starts_at: new Date('2026-01-01T00:00:00.000Z'),
      ends_at: null,
      campaign_id: null,
      non_combinable: false,
      created_by: SEED_ADMIN_ID,
    },
    update: {
      type: 'percentage',
      value: 2000,
      scope: 'category',
      scope_id: mujer.id,
      starts_at: new Date('2026-01-01T00:00:00.000Z'),
      ends_at: null,
      campaign_id: null,
      non_combinable: false,
    },
  });

  // 30 % de Black Friday asociado a la campaña (categoría Mujer).
  await prisma.discount.upsert({
    where: { id: SEED_IDS.discountBf30 },
    create: {
      id: SEED_IDS.discountBf30,
      type: 'percentage',
      value: 3000,
      scope: 'category',
      scope_id: mujer.id,
      starts_at: BLACK_FRIDAY_START,
      ends_at: BLACK_FRIDAY_END,
      campaign_id: campaign.id,
      non_combinable: false,
      created_by: SEED_ADMIN_ID,
    },
    update: {
      type: 'percentage',
      value: 3000,
      scope: 'category',
      scope_id: mujer.id,
      starts_at: BLACK_FRIDAY_START,
      ends_at: BLACK_FRIDAY_END,
      campaign_id: campaign.id,
      non_combinable: false,
    },
  });

  // Descuento propio de la oferta relámpago (no reutiliza el 30 % de campaña: el gate de flash lo cerraría para el resto).
  await prisma.discount.upsert({
    where: { id: SEED_IDS.discountFlash },
    create: {
      id: SEED_IDS.discountFlash,
      type: 'percentage',
      value: 4000,
      scope: 'product',
      scope_id: flashProduct.id,
      starts_at: BLACK_FRIDAY_START,
      ends_at: FLASH_OFFER_END,
      campaign_id: campaign.id,
      non_combinable: false,
      created_by: SEED_ADMIN_ID,
    },
    update: {
      type: 'percentage',
      value: 4000,
      scope: 'product',
      scope_id: flashProduct.id,
      starts_at: BLACK_FRIDAY_START,
      ends_at: FLASH_OFFER_END,
      campaign_id: campaign.id,
      non_combinable: false,
    },
  });

  await prisma.flashOffer.upsert({
    where: { id: SEED_IDS.flashOffer },
    create: {
      id: SEED_IDS.flashOffer,
      product_id: flashProduct.id,
      variant_id: null,
      discount_id: SEED_IDS.discountFlash,
      campaign_id: campaign.id,
      stock: 50,
      stock_sold: 0,
      starts_at: BLACK_FRIDAY_START,
      ends_at: FLASH_OFFER_END,
      status: 'upcoming',
      created_by: SEED_ADMIN_ID,
    },
    update: {
      product_id: flashProduct.id,
      variant_id: null,
      discount_id: SEED_IDS.discountFlash,
      campaign_id: campaign.id,
      stock: 50,
      stock_sold: 0,
      starts_at: BLACK_FRIDAY_START,
      ends_at: FLASH_OFFER_END,
      status: 'upcoming',
    },
  });

  const coupon = await prisma.coupon.upsert({
    where: { code: COUPON_CODE },
    create: {
      id: SEED_IDS.coupon,
      code: COUPON_CODE,
      type: 'percentage',
      value: 3000,
      min_amount: 500_000,
      max_uses: 1000,
      max_uses_per_customer: 1,
      first_purchase_only: false,
      category_ids: [],
      starts_at: BLACK_FRIDAY_START,
      expires_at: BLACK_FRIDAY_END,
      active: true,
      uses_count: 0,
      created_by: SEED_ADMIN_ID,
    },
    update: {
      type: 'percentage',
      value: 3000,
      min_amount: 500_000,
      max_uses: 1000,
      max_uses_per_customer: 1,
      first_purchase_only: false,
      category_ids: [],
      starts_at: BLACK_FRIDAY_START,
      expires_at: BLACK_FRIDAY_END,
      active: true,
    },
  });

  for (const [id, count] of [
    [SEED_IDS.installment3, 3],
    [SEED_IDS.installment6, 6],
    [SEED_IDS.installment12, 12],
  ] as const) {
    await prisma.installment.upsert({
      where: { count },
      create: { id, count, min_amount: null, created_by: SEED_ADMIN_ID },
      update: { min_amount: null },
    });
  }

  return {
    campaignId: campaign.id,
    discountBf30Id: SEED_IDS.discountBf30,
    flashOfferId: SEED_IDS.flashOffer,
    couponId: coupon.id,
    flashProductId: flashProduct.id,
    mujerCategoryId: mujer.id,
  };
}

async function createPrisma(): Promise<{ prisma: PrismaClient; dispose: () => Promise<void> }> {
  loadEnv({ path: resolve(process.cwd(), '.env') });
  loadEnv({ path: resolve(process.cwd(), '../../.env') });
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required to seed promotions');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  return {
    prisma,
    async dispose() {
      await prisma.$disconnect();
    },
  };
}

/** Bootstrap CLI / `prisma db seed` (después del catálogo). */
export async function runPromotionsSeedCli(): Promise<PromotionsSeedResult> {
  const runId = randomUUID();
  console.log(JSON.stringify({ msg: 'promotions.seed start', runId }));
  const { prisma, dispose } = await createPrisma();
  try {
    const result = await seedPromotions({ prisma });
    console.log(JSON.stringify({ msg: 'promotions.seed done', runId, ...result }));
    return result;
  } finally {
    await dispose();
  }
}

const entry = process.argv[1]?.replace(/\\/g, '/') ?? '';
if (entry.endsWith('/promotions.seed.ts') || entry.endsWith('/promotions.seed.js')) {
  void runPromotionsSeedCli().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
