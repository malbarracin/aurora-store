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
];
