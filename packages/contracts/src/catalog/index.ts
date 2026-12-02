export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
}

export interface Collection {
  id: string;
  name: string;
  slug: string;
  active: boolean;
  image_url: string | null;
}

export interface ProductCard {
  id: string;
  name: string;
  slug: string;
  price_list: number;
  price_final: number | null;
  featured: boolean;
  in_stock: boolean;
  cover_url: string | null;
  category: { id: string; name: string; slug: string };
}

export interface ProductVariant {
  id: string;
  sku: string;
  color: string | null;
  size: string | null;
  stock_on_hand: number;
  stock_reserved: number;
  stock_available: number;
  in_stock: boolean;
  low_stock: boolean;
}

export interface ProductPhoto {
  id: string;
  url: string;
  alt: string | null;
  position: number;
}

export type ProductStatus = 'draft' | 'published' | 'archived';

export interface ProductDetail extends ProductCard {
  status: ProductStatus;
  description: string | null;
  variants: ProductVariant[];
  photos: ProductPhoto[];
  collections: Collection[];
  seo_title: string | null;
  seo_description: string | null;
  seo_image: string | null;
}

export interface Facets {
  category: Array<{ value: string; label: string; count: number }>;
  color: Array<{ value: string; count: number }>;
  size: Array<{ value: string; count: number }>;
  price_ranges: Array<{ min: number; max: number; count: number }>;
}

export interface StockAdjustmentResult {
  adjustment_id: string;
  variant_id: string;
  delta: number;
  reason: string;
  stock_on_hand: number;
  created_at: string;
}

/** Pedido de reserva interna (`POST /internal/stock/reserve`). */
export interface StockReserveRequest {
  variant_id: string;
  quantity: number;
  order_id: string;
}

/** Respuesta de reserva interna. */
export interface StockReserveResponse {
  reservation_id: string;
  expires_at: string;
}

/** Respuesta de confirm/release internos. */
export interface StockOkResponse {
  ok: true;
}
