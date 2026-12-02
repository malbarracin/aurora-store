import { ErrorSchema, MoneySchema, PaginationSchema, PaginatedSchema } from '@aurora/contracts';
import type { Error, Money, Paginated, Pagination } from '@aurora/contracts';
import type {
  Category,
  Collection,
  Facets,
  ProductCard,
  ProductDetail,
  ProductPhoto,
  ProductVariant,
  StockAdjustmentResult,
  StockOkResponse,
  StockReserveRequest,
  StockReserveResponse,
} from '@aurora/contracts/catalog';
import type {
  Campaign,
  CartPricing,
  Coupon,
  CouponValidation,
  Discount,
  FlashOffer,
  Installment,
  ProductPricing,
} from '@aurora/contracts/promotions';
import { z } from 'zod';

const error: Error = ErrorSchema.parse({ code: 'NOT_FOUND', message: 'x', correlationId: 'y' });
const money: Money = MoneySchema.parse({ amount: 1299900, currency: 'ARS' });
const pagination: Pagination = PaginationSchema.parse({ page: 1, pageSize: 20 });
const page: Paginated<string> = PaginatedSchema(z.string()).parse({
  data: ['x'], total: 1, ...pagination,
});

const category: Category = {
  id: 'c1',
  name: 'Mujer',
  slug: 'mujer',
  description: null,
  image_url: null,
};
const collection: Collection = {
  id: 'col1',
  name: 'Nueva temporada',
  slug: 'nueva-temporada',
  active: true,
  image_url: null,
};
const card: ProductCard = {
  id: 'p1',
  name: 'Zapatilla',
  slug: 'zapatilla',
  price_list: 1299900,
  price_final: null,
  featured: false,
  in_stock: true,
  cover_url: null,
  category: { id: category.id, name: category.name, slug: category.slug },
};
const variant: ProductVariant = {
  id: 'v1',
  sku: 'SKU-1',
  color: 'negro',
  size: '42',
  stock_on_hand: 3,
  stock_reserved: 1,
  stock_available: 2,
  in_stock: true,
  low_stock: false,
};
const photo: ProductPhoto = { id: 'ph1', url: 'https://example.com/a.jpg', alt: null, position: 0 };
const detail: ProductDetail = {
  ...card,
  status: 'published',
  description: null,
  variants: [variant],
  photos: [photo],
  collections: [collection],
  seo_title: null,
  seo_description: null,
  seo_image: null,
};
const facets: Facets = {
  category: [{ value: 'mujer', label: 'Mujer', count: 1 }],
  color: [{ value: 'negro', count: 1 }],
  size: [{ value: '42', count: 1 }],
  price_ranges: [{ min: 0, max: 2000000, count: 1 }],
};
const adjustment: StockAdjustmentResult = {
  adjustment_id: 'a1',
  variant_id: variant.id,
  delta: 1,
  reason: 'ingreso',
  stock_on_hand: 4,
  created_at: '2026-12-02T00:00:00.000Z',
};
const reserveRequest: StockReserveRequest = {
  variant_id: variant.id,
  quantity: 1,
  order_id: 'ord-1',
};
const reserveResponse: StockReserveResponse = {
  reservation_id: 'r1',
  expires_at: '2026-01-01T12:15:00.000Z',
};
const stockOk: StockOkResponse = { ok: true };
const installment: Installment = { count: 3, amount: 303310 };
const flash: FlashOffer = { units_left: 5, ends_at: '2026-11-30T03:00:00.000Z' };
const discount: Discount = {
  id: '11111111-1111-4111-8111-111111111111',
  type: 'percentage',
  value: 2000,
  scope: 'category',
  scope_id: '22222222-2222-4222-8222-222222222222',
  starts_at: '2026-11-01T03:00:00.000Z',
  ends_at: null,
  campaign_id: null,
  non_combinable: false,
};
const coupon: Coupon = {
  id: '33333333-3333-4333-8333-333333333333',
  code: 'AHORRO15',
  type: 'percentage',
  value: 1500,
  min_amount: 1000000,
  max_uses: 100,
  max_uses_per_customer: 1,
  first_purchase_only: false,
  category_ids: [],
  starts_at: '2026-11-01T03:00:00.000Z',
  expires_at: null,
  active: true,
  uses_count: 0,
};
const couponValidation: CouponValidation = {
  valid: true,
  discount_type: 'percentage',
  discount_value: 1500,
  discount_amount: 150000,
};
const campaign: Campaign = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Black Friday',
  slug: 'black-friday',
  starts_at: '2026-11-29T03:00:00.000Z',
  ends_at: '2026-12-01T03:00:00.000Z',
  banner: { image_url: null, text: null, href: null },
  theme: 'black_friday',
  status: 'upcoming',
};
const productPricing: ProductPricing = {
  product_id: '55555555-5555-4555-8555-555555555555',
  variant_id: null,
  price_list: 1299900,
  price_final: 909930,
  price_before: 1299900,
  discount_pct: 30,
  ribbon: '30 % OFF',
  installments: [installment],
  flash,
  breakdown: [{ type: 'campaign_discount', label: 'Black Friday', discount_pct: 30, applied: true }],
};
const cartPricing: CartPricing = {
  line_items: [],
  subtotal: 0,
  discounts: [],
  promotions: [],
  coupon: null,
  shipping: { free: false, amount: 0, missing_for_free: 0 },
  total: 0,
  installments: [],
};
void [
  error,
  money,
  page,
  category,
  collection,
  card,
  variant,
  photo,
  detail,
  facets,
  adjustment,
  reserveRequest,
  reserveResponse,
  stockOk,
  installment,
  flash,
  discount,
  coupon,
  couponValidation,
  campaign,
  productPricing,
  cartPricing,
];
