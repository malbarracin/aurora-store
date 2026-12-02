# Handoff — E3 API Catálogo y búsqueda

Módulo NestJS en `apps/api/src/modules/catalog/`.  
Tipos compartidos en `packages/contracts/src/catalog/`.  
Migraciones en `apps/api/prisma/migrations/`.

---

## Variables de entorno (`.env.example`)

```bash
# MinIO
MINIO_ENDPOINT=localhost
MINIO_PORT=9000
MINIO_USE_SSL=false
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_CATALOG_BUCKET=catalog

# Meilisearch
MEILISEARCH_HOST=http://localhost:7700
MEILISEARCH_API_KEY=masterKey

# E4 API (opcional: si está vacío, price_final = null)
E4_API_URL=

# Servicio interno (compartido con E6)
INTERNAL_API_SECRET=changeme-internal-secret

# JWT de acceso (cookie access_token; misma clave que cuentas/E2)
JWT_ACCESS_SECRET=changeme-jwt-access-secret

# Home
HOME_FEATURED_MAX=12
HOME_BEST_SELLERS_MAX=8
```

---

## Estructura del módulo

```
apps/api/src/modules/catalog/
├── catalog.module.ts
├── catalog.constants.ts               # cola, jobs, índice Meilisearch, sinónimos
├── controllers/
│   ├── catalog.controller.ts          # /categories, /collections, /products, /home
│   ├── search.controller.ts           # /search, /search/autocomplete
│   ├── ready.controller.ts            # GET /health/ready (DB + Redis + Meilisearch)
│   ├── admin-catalog.controller.ts    # /admin/products, /admin/categories, /admin/collections
│   ├── admin-variants.controller.ts   # /admin/variants, /admin/products/:id/variants
│   └── internal-stock.controller.ts   # /internal/stock/* (@ApiExcludeController)
├── services/
│   ├── catalog.service.ts             # listados, ficha, home
│   ├── search.service.ts              # búsqueda y autocompletado (ProductSearchDocument)
│   ├── meilisearch-index.service.ts   # crea índice `products` y settings al arrancar
│   ├── admin-catalog.service.ts       # productos, variantes, fotos, categorías, colecciones
│   ├── stock.service.ts               # reservar/confirmar/liberar (SELECT FOR UPDATE)
│   ├── pricing.client.ts              # E4 con degradación elegante
│   ├── minio-storage.service.ts       # fotos en bucket catalog
│   ├── minio-url.ts                   # URL pública de objetos
│   └── variant-stock.ts               # stock_available / in_stock / low_stock
├── workers/
│   ├── indexing.processor.ts          # @Processor('catalog'); despacha por job.name
│   ├── events.processor.ts            # catalog.event
│   └── expiration.processor.ts        # catalog.expire-reservations (scheduler 60 s)
├── guards/
│   ├── internal-token.guard.ts        # X-Internal-Token
│   ├── jwt-auth.guard.ts              # cookie access_token
│   └── roles.guard.ts                 # Roles('admin')
├── auth/
│   ├── access-token.cookie.ts
│   ├── current-user.decorator.ts
│   └── roles.decorator.ts
├── dto/
│   ├── product-query.dto.ts           # filtros listados públicos
│   ├── search-query.dto.ts            # q + filtros de /search y autocomplete
│   ├── create-product.dto.ts / update-product.dto.ts
│   ├── create-variant.dto.ts / update-variant.dto.ts
│   ├── create-category.dto.ts / update-category.dto.ts
│   ├── create-collection.dto.ts / update-collection.dto.ts
│   ├── associate-collection-product.dto.ts
│   ├── photos-order.dto.ts
│   ├── admin-product-query.dto.ts
│   ├── stock-adjustment.dto.ts
│   └── reserve-stock.dto.ts
├── utils/
│   └── image-upload.ts               # magic bytes, máx. 5 MB, strip EXIF
└── seed/
    ├── catalog.seed.ts                # 60 productos con variantes, stock y fotos
    ├── catalog-data.ts                # definiciones determinísticas (15×4)
    └── placeholder-image.ts           # PNG sintético local (libre de derechos)
```

Tipos compartidos: `packages/contracts/src/catalog/index.ts` (`Category`, `Collection`, `ProductCard`, `ProductDetail`, `ProductVariant`, `ProductPhoto`, `Facets`, `StockReserveRequest` / `StockReserveResponse`, `StockOkResponse`, `StockAdjustmentResult`).

**Listo en `CatalogModule`:**
- Cola BullMQ `catalog` (jobs `catalog.index`, `catalog.event`, `catalog.expire-reservations`).
- `InternalTokenGuard` + `InternalStockController` con `@ApiExcludeController`.
- Índice Meilisearch `products` al arrancar (sinónimos `remera ↔ camiseta`).
- `GET /health/ready` (DB + Redis + Meilisearch).
- Endpoints públicos de listado y home: `CatalogController` + `CatalogService` + `PricingClient` + `ProductQueryDto`.
- **Ficha** `GET /products/:slug` (variants, photos, collections, SEO, `price_list` / `price_final`).
- **Búsqueda** `GET /search` + `GET /search/autocomplete` (`SearchController` + `SearchService`).
- Admin productos/fotos/categorías/colecciones: `AdminCatalogController` + `AdminCatalogService` + `MinioStorageService` + `JwtAuthGuard`/`RolesGuard(admin)`.
- `PrismaModule` global (`apps/api/src/prisma/`) para acceso a PostgreSQL con adapter `PrismaPg`.

**Listo — stock interno:** `StockService` + `InternalStockController` (`POST /internal/stock/reserve|confirm|release`) con `SELECT FOR UPDATE`, TTL 15 min y eventos `stock.changed` / `stock.back_in_stock`. `expirePendingReservations()` listo para el worker.

**Listo — admin variantes/stock:** `AdminVariantsController` + métodos en `AdminCatalogService` (SKU único, ajustes con `SELECT FOR UPDATE`, delete con limpieza de ajustes/reservas).

**Listo — workers BullMQ:**
- `IndexingProcessor` (`@Processor('catalog')`): despacha por nombre de job; `catalog.index` hace upsert/delete en Meilisearch (`addDocuments` por `id`, sin duplicar en reintentos); `attempts: 3`, backoff exponencial 1 s.
- `EventsProcessor`: valida y registra `product.updated` / `stock.changed` / `stock.back_in_stock` (payload listo para E8/E9).
- `ExpirationProcessor`: `upsertJobScheduler` cada 60 s → `catalog.expire-reservations` → `StockService.expirePendingReservations()`.

**Listo — semilla:** `seedCatalog` / `pnpm --filter @aurora/api seed:catalog` (también `pnpm db:seed`). 60 productos published (15 Mujer / Hombre / Niños / Accesorios), ≥2 variantes con stock, foto PNG local en MinIO `catalog` (`products/<product_id>/<uuid>.png`), encola `catalog.index` e indexa en Meilisearch de forma síncrona (idempotente por slug/SKU).

### PricingClient (E4)

- Variable: `E4_API_URL` (vacía → `price_final: null` sin error).
- Contrato asumido: `GET {E4_API_URL}/prices?product_ids=id1,id2` → `{ items: [{ product_id, price_final }] }` o `{ prices: { [id]: number } }`.
- Timeout 500 ms (ADR-004); cualquier fallo → `price_final: null` y log `warn`.
- Listados y búsqueda usan `getFinalPrices` (una llamada batch por página); la ficha usa `getPriceFinal`.

### Query de listados

| Param | Valores / notas |
| --- | --- |
| `category`, `collection` | slug |
| `color`, `size` | case-insensitive sobre variantes |
| `min_price`, `max_price` | centavos ARS |
| `order` | `price_asc` \| `price_desc` \| `newest` \| `best_seller` \| `relevance` |
| `page` | default 1 |
| `limit` | default 20, máx. 100 (se trunca) |

`best_seller` / home `best_sellers` cuentan unidades de `StockReservation` con status `confirmed`.

### Filtros de `/search`

`q` (obligatorio), `category`, `color`, `size`, `min_price`, `max_price`, `in_stock`, `page`, `limit`. El filtro `collection` no se expone todavía: el índice Meilisearch aún no tiene `collection_slugs` filtrable (queda para cuando el worker de indexación lo agregue).

---

## Rutas disponibles

### Públicas (sin autenticación)

```
GET  /categories                        → { items: Category[] }          ✅
GET  /categories/:slug/products         → { items, total, page, limit, facets } ✅
GET  /collections                       → { items: Collection[] }        ✅
GET  /collections/:slug                 → Collection                     ✅
GET  /collections/:slug/products        → { items, total, page, limit, facets } ✅
GET  /products                          → { items, total, page, limit, facets } ✅
GET  /products/:slug                    → ProductDetail                  ✅
GET  /search?q=...                      → { items, total, page, limit, facets } ✅
GET  /search/autocomplete?q=...         → { suggestions: string[] }      ✅
GET  /home                              → { featured, collections, best_sellers } ✅
GET  /health/ready                      → { status, checks: { db, redis, meilisearch } } ✅
```

### Administración (cookie `access_token`, rol `admin`)

```
POST   /admin/categories                 ✅
PATCH  /admin/categories/:id             ✅
POST   /admin/collections                ✅
PATCH  /admin/collections/:id            ✅
POST   /admin/collections/:id/products   ✅
DELETE /admin/collections/:id/products/:productId ✅
GET    /admin/products                   ✅
POST   /admin/products                   ✅
GET    /admin/products/:id               ✅
PATCH  /admin/products/:id               ✅
PATCH  /admin/products/:id/publish       ✅
PATCH  /admin/products/:id/archive       ✅
POST   /admin/products/:id/photos        ✅ (multipart/form-data, campo: file → MinIO)
PATCH  /admin/products/:id/photos/order  ✅
DELETE /admin/products/:id/photos/:photoId ✅
POST   /admin/products/:id/variants      ✅
PATCH  /admin/variants/:id               ✅
DELETE /admin/variants/:id               ✅
POST   /admin/variants/:id/stock-adjustments ✅
```

Al publicar/archivar: se encolan `catalog.index` y `catalog.event` (`product.updated`).
Sin variantes no se puede publicar (422). Fotos: magic bytes jpeg/png/webp (no se confía en el Content-Type del cliente), máx. 5 MB, EXIF/metadatos strippeados antes de MinIO, `alt` ≤ 200, clave `products/<product_id>/<uuid>.<ext>`.
Variantes: SKU único global (422 `"SKU duplicado"`); `PATCH` encola `product.updated` + `catalog.index`. Ajustes de stock: `delta ≠ 0`, `reason` obligatorio (1–200), `stock_on_hand` no puede quedar negativo ni por debajo de `stock_reserved` (bloqueo `SELECT FOR UPDATE`); registra `StockAdjustment`; encola `catalog.index` + `stock.changed`; si el disponible pasa de 0 a >0 también `stock.back_in_stock`.

### Interna (header `X-Internal-Token`)

```
POST  /internal/stock/reserve
POST  /internal/stock/confirm/:reservationId
POST  /internal/stock/release/:reservationId
```

---

## Ejemplos de llamadas

### GET /categories

**Response 200:**
```json
{
  "items": [
    {
      "id": "c1...",
      "name": "Mujer",
      "slug": "mujer",
      "description": "Catálogo mujer",
      "image_url": null
    }
  ]
}
```

### GET /categories/mujer/products?order=price_asc&color=negro&size=38&page=1&limit=20

**Response 200:**
```json
{
  "items": [
    {
      "id": "p1...",
      "name": "Remera Básica",
      "slug": "remera-basica",
      "price_list": 500000,
      "price_final": null,
      "featured": true,
      "in_stock": true,
      "cover_url": "http://localhost:9000/catalog/products/cheap/a.jpg",
      "category": { "id": "c1...", "name": "Mujer", "slug": "mujer" }
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 20,
  "facets": {
    "category": [{ "value": "mujer", "label": "Mujer", "count": 1 }],
    "color": [{ "value": "negro", "count": 1 }],
    "size": [{ "value": "38", "count": 1 }],
    "price_ranges": [{ "min": 0, "max": 500000, "count": 1 }]
  }
}
```

**Response 404 (slug inexistente):**
```json
{
  "code": "NOT_FOUND",
  "message": "Categoría no encontrada",
  "correlationId": "uuid"
}
```

### GET /home

**Response 200:**
```json
{
  "featured": [ /* ProductCard[] ≤ HOME_FEATURED_MAX */ ],
  "collections": [
    {
      "id": "col1...",
      "name": "Nueva temporada",
      "slug": "nueva-temporada",
      "active": true,
      "image_url": "http://img/col.jpg"
    }
  ],
  "best_sellers": [ /* ProductCard[] ≤ HOME_BEST_SELLERS_MAX */ ]
}
```

### GET /products/zapatilla-running-negra

**Response 200:**
```json
{
  "id": "a1b2c3d4-...",
  "name": "Zapatilla Running Negra",
  "slug": "zapatilla-running-negra",
  "status": "published",
  "price_list": 1299900,
  "price_final": 1169910,
  "featured": false,
  "in_stock": true,
  "cover_url": "http://localhost:9000/catalog/products/a1b2c3d4/foto1.jpg",
  "category": { "id": "...", "name": "Mujer", "slug": "mujer" },
  "description": "Zapatilla de running ligera y transpirable.",
  "variants": [
    {
      "id": "v1...",
      "sku": "ZRN-38-NGR",
      "color": "negro",
      "size": "38",
      "stock_on_hand": 5,
      "stock_reserved": 1,
      "stock_available": 4,
      "in_stock": true,
      "low_stock": false
    }
  ],
  "photos": [
    { "id": "p1...", "url": "http://localhost:9000/catalog/products/a1b2c3d4/foto1.jpg", "alt": "Vista lateral", "position": 0 }
  ],
  "collections": [],
  "seo_title": "Zapatilla Running Negra | Aurora Store",
  "seo_description": "Zapatilla de running ligera, transpirable y con amortiguación. Disponible en talles 36-42.",
  "seo_image": "http://localhost:9000/catalog/products/a1b2c3d4/seo.jpg"
}
```

**Response 404:**
```json
{
  "statusCode": 404,
  "message": "Producto no encontrado",
  "correlationId": "uuid"
}
```

### GET /search?q=zapatila negra

**Response 200:**
```json
{
  "items": [ /* ProductCard[] */ ],
  "total": 8,
  "page": 1,
  "limit": 20,
  "facets": {
    "category": [{ "value": "mujer", "label": "Mujer", "count": 5 }, { "value": "hombre", "label": "Hombre", "count": 3 }],
    "color": [{ "value": "negro", "count": 8 }],
    "size": [{ "value": "38", "count": 4 }, { "value": "39", "count": 6 }],
    "price_ranges": []
  }
}
```

**Response 400 (q vacío):**
```json
{
  "statusCode": 400,
  "message": "El parámetro q es obligatorio",
  "correlationId": "uuid"
}
```

### POST /internal/stock/reserve

**Request:**
```json
{
  "variant_id": "v1...",
  "quantity": 1,
  "order_id": "ord-123..."
}
```

**Response 200:**
```json
{
  "reservation_id": "res-abc...",
  "expires_at": "2026-01-01T12:15:00Z"
}
```

**Response 409 (stock insuficiente):**
```json
{
  "statusCode": 409,
  "message": "Stock insuficiente para la variante solicitada",
  "correlationId": "uuid"
}
```

**Headers:** `X-Internal-Token: ${INTERNAL_API_SECRET}`

### POST /internal/stock/confirm/:reservationId

**Response 200:**
```json
{ "ok": true }
```

**Response 409 (ya expirada / liberada / confirmada):**
```json
{
  "statusCode": 409,
  "message": "La reserva no está pendiente o ya expiró",
  "correlationId": "uuid"
}
```

### POST /internal/stock/release/:reservationId

**Response 200:**
```json
{ "ok": true }
```

Si el disponible de la variante pasa de 0 a >0, se encola además `stock.back_in_stock` en la cola `catalog` (job `catalog.event`).

### POST /admin/products (cookie access_token, rol admin)

```bash
curl -X POST http://localhost:4000/admin/products \
  -H 'Content-Type: application/json' \
  -b 'access_token=<jwt-admin>' \
  -d '{"name":"Zapatilla Running","price_list":1299900,"category_id":"<uuid>"}'
```

**Response 201:** producto con `status: "draft"`.

### PATCH /admin/products/:id/publish

```bash
curl -X PATCH http://localhost:4000/admin/products/<id>/publish \
  -b 'access_token=<jwt-admin>'
```

**Response 200:** `status: "published"`; jobs `catalog.index` + `catalog.event` (`product.updated`) encolados.

### POST /admin/products/:id/photos

```bash
curl -X POST http://localhost:4000/admin/products/<id>/photos \
  -b 'access_token=<jwt-admin>' \
  -F 'file=@cover.jpg;type=image/jpeg'
```

**Response 201:** `{ "id": "...", "url": "http://localhost:9000/catalog/products/<id>/<uuid>.jpg", "alt": null, "position": 0 }`

### POST /admin/categories

```bash
curl -X POST http://localhost:4000/admin/categories \
  -H 'Content-Type: application/json' \
  -b 'access_token=<jwt-admin>' \
  -d '{"name":"Mujer","slug":"mujer"}'
```

**Response 201:** categoría creada. Slug duplicado → 422 `"slug duplicado"`.

### POST /admin/collections

```bash
curl -X POST http://localhost:4000/admin/collections \
  -H 'Content-Type: application/json' \
  -b 'access_token=<jwt-admin>' \
  -d '{"name":"Nueva temporada","slug":"nueva-temporada","productId":"<uuid-opcional>"}'
```

**Response 201:** colección con `active: true` por defecto.

### POST /admin/products/:id/variants

```bash
curl -X POST http://localhost:4000/admin/products/<product-id>/variants \
  -H 'Content-Type: application/json' \
  -b 'access_token=<jwt-admin>' \
  -d '{"sku":"ZAP-NEG-38","color":"negro","size":"38"}'
```

**Response 201:**
```json
{
  "id": "v1...",
  "sku": "ZAP-NEG-38",
  "color": "negro",
  "size": "38",
  "stock_on_hand": 0,
  "stock_reserved": 0,
  "stock_available": 0,
  "in_stock": false,
  "low_stock": false
}
```

SKU duplicado → 422 `"SKU duplicado"` (también ante carrera P2002). Jobs `catalog.index` + `catalog.event` (`product.updated`) encolados.

### PATCH /admin/variants/:id

```bash
curl -X PATCH http://localhost:4000/admin/variants/<variant-id> \
  -H 'Content-Type: application/json' \
  -b 'access_token=<jwt-admin>' \
  -d '{"color":"blanco","size":"39"}'
```

**Response 200:** variante actualizada; jobs `catalog.index` + `catalog.event` (`product.updated`) encolados.

### DELETE /admin/variants/:id

```bash
curl -X DELETE http://localhost:4000/admin/variants/<variant-id> \
  -b 'access_token=<jwt-admin>'
```

**Response 204.** Borra en transacción los `StockAdjustment` y las reservas no `pending`, luego la variante; encola `catalog.index` + `catalog.event` (`product.updated`). Si hay reservas `pending` → 422 `"No se puede eliminar la variante: tiene reservas pendientes"`.

### POST /admin/variants/:id/stock-adjustments

```bash
curl -X POST http://localhost:4000/admin/variants/<variant-id>/stock-adjustments \
  -H 'Content-Type: application/json' \
  -b 'access_token=<jwt-admin>' \
  -d '{"delta":-2,"reason":"merma por revisión de inventario físico"}'
```

**Request:**
```json
{
  "delta": -2,
  "reason": "merma por revisión de inventario físico"
}
```

**Response 201:**
```json
{
  "adjustment_id": "adj-...",
  "variant_id": "v1...",
  "delta": -2,
  "reason": "merma por revisión de inventario físico",
  "stock_on_hand": 3,
  "created_at": "2026-01-01T10:00:00Z"
}
```

Stock resultante negativo → 422 `"El stock resultante no puede ser negativo"`. Sin `reason` → 422 `"El motivo es obligatorio"`.

---

## Eventos de dominio

Cola BullMQ: **`catalog`**

| Nombre del job | Evento | Payload |
|----------------|--------|---------|
| `catalog.event` | `product.updated` | `{ event, product_id, status, updated_at }` |
| `catalog.event` | `stock.changed` | `{ event, variant_id, product_id, stock_available, updated_at }` |
| `catalog.event` | `stock.back_in_stock` | `{ event, variant_id, product_id, updated_at }` |

Los workers de E9 API y E8 API se suscriben a la cola `catalog` procesando jobs de tipo `catalog.event`.

---

## Meilisearch

- Índice: `products` (primaryKey `id`)
- Sinónimos al arrancar (`MeilisearchIndexService`): `remera ↔ camiseta`
- Searchable: `name`, `description`, `category_name`, `colors`, `sizes`
- Filterable: `status`, `category_id`, `category_slug`, `colors`, `sizes`, `in_stock`, `price_list`, `featured`
- Sortable: `price_list`, `updated_at`
- Latencia objetivo: búsqueda p95 < 300 ms; autocompletado p95 < 200 ms

Documento indexado (`ProductSearchDocument`):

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
  "colors": ["negro"],
  "sizes": ["38", "39"],
  "cover_url": "http://localhost:9000/catalog/products/.../....png",
  "updated_at": "2026-01-01T00:00:00.000Z"
}
```

Operación local (reindexar, cola BullMQ, diagnóstico de reservas): [`docs/operacion/catalogo.md`](../operacion/catalogo.md).

---

## Observabilidad

- Logs: JSON estructurado; `correlationId` en cada log de request y de job.
- Salud: `GET /health` (DB + Redis) y `GET /health/ready` (DB + Redis + Meilisearch → `{ status, checks }`).
- Métricas: `GET /metrics` (Prometheus).
- Logs en local: la API corre con `pnpm dev` (no hay servicio `api` en Compose). Filtrá la salida del proceso o `pnpm --filter @aurora/api dev` buscando `catalog`.

---

## Contratos que respeta

- `docs/handoff/plataforma.md` (E1): estructura del monorepo, puertos, configuración de NestJS, BullMQ, Redis, MinIO.

## Contratos que deja para otros módulos

- **E3 WEB**: todos los endpoints públicos de arriba; tipos en `packages/contracts/src/catalog/`.
- **E4 API**: recibe eventos `product.updated` de la cola `catalog`; provee `price_final` a través de `E4_API_URL` (cliente con timeout 500 ms; listados y búsqueda hacen batch por página con `product_ids`).
- **E5 API**: usa los endpoints públicos del catálogo (product, variants, stock).
- **E6 API (Checkout)**: usa `/internal/stock/reserve`, `/internal/stock/confirm/:id`, `/internal/stock/release/:id` con `X-Internal-Token`.
- **E8 API, E9 API**: consumen eventos `product.updated`, `stock.changed`, `stock.back_in_stock` desde la cola `catalog`.
- **E10 API (Backoffice)**: usa todos los endpoints `/admin/*`.

## Workers BullMQ (cola `catalog`)

| Job | Processor | Comportamiento |
|-----|-----------|----------------|
| `catalog.index` | `IndexingProcessor` | Carga producto; si `published` → upsert documento Meilisearch; si `archived`/`draft`/ausente → `deleteDocument`. Reintentos: 3, backoff exponencial 1 s; upsert por `id` evita duplicados. |
| `catalog.event` | `EventsProcessor` | Valida payload y loguea el evento de dominio (`product.updated`, `stock.changed`, `stock.back_in_stock`). |
| `catalog.expire-reservations` | `ExpirationProcessor` | Scheduler cada 60 s; llama `expirePendingReservations()` (status `expired`, libera `stock_reserved`, encola `stock.changed`). |

Ejemplo de payload indexación:

```json
{ "product_id": "uuid-del-producto" }
```

Ejemplo de evento:

```json
{ "event": "product.updated", "product_id": "uuid", "status": "published", "updated_at": "2026-01-01T00:00:00.000Z" }
```

Cómo probar workers:

```bash
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/catalog/workers
```

## Semilla del catálogo

| Comando | Qué hace |
| --- | --- |
| `pnpm --filter @aurora/api seed:catalog` | Ejecuta `apps/api/src/modules/catalog/seed/catalog.seed.ts` |
| `pnpm db:seed` | Misma semilla vía `prisma/seed.ts` |

Requisitos: Postgres, Redis, Meilisearch y MinIO levantados (`docker compose up -d --wait`) y migraciones aplicadas.

Tras la semilla:

```bash
curl -s 'http://localhost:4000/search?q=zapatilla' | jq '.total'
curl -s 'http://localhost:4000/search?q=zapatila%20negra' | jq '.items[].name'
```

Fotos: placeholder PNG sintético embebido en `placeholder-image.ts` (origen `local:…`, no depende de un CDN externo).

## Qué falta o queda para después

- Filtro `collection` en `GET /search` (requiere atributo filtrable en el índice).
- Cache de `price_final` si E4 está lento (el cliente ya hace batch por página vía `product_ids`).
