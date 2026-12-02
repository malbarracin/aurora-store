/** Nombre de la cola BullMQ del catálogo. */
export const CATALOG_QUEUE = 'catalog';

/** Nombres de jobs de la cola `catalog`. */
export const CATALOG_JOBS = {
  INDEX: 'catalog.index',
  EVENT: 'catalog.event',
  EXPIRE_RESERVATIONS: 'catalog.expire-reservations',
} as const;

export type CatalogJobName = (typeof CATALOG_JOBS)[keyof typeof CATALOG_JOBS];

/** Índice Meilisearch de productos. */
export const PRODUCTS_INDEX = 'products';

export const PRODUCTS_SEARCHABLE_ATTRIBUTES = ['name', 'description', 'category_name', 'colors', 'sizes'] as const;

export const PRODUCTS_FILTERABLE_ATTRIBUTES = [
  'status',
  'category_id',
  'category_slug',
  'colors',
  'sizes',
  'in_stock',
  'price_list',
  'featured',
] as const;

export const PRODUCTS_SORTABLE_ATTRIBUTES = ['price_list', 'updated_at'] as const;

export const PRODUCTS_SYNONYMS: Record<string, string[]> = {
  remera: ['camiseta'],
  camiseta: ['remera'],
};
