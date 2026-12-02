# E3 API — Catálogo y búsqueda — Especificación técnica

Requerimientos: `specs/e3-api/requerimientos.md`

---

## Alcance

**Incluye:**
- Endpoints públicos (sin autenticación): listado de categorías y colecciones, listado de productos por categoría/colección con filtros/orden/paginación/facetas, búsqueda con tolerancia a errores de tipeo + sinónimos + facetas, autocompletado, ficha de producto (variantes, stock, fotos, SEO, precio), home (destacados, colecciones, más vendidos).
- Endpoints de administración (token E2, rol `admin`): crear/editar/publicar/archivar productos; crear/editar variantes; gestionar fotos (upload a MinIO); crear/editar categorías y colecciones; ajustes de stock con motivo.
- Servicio interno de stock (header `X-Internal-Token`): reservar, confirmar y liberar unidades para E6.
- Indexación asincrónica en Meilisearch por cola BullMQ con reintentos y backoff exponencial.
- Eventos de dominio en cola BullMQ: `product.updated`, `stock.changed`, `stock.back_in_stock`.
- TTL de reservas: job BullMQ con `removeOnComplete`/`removeOnFail` que libera reservas expiradas.
- Semilla idempotente: 60 productos en 4 categorías (Mujer, Hombre, Niños, Accesorios), con variantes, stock y fotos libres de derechos almacenadas en MinIO.
- Contrato OpenAPI generado por NestJS Swagger en `apps/api/openapi.json`.
- Tipos compartidos en `packages/contracts/src/catalog/`.
- Handoff en `docs/handoff/catalog-api.md`.

**Fuera de alcance:**
- Pantallas del catálogo (E3 WEB).
- Descuentos, precios de oferta o cualquier cálculo de precio (E4 API).
- Gestión de varios depósitos o almacenes.
- Reviews, wishlist, comparación de productos.
- Redirecciones de slug antiguo (nombrada en Notion RN-5 de Notion; no está en los requerimientos del analista).
- Banner de home (lo decide E4/E10).

---

## Contratos

### Convenciones

- Base URL: `http://localhost:4000` (local); prefijo `/api/v1` no aplica (la API no tiene prefijo global según E1).
- Paginación: query params `page` (default 1) y `limit` (default 20, máx. 100).
- Orden: query param `order` con valores `price_asc | price_desc | newest | best_seller | relevance`.
- Filtros: `category` (slug), `collection` (slug), `color`, `size`, `min_price`, `max_price` (en centavos ARS).
- Respuesta de error estándar: `{ "statusCode": N, "message": "...", "correlationId": "uuid" }`.
- `correlationId` viaja como header `x-correlation-id` en pedido y respuesta.
- Los precios en la respuesta JSON son enteros (centavos ARS). Ejemplo: `price_list: 1299900` = $12.999,00 ARS.

### Endpoints públicos (sin autenticación)

| Método | Ruta | Pedido | Respuesta 200 | Errores | HU |
|--------|------|--------|---------------|---------|-----|
| GET | `/categories` | — | `{ items: Category[] }` | — | HU-1 |
| GET | `/categories/:slug/products` | query: filtros, `order`, `page`, `limit` | `{ items: ProductCard[], total, page, limit, facets }` | 404 categoría no existe | HU-1 |
| GET | `/collections` | — | `{ items: Collection[] }` | — | HU-4 |
| GET | `/collections/:slug` | — | `Collection` | 404 | HU-1 |
| GET | `/collections/:slug/products` | query: filtros, `order`, `page`, `limit` | `{ items: ProductCard[], total, page, limit, facets }` | 404 colección no existe | HU-1 |
| GET | `/products` | query: filtros, `order`, `page`, `limit` | `{ items: ProductCard[], total, page, limit, facets }` | — | HU-1 |
| GET | `/products/:slug` | — | `ProductDetail` | 404 no existe/archivado | HU-3 |
| GET | `/search` | query: `q` (requerido), filtros, `page`, `limit` | `{ items: ProductCard[], total, page, limit, facets }` | 400 `q` vacío/inválido | HU-2 |
| GET | `/search/autocomplete` | query: `q` (mín. 2 chars) | `{ suggestions: string[] }` (máx. 5) | 400 `q` < 2 chars | HU-2 |
| GET | `/home` | — | `{ featured: ProductCard[], collections: Collection[], best_sellers: ProductCard[] }` | — | HU-4 |

**Tipos de respuesta:**

```ts
// packages/contracts/src/catalog/index.ts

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
  price_list: number;        // centavos ARS
  price_final: number | null; // centavos ARS, de E4 API; null si E4 no está disponible
  featured: boolean;
  in_stock: boolean;         // true si al menos una variante tiene stock > 0
  cover_url: string | null;  // primera foto (URL MinIO)
  category: { id: string; name: string; slug: string };
}

export interface ProductVariant {
  id: string;
  sku: string;
  color: string | null;
  size: string | null;
  stock_on_hand: number;
  stock_reserved: number;
  stock_available: number;   // stock_on_hand - stock_reserved
  in_stock: boolean;         // stock_available > 0
  low_stock: boolean;        // stock_available <= 3 && stock_available > 0
}

export interface ProductPhoto {
  id: string;
  url: string;               // URL firmada o pública de MinIO
  alt: string | null;
  position: number;
}

export interface ProductDetail extends ProductCard {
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
```

### Endpoints de administración (`/admin/*`)

Autenticación: cookie `access_token` (JWT de E2). Guard: `JwtAuthGuard` + `RolesGuard` (rol `admin`).

| Método | Ruta | Pedido (body) | Respuesta | Errores | HU |
|--------|------|---------------|-----------|---------|-----|
| POST | `/admin/categories` | `CreateCategoryDto` | 201 `Category` | 422 slug duplicado/datos inválidos | HU-7 |
| PATCH | `/admin/categories/:id` | `UpdateCategoryDto` | 200 `Category` | 404, 422 | HU-7 |
| POST | `/admin/collections` | `CreateCollectionDto` | 201 `Collection` | 422 | HU-7 |
| PATCH | `/admin/collections/:id` | `UpdateCollectionDto` | 200 `Collection` | 404, 422 | HU-7 |
| POST | `/admin/collections/:id/products` | `{ productId: string }` | 200 `Collection` | 404 | HU-7 |
| DELETE | `/admin/collections/:id/products/:productId` | — | 204 | 404 | HU-7 |
| GET | `/admin/products` | query: filtros, status, `page`, `limit` | `{ items: ProductCard[], total, page, limit }` | — | HU-5 |
| POST | `/admin/products` | `CreateProductDto` | 201 `ProductDetail` | 401/403, 422 | HU-5 |
| GET | `/admin/products/:id` | — | `ProductDetail` (incluye drafts/archived) | 404 | HU-5 |
| PATCH | `/admin/products/:id` | `UpdateProductDto` | 200 `ProductDetail` | 401/403, 404, 422 | HU-5 |
| PATCH | `/admin/products/:id/publish` | — | 200 `ProductDetail` | 401/403, 404, 422 (sin variantes) | HU-5 |
| PATCH | `/admin/products/:id/archive` | — | 200 `ProductDetail` | 401/403, 404 | HU-5 |
| POST | `/admin/products/:id/photos` | `multipart/form-data`: campo `file` (imagen) | 201 `ProductPhoto` | 401/403, 404, 503 MinIO no disponible, 422 tipo/tamaño | HU-5 |
| PATCH | `/admin/products/:id/photos/order` | `{ order: Array<{ id: string; position: number }> }` | 200 `ProductPhoto[]` | 401/403, 404, 422 | HU-5 |
| DELETE | `/admin/products/:id/photos/:photoId` | — | 204 | 401/403, 404 | HU-5 |
| POST | `/admin/products/:id/variants` | `CreateVariantDto` | 201 `ProductVariant` | 401/403, 404, 422 SKU duplicado | HU-6 |
| PATCH | `/admin/variants/:id` | `UpdateVariantDto` | 200 `ProductVariant` | 401/403, 404, 422 | HU-6 |
| DELETE | `/admin/variants/:id` | — | 204 | 401/403, 404 | HU-6 |
| POST | `/admin/variants/:id/stock-adjustments` | `{ delta: number; reason: string }` | 201 `StockAdjustmentResult` | 401/403, 404, 422 (stock negativo, reason vacío) | HU-8 |

**DTOs relevantes:**

```ts
// CreateProductDto / UpdateProductDto
{
  name: string;           // 1–200 chars
  slug?: string;          // kebab-case; si no viene se genera desde name
  description?: string;   // ≤ 5000 chars
  price_list: number;     // entero > 0, centavos ARS
  category_id: string;    // UUID de categoría existente
  featured?: boolean;     // default false
  seo_title?: string;     // ≤ 70 chars
  seo_description?: string; // ≤ 160 chars
  seo_image?: string;     // URL válida
}

// CreateVariantDto / UpdateVariantDto
{
  sku: string;    // 3–50 chars
  color?: string; // ≤ 50 chars
  size?: string;  // ≤ 20 chars
}

// CreateCategoryDto / UpdateCategoryDto
{
  name: string;         // 1–100 chars
  slug?: string;        // kebab-case; auto desde name si no viene
  description?: string; // ≤ 500 chars
  image_url?: string;
}

// CreateCollectionDto / UpdateCollectionDto
{
  name: string;
  slug?: string;
  active?: boolean; // default true
  image_url?: string;
}
```

**Respuesta de ajuste de stock:**

```ts
interface StockAdjustmentResult {
  adjustment_id: string;
  variant_id: string;
  delta: number;
  reason: string;
  stock_on_hand: number;
  created_at: string;
}
```

### Endpoints internos (`/internal/stock/*`)

Autenticación: header `X-Internal-Token: ${INTERNAL_API_SECRET}`. No públicos (solo E6 los llama desde la misma red Docker).

| Método | Ruta | Pedido (body) | Respuesta | Errores |
|--------|------|---------------|-----------|---------|
| POST | `/internal/stock/reserve` | `{ variant_id: string; quantity: number; order_id: string }` | 200 `{ reservation_id: string; expires_at: string }` | 400 body inválido, 401 token inválido, 409 stock insuficiente |
| POST | `/internal/stock/confirm/:reservationId` | — | 200 `{ ok: true }` | 401, 404, 409 (ya expirada/liberada/confirmada) |
| POST | `/internal/stock/release/:reservationId` | — | 200 `{ ok: true }` | 401, 404, 409 |

### Eventos de dominio (cola BullMQ: `catalog`)

| Evento | Cola | Payload |
|--------|------|---------|
| `product.updated` | `catalog` | `{ event: 'product.updated'; product_id: string; status: string; updated_at: string }` |
| `stock.changed` | `catalog` | `{ event: 'stock.changed'; variant_id: string; product_id: string; stock_available: number; updated_at: string }` |
| `stock.back_in_stock` | `catalog` | `{ event: 'stock.back_in_stock'; variant_id: string; product_id: string; updated_at: string }` |

### Endpoints de observabilidad

| Método | Ruta | Respuesta |
|--------|------|-----------|
| GET | `/health` | 200 `{ status: 'ok' }` |
| GET | `/health/ready` | 200 `{ status: 'ok', checks: { db: 'ok', redis: 'ok', meilisearch: 'ok' } }` o 503 |
| GET | `/metrics` | Prometheus text format |

---

## Datos

### Esquema Prisma (nuevas tablas — `apps/api/prisma/schema.prisma`)

```prisma
model Category {
  id          String    @id @default(uuid())
  name        String    @db.VarChar(100)
  slug        String    @unique @db.VarChar(100)
  description String?   @db.VarChar(500)
  image_url   String?
  products    Product[]
  created_at  DateTime  @default(now())
  updated_at  DateTime  @updatedAt

  @@index([slug])
}

model Collection {
  id         String               @id @default(uuid())
  name       String               @db.VarChar(100)
  slug       String               @unique @db.VarChar(100)
  active     Boolean              @default(true)
  image_url  String?
  products   ProductCollection[]
  created_at DateTime             @default(now())
  updated_at DateTime             @updatedAt

  @@index([slug])
  @@index([active])
}

model ProductCollection {
  product_id    String
  collection_id String
  product       Product    @relation(fields: [product_id], references: [id], onDelete: Cascade)
  collection    Collection @relation(fields: [collection_id], references: [id], onDelete: Cascade)

  @@id([product_id, collection_id])
}

enum ProductStatus {
  draft
  published
  archived
}

model Product {
  id              String              @id @default(uuid())
  name            String              @db.VarChar(200)
  slug            String              @unique @db.VarChar(220)
  description     String?             @db.VarChar(5000)
  price_list      Int                 // centavos ARS, > 0
  status          ProductStatus       @default(draft)
  category_id     String
  category        Category            @relation(fields: [category_id], references: [id])
  featured        Boolean             @default(false)
  seo_title       String?             @db.VarChar(70)
  seo_description String?             @db.VarChar(160)
  seo_image       String?
  variants        Variant[]
  photos          ProductPhoto[]
  collections     ProductCollection[]
  adjustments     StockAdjustment[]
  created_at      DateTime            @default(now())
  updated_at      DateTime            @updatedAt

  @@index([status])
  @@index([category_id])
  @@index([featured])
  @@index([status, category_id])
  @@index([status, featured])
  @@index([slug])
}

model Variant {
  id              String             @id @default(uuid())
  product_id      String
  product         Product            @relation(fields: [product_id], references: [id], onDelete: Cascade)
  sku             String             @unique @db.VarChar(50)
  color           String?            @db.VarChar(50)
  size            String?            @db.VarChar(20)
  stock_on_hand   Int                @default(0)
  stock_reserved  Int                @default(0)
  adjustments     StockAdjustment[]
  reservations    StockReservation[]
  created_at      DateTime           @default(now())
  updated_at      DateTime           @updatedAt

  @@index([product_id])
  @@index([sku])
}

model ProductPhoto {
  id         String   @id @default(uuid())
  product_id String
  product    Product  @relation(fields: [product_id], references: [id], onDelete: Cascade)
  minio_key  String
  position   Int      @default(0)
  alt        String?  @db.VarChar(200)
  created_at DateTime @default(now())

  @@index([product_id, position])
}

model StockAdjustment {
  id         String   @id @default(uuid())
  variant_id String
  variant    Variant  @relation(fields: [variant_id], references: [id])
  product_id String
  product    Product  @relation(fields: [product_id], references: [id])
  delta      Int      // ≠ 0
  reason     String   @db.VarChar(200)
  created_by String   // UUID del Account administrador
  created_at DateTime @default(now())

  @@index([variant_id])
  @@index([product_id])
}

enum ReservationStatus {
  pending
  confirmed
  released
  expired
}

model StockReservation {
  id         String            @id @default(uuid())
  variant_id String
  variant    Variant           @relation(fields: [variant_id], references: [id])
  quantity   Int               // ≥ 1
  order_id   String
  status     ReservationStatus @default(pending)
  expires_at DateTime
  created_at DateTime          @default(now())
  updated_at DateTime          @updatedAt

  @@index([variant_id, status])
  @@index([status, expires_at])  // para el job de expiración
  @@index([order_id])
}
```

### Migración

Una sola migración: `apps/api/prisma/migrations/<timestamp>_e3_catalog/migration.sql`  
Crea todas las tablas anteriores en el orden: `Category`, `Collection`, `ProductCollection`, `Product`, `ProductCollection` FK, `Variant`, `ProductPhoto`, `StockAdjustment`, `StockReservation`.

### Índice Meilisearch

Índice: `products`  
Documento:

```json
{
  "id": "uuid",
  "name": "Zapatilla Running Negra",
  "slug": "zapatilla-running-negra",
  "description": "...",
  "price_list": 1299900,
  "status": "published",
  "category_id": "uuid",
  "category_slug": "mujer",
  "category_name": "Mujer",
  "featured": false,
  "in_stock": true,
  "colors": ["negro", "blanco"],
  "sizes": ["38", "39", "40", "41"],
  "cover_url": "https://minio:9000/catalog/...",
  "updated_at": "2026-01-01T00:00:00Z"
}
```

Configuración del índice (al iniciar el servicio):

```ts
// campos de búsqueda
searchableAttributes: ['name', 'description', 'category_name', 'colors', 'sizes']
// campos filtrables
filterableAttributes: ['status', 'category_id', 'category_slug', 'colors', 'sizes', 'in_stock', 'price_list', 'featured']
// campos ordenables
sortableAttributes: ['price_list', 'updated_at']
// tolerancia tipográfica: Meilisearch la activa por defecto
// sinónimos iniciales
synonyms: { 'remera': ['camiseta'], 'camiseta': ['remera'] }
```

---

## Decisiones

- ADR-001: Precio en centavos enteros
- ADR-002: Cola BullMQ `catalog` para indexación y eventos
- ADR-003: Concurrencia de reservas con `SELECT FOR UPDATE` en Prisma
- ADR-004: Degradación elegante hacia E4 API

---

## Observabilidad

**Logs (JSON estructurado con `correlationId`):**
- Cada request HTTP: nivel `info`, método, ruta, `statusCode`, duración en ms. Sin datos personales.
- Publicación de producto: nivel `info`, `product_id`, `status`.
- Ajuste de stock: nivel `info`, `variant_id`, `delta`, `reason`. Sin `created_by` en claro (solo UUID).
- Reserva de stock: nivel `info`, `reservation_id`, `variant_id`, `quantity`. Sin `order_id` en logs (es UUID externo, no personal).
- Error en job BullMQ: nivel `error`, job name, intento, mensaje de error.
- Expiración de reserva: nivel `info`, `reservation_id`, `variant_id`.
- E4 API no disponible: nivel `warn`, `product_id`, mensaje "E4 unavailable, returning price_final: null".

**Métricas (`/metrics`, formato Prometheus):**
- `catalog_http_requests_total{method, route, status_code}` — contador
- `catalog_http_request_duration_seconds{method, route}` — histograma
- `catalog_stock_reservations_total{status}` — contador (pending/confirmed/released/expired)
- `catalog_search_duration_seconds` — histograma de latencia de búsqueda en Meilisearch
- `catalog_indexing_jobs_total{status}` — contador (success/failed/retried)

**Salud:**
- `GET /health`: responde 200 `{ status: 'ok' }` siempre que el proceso esté vivo.
- `GET /health/ready`: chequea PostgreSQL (query `SELECT 1`), Redis (PING), Meilisearch (GET `/health`). Si alguno falla, 503 con el detalle del check fallido.

---

## Seguridad

| Amenaza | Protección |
|---------|-----------|
| Acceso no autenticado a endpoints `/admin/*` | `JwtAuthGuard` + `RolesGuard(admin)` en cada ruta; extrae el token de la cookie `access_token` (misma estrategia que E2) |
| Llamada externa a `/internal/stock/*` | Guard `InternalTokenGuard` que verifica `X-Internal-Token === INTERNAL_API_SECRET`; los endpoints internos no están en el OpenAPI público |
| Inyección en parámetros de búsqueda | Validación con class-validator/Zod en cada DTO; Meilisearch usa su API de filtros (no concatenación de texto) |
| Enumeración de productos draft/archived | Endpoints públicos filtran `status = published` en la query; el slug no revela IDs internos |
| Abuso de búsqueda y autocompletado | Rate limit heredado de E1 (NestJS Throttler): 100 req/min por IP en endpoints públicos |
| Upload de archivos maliciosos | Validación de MIME type (`image/jpeg`, `image/png`, `image/webp`) y tamaño máx. 5 MB; nombre del objeto en MinIO generado con UUID (no nombre original); sin metadatos EXIF enviados al cliente |
| Stock negativo por carrera | `SELECT FOR UPDATE` en transacción Prisma; stock_on_hand nunca baja de 0 |
| Ajuste de stock a valor negativo | Validación previa: `stock_on_hand + delta >= 0`; si no, 422 |
| Token interno expuesto en logs | `InternalTokenGuard` no loggea el valor del header; solo loggea si es válido o inválido |
| CORS | Configuración de E1; los endpoints internos solo son alcanzables desde la red Docker interna |
| Datos personales en logs | Ningún endpoint de catálogo procesa datos personales; `created_by` en ajuste de stock se loggea solo como UUID |

---

## Verificación

| CA | Prueba |
|----|--------|
| CA-1.1 | Test de integración: seed con 3 productos publicados en "Mujer" + 1 archivado; `GET /categories/mujer/products` devuelve 3 items y ninguno archivado |
| CA-1.2 | Test de integración: `GET /categories/mujer/products?order=price_asc`; verificar que `items[0].price_list <= items[1].price_list` |
| CA-1.3 | Tests de integración: uno por cada valor de `order` (price_desc, newest, best_seller); verificar orden del primer par de items |
| CA-1.4 | Test unitario: `GET /categories/mujer/products?page=999`; response 200, `items: []`, `total` correcto |
| CA-1.5 | Test de integración: seed con variantes de colores/talles; `GET /categories/mujer/products?color=negro&size=38`; todos los items cumplen ambos filtros |
| CA-1.6 | Test de integración: `GET /collections/:slug/products`; misma estructura que por categoría |
| CA-2.1 | Test de integración con Meilisearch real (Testcontainers): seed + indexación + `GET /search?q=zapatila negra`; resultado incluye "Zapatilla Running Negra" |
| CA-2.2 | Test de integración con Meilisearch: sinónimo "remera"/"camiseta" configurado; búsqueda "camiseta" devuelve productos con nombre "remera" |
| CA-2.3 | Test de integración: `GET /search/autocomplete?q=zap`; 5 o menos sugerencias; tiempo de respuesta < 200 ms (medido con `Date.now()`) |
| CA-2.4 | Test unitario: `GET /search?q=` devuelve 400 |
| CA-2.5 | Test de integración: `GET /search?q=zapatilla&category=mujer&color=negro`; items solo de categoría mujer y color negro; facetas con counts correctos |
| CA-3.1 | Test de integración: `GET /products/:slug` de producto publicado; response incluye todos los campos requeridos (variants, photos, seo_title, price_list, etc.) |
| CA-3.2 | Test de integración: `GET /products/no-existe` → 404; `GET /products/:slug-archivado` → 404 |
| CA-3.3 | Test unitario con mock de E4 que lanza error: `price_final` es `null`; response 200 |
| CA-3.4 | Test de integración: variante con stock_on_hand=0; `in_stock: false` en la respuesta |
| CA-3.5 | Test de integración: `GET /products/:slug` con foto cargada; `photos[0].url` tiene host de MinIO |
| CA-4.1 | Test de integración: seed con 3 productos featured; `GET /home`; `featured` tiene 3 items |
| CA-4.2 | Test de integración: `GET /home`; `collections` incluye colecciones activas con nombre, slug e image_url |
| CA-4.3 | Test de integración: seed con ventas (stock confirmado); `GET /home`; `best_sellers` ordenado por unidades vendidas |
| CA-4.4 | Test unitario: `GET /home` sin datos; secciones vacías, no error |
| CA-5.1 | Test de integración: `POST /admin/products` con token admin; 201, `status: "draft"` |
| CA-5.2 | Test de integración: `PATCH /admin/products/:id/publish`; 200, `status: "published"`; evento `product.updated` en cola |
| CA-5.3 | Test de integración: `PATCH /admin/products/:id/archive` desde published; 200, `status: "archived"`; ya no aparece en `/products` |
| CA-5.4 | Test unitario: body con `name: ""` y `price_list: -1`; 422 con lista de errores por campo |
| CA-5.5 | Test de integración: request sin cookie → 401; request con cookie de rol `customer` → 403 |
| CA-5.6 | Test de integración: `POST /admin/products/:id/photos` con imagen JPEG válida; 201, `url` con host MinIO |
| CA-5.7 | Test de integración: `PATCH /admin/products/:id/photos/order` con nuevo orden; `GET /products/:slug` devuelve fotos en nuevo orden |
| CA-6.1 | Test de integración: `POST /admin/products/:id/variants` con talla, color y SKU único; 201 |
| CA-6.2 | Test de integración: crear variante con SKU ya existente; 422 "SKU duplicado" |
| CA-6.3 | Test de integración: `PATCH /admin/variants/:id`; campos actualizados; evento `product.updated` en cola |
| CA-7.1 | Test de integración: `POST /admin/categories` con nombre y slug únicos; 201 |
| CA-7.2 | Test de integración: `POST /admin/categories` con slug existente; 422 "slug duplicado" |
| CA-7.3 | Test de integración: `POST /admin/collections` con `productId` opcional; 201 |
| CA-8.1 | Test de integración: ajuste con `delta: 5`, `reason: "inventario físico"`; stock_on_hand + 5; evento `stock.changed` en cola |
| CA-8.1 (back_in_stock) | Test de integración: variante con stock_on_hand=0; ajuste con `delta: 1`; eventos `stock.changed` Y `stock.back_in_stock` en cola |
| CA-8.2 | Test de integración: ajuste con `delta` que llevaría stock a negativo; 422 |
| CA-8.3 | Test unitario: `POST /admin/variants/:id/stock-adjustments` sin `reason`; 422 |
| CA-9.1 | **Test de concurrencia**: Testcontainers PostgreSQL; variante con stock_on_hand=1; dos requests simultáneos `POST /internal/stock/reserve`; exactamente una recibe 200 y la otra 409 |
| CA-9.2 | Test de integración: reserva pending → `confirm`; stock_reserved baja; status `confirmed` |
| CA-9.3 | Test de integración: reserva pending → `release`; stock_reserved baja; si stock pasa de 0 a >0, evento `stock.back_in_stock` |
| CA-9.4 | Test de integración: job BullMQ con delay; reserva expirada al vencer TTL; status `expired`; `stock.changed` emitido |
| CA-10.1 | Test de integración con Meilisearch real: publicar producto → esperar job BullMQ → `GET /search?q=<nombre>`; aparece en < 10 s (integración) |
| CA-10.2 | Test de integración: archivar producto → esperar job → verificar que no aparece en búsqueda |
| CA-10.3 | Test unitario del worker: Meilisearch lanza error en 3er intento; job marcado como failed; sin duplicación en 2 intentos anteriores |
| CA-10.4 | Test de integración: correr semilla → contar documentos en Meilisearch → 60 |
