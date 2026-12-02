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
├── controllers/
│   ├── catalog.controller.ts          # endpoints públicos /categories, /collections, /products, /home
│   ├── search.controller.ts           # /search, /search/autocomplete
│   ├── admin-catalog.controller.ts    # /admin/products, /admin/categories, /admin/collections
│   ├── admin-variants.controller.ts   # /admin/variants, /admin/products/:id/variants
│   └── internal-stock.controller.ts   # /internal/stock/*
├── services/
│   ├── catalog.service.ts             # listados, ficha de producto, home
│   ├── search.service.ts              # búsqueda y autocompletado en Meilisearch
│   ├── admin-catalog.service.ts       # gestión de productos, variantes, fotos, categorías
│   ├── stock.service.ts               # reservar/confirmar/liberar stock (SELECT FOR UPDATE)
│   └── pricing.client.ts              # llama a E4 API con degradación elegante
├── workers/
│   ├── indexing.processor.ts          # job catalog.index → Meilisearch
│   ├── events.processor.ts            # job catalog.event → otros módulos
│   └── expiration.processor.ts        # job catalog.expire-reservations (cada 60 s)
├── guards/
│   ├── internal-token.guard.ts        # valida X-Internal-Token
│   ├── jwt-auth.guard.ts              # cookie access_token (JWT)
│   └── roles.guard.ts                 # Roles('admin')
├── auth/
│   ├── access-token.cookie.ts
│   └── roles.decorator.ts
├── dto/
│   ├── create-product.dto.ts
│   ├── update-product.dto.ts
│   ├── create-variant.dto.ts
│   ├── update-variant.dto.ts
│   ├── create-category.dto.ts
│   ├── update-category.dto.ts
│   ├── create-collection.dto.ts
│   ├── update-collection.dto.ts
│   ├── photos-order.dto.ts
│   ├── admin-product-query.dto.ts
│   ├── stock-adjustment.dto.ts
│   ├── reserve-stock.dto.ts
│   └── product-query.dto.ts           # filtros, orden, paginación
└── seed/
    └── catalog.seed.ts                # 60 productos con variantes, stock y fotos
```

**Listo en `CatalogModule`:**
- Cola BullMQ `catalog` (jobs `catalog.index`, `catalog.event`, `catalog.expire-reservations`).
- `InternalTokenGuard` + `InternalStockController` con `@ApiExcludeController`.
- Índice Meilisearch `products` al arrancar (sinónimos `remera ↔ camiseta`).
- `GET /health/ready` (DB + Redis + Meilisearch).
- Endpoints públicos de listado: `CatalogController` + `CatalogService` + `PricingClient` + `ProductQueryDto`.
- Admin productos/fotos/categorías/colecciones: `AdminCatalogController` + `AdminCatalogService` + `MinioStorageService` + `JwtAuthGuard`/`RolesGuard(admin)`.
- `PrismaModule` global (`apps/api/src/prisma/`) para acceso a PostgreSQL con adapter `PrismaPg`.

**Pendiente en tareas siguientes:** ficha `/products/:slug`, búsqueda, admin variantes/stock, stock interno, workers y semilla.

### PricingClient (E4)

- Variable: `E4_API_URL` (vacía → `price_final: null` sin error).
- Contrato asumido: `GET {E4_API_URL}/prices?product_ids=id1,id2` → `{ items: [{ product_id, price_final }] }` o `{ prices: { [id]: number } }`.
- Timeout 3 s; cualquier fallo → `price_final: null` y log `warn`.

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
GET  /products/:slug                    → ProductDetail
GET  /search?q=...                      → { items, total, page, limit, facets }
GET  /search/autocomplete?q=...         → { suggestions: string[] }
GET  /home                              → { featured, collections, best_sellers } ✅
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
POST   /admin/products/:id/variants
PATCH  /admin/variants/:id
DELETE /admin/variants/:id
POST   /admin/variants/:id/stock-adjustments
```

Al publicar/archivar: se encolan `catalog.index` y `catalog.event` (`product.updated`).
Sin variantes no se puede publicar (422). Fotos: magic bytes jpeg/png/webp (no se confía en el Content-Type del cliente), máx. 5 MB, EXIF/metadatos strippeados antes de MinIO, `alt` ≤ 200, clave `products/<product_id>/<uuid>.<ext>`.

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

### POST /admin/variants/:id/stock-adjustments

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

- Índice: `products`
- Documento: ver `specs/e3-api/especificacion.md` → sección Datos → Índice Meilisearch.
- Sinónimos configurados al iniciar: `remera ↔ camiseta`.
- Latencia objetivo de búsqueda: p95 < 300 ms; autocompletado p95 < 200 ms.

---

## Observabilidad

- Logs: JSON estructurado; `correlationId` en cada log de request y de job.
- Salud: `GET /health` y `GET /health/ready` (chequea DB, Redis, Meilisearch).
- Métricas: `GET /metrics` (Prometheus).
- Dónde ver los logs en local: `docker compose logs api -f | grep '"module":"catalog"'`

---

## Contratos que respeta

- `docs/handoff/plataforma.md` (E1): estructura del monorepo, puertos, configuración de NestJS, BullMQ, Redis, MinIO.

## Contratos que deja para otros módulos

- **E3 WEB**: todos los endpoints públicos de arriba; tipos en `packages/contracts/src/catalog/`.
- **E4 API**: recibe eventos `product.updated` de la cola `catalog`; provee `price_final` a través de `E4_API_URL`.
- **E5 API**: usa los endpoints públicos del catálogo (product, variants, stock).
- **E6 API (Checkout)**: usa `/internal/stock/reserve`, `/internal/stock/confirm/:id`, `/internal/stock/release/:id` con `X-Internal-Token`.
- **E8 API, E9 API**: consumen eventos `product.updated`, `stock.changed`, `stock.back_in_stock` desde la cola `catalog`.
- **E10 API (Backoffice)**: usa todos los endpoints `/admin/*`.
