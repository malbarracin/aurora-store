# E4 API — Motor de precios y campañas — especificación técnica

Requerimientos: `specs/e4-api/requerimientos.md`

---

## Alcance

**Incluye:**
- `POST /pricing/products` — precio final de uno o varios productos/variantes (batch ≤ 50)
- `POST /pricing/cart` — precio completo del carrito con cupón y envío
- `POST /coupons/validate` — validación de cupón (rate-limited)
- `GET /campaigns/active`, `GET /campaigns/upcoming`, `GET /campaigns/:slug`
- `GET /offers` — productos con descuento vigente, ordenados por `discount_pct` desc
- Estado en vivo de ofertas relámpago (`flash.units_left`, `flash.ends_at`)
- Gestión admin: `/admin/discounts`, `/admin/campaigns`, `/admin/coupons`, `/admin/flash-offers`, `/admin/discounts/import`, `/admin/pricing/preview`
- Tipos de descuento: directo (porcentaje / monto fijo), por cantidad (3x2, 2° al 50 %), cupón, envío gratis, cuotas sin interés
- Eventos de dominio: `campaign.started`, `campaign.ended`, `flash_offer.sold_out`, `price.dropped`
- Módulo NestJS `promotions` con cola BullMQ `promotions`
- Contratos Zod en `packages/contracts/src/promotions/`
- Semilla con Black Friday de ejemplo (activable con reloj simulado)
- `docs/handoff/promotions-api.md`

**No incluye:**
- Pantallas (E4 WEB, E10 WEB backoffice)
- Puntos, cashback o precios mayoristas
- Integración real con procesadores de pago para cuotas
- Lógica de pedidos o confirmación de pago (es E6 API)

---

## Contratos

### Convenciones

- Dinero: **centavos enteros ARS** (`Int`). `price_list: 1299900` = $12.999,00 ARS.
- Error estándar: `{ code, message, correlationId, details? }` (igual que el resto de la plataforma).
- Autenticación admin: cookie `access_token` (JWT, igual que el módulo `catalog`).
- Roles para gestión: `admin` y `marketing`; eliminar campañas pasadas y configurar cuotas: solo `admin`.
- Rate limit en `POST /coupons/validate`: 20 req / 60 s por IP. Respuesta 429 con `Retry-After`.

---

### POST /pricing/products

Calcula el precio final de uno o varios productos o variantes. Cubre HU-1, HU-7.

**Pedido:**
```json
{
  "items": [
    { "product_id": "uuid", "variant_id": "uuid|null", "price_list": 1299900 }
  ]
}
```

`items`: array de 1 a 50 elementos. `price_list` en centavos; si se omite, el motor lo consulta a E3 API. `variant_id` opcional: si se envía, el motor evalúa descuentos de variante además de producto/categoría.

**Respuesta 200:**
```json
{
  "items": [
    {
      "product_id": "uuid",
      "variant_id": "uuid|null",
      "price_list": 1299900,
      "price_final": 909930,
      "price_before": 1299900,
      "discount_pct": 30.00,
      "ribbon": "30 % OFF",
      "installments": [
        { "count": 3, "amount": 303310 },
        { "count": 6, "amount": 151655 }
      ],
      "flash": { "units_left": 5, "ends_at": "2026-11-30T03:00:00Z" },
      "breakdown": [
        { "type": "campaign_discount", "label": "Black Friday", "discount_pct": 30, "applied": true },
        { "type": "category_discount", "label": "Mujer 20%", "discount_pct": 20, "applied": false, "reason": "superado por campaña" }
      ]
    }
  ]
}
```

Cuando el product_id no existe: el ítem incluye `"error": "NOT_FOUND"` y no interrumpe los demás (CA-1.7).

Cuando el descuento supera el tope del 10 %: `price_final` = `floor(price_list * 0.10)`; `breakdown` incluye `{ type: "cap", label: "tope 90 %", applied: true }` (CA-1.4).

`price_before`: `null` si el precio de lista no estuvo vigente en los últimos 30 días (CA-1.6, RN-4).

`installments`: vacío si no hay cuotas configuradas (CA-7.2).

**Errores:**
| Código HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `BAD_REQUEST` | `items` vacío o más de 50 |
| 401 | `UNAUTHORIZED` | — (endpoint público, no aplica) |

---

### POST /pricing/cart

Calcula el precio completo de un carrito. Cubre HU-2.

**Pedido:**
```json
{
  "items": [
    { "product_id": "uuid", "variant_id": "uuid", "quantity": 3, "price_list": 500000 }
  ],
  "coupon_code": "BFRIDAY30",
  "postal_code": "1001"
}
```

`coupon_code` y `postal_code` son opcionales.

**Respuesta 200:**
```json
{
  "line_items": [
    {
      "product_id": "uuid",
      "variant_id": "uuid",
      "quantity": 3,
      "qty_charged": 2,
      "price_list": 500000,
      "price_unit": 500000,
      "price_line": 1000000,
      "discounts": [],
      "promotions": [{ "type": "3x2", "label": "3x2", "saved": 500000 }],
      "flash": null
    }
  ],
  "subtotal": 1000000,
  "discounts": [],
  "promotions": [{ "type": "3x2", "label": "3x2", "saved": 500000 }],
  "coupon": {
    "code": "BFRIDAY30",
    "applied": false,
    "reason": "NOT_COMBINABLE"
  },
  "shipping": { "free": false, "amount": 150000, "missing_for_free": 0 },
  "total": 1150000,
  "installments": [{ "count": 3, "amount": 383333 }, { "count": 6, "amount": 191666 }]
}
```

Nota sobre redondeo de cuotas: `floor(total / count)`; los centavos restantes se suman a la última cuota (RN-9, caso borde documentado en requerimientos).

**Errores:**
| Código HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `EMPTY_CART` | `items` vacío (CA-2.7) |
| 400 | `BAD_REQUEST` | datos inválidos |

---

### POST /coupons/validate

Valida un cupón para un subtotal y cliente. Cubre HU-3. Rate-limited (20 req / 60 s / IP).

**Pedido:**
```json
{
  "code": "BFRIDAY30",
  "subtotal": 700000,
  "customer_id": "uuid"
}
```

`customer_id` opcional; necesario para verificar usos por cliente y primera compra.

**Respuesta 200:**
```json
{
  "valid": true,
  "discount_type": "percentage",
  "discount_value": 30,
  "discount_amount": 210000
}
```

```json
{
  "valid": false,
  "reason": "BELOW_MINIMUM",
  "missing_amount": 300000
}
```

Razones posibles: `NOT_FOUND`, `EXPIRED`, `MAX_USES_REACHED`, `CUSTOMER_MAX_USES_REACHED`, `FIRST_PURCHASE_ONLY`, `BELOW_MINIMUM`, `NOT_COMBINABLE`, `NO_ELIGIBLE_ITEMS`.

**Errores:**
| Código HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `BAD_REQUEST` | datos inválidos |
| 429 | `TOO_MANY_REQUESTS` | rate limit superado (CA-3.8) |

---

### GET /campaigns/active

Lista campañas activas ahora. Cubre HU-4 (CA-4.1, CA-4.2, CA-4.3).

**Respuesta 200:**
```json
{
  "items": [
    {
      "id": "uuid",
      "name": "Black Friday",
      "slug": "black-friday",
      "starts_at": "2026-11-29T03:00:00Z",
      "ends_at": "2026-11-30T03:00:00Z",
      "banner": {
        "image_url": "/images/black-friday.jpg",
        "text": "Hasta 50 % OFF en toda la tienda",
        "href": "/campanas/black-friday"
      },
      "theme": "black_friday",
      "status": "active"
    }
  ]
}
```

---

### GET /campaigns/upcoming

Lista campañas con `starts_at` entre ahora y los próximos 7 días. Cubre CA-4.4.

Respuesta 200: igual estructura que `/campaigns/active`, con `status: "upcoming"`.

---

### GET /campaigns/:slug

Detalle de una campaña con sus productos y descuentos. Cubre CA-4.5, CA-4.6.

**Respuesta 200:**
```json
{
  "id": "uuid",
  "name": "Black Friday",
  "slug": "black-friday",
  "starts_at": "2026-11-29T03:00:00Z",
  "ends_at": "2026-11-30T03:00:00Z",
  "banner": { "image_url": "...", "text": "...", "href": "..." },
  "theme": "black_friday",
  "status": "active",
  "non_combinable": false,
  "products": [
    {
      "product_id": "uuid",
      "price_list": 1299900,
      "price_final": 909930,
      "discount_pct": 30.00,
      "ribbon": "30 % OFF",
      "flash": { "units_left": 5, "ends_at": "2026-11-30T03:00:00Z" }
    }
  ]
}
```

**Errores:**
| Código HTTP | `code` | Cuándo |
|---|---|---|
| 404 | `NOT_FOUND` | slug inexistente (CA-4.6) |

---

### GET /offers

Todos los productos con descuento vigente hoy, ordenados por `discount_pct` desc. Cubre CA-4.7, CA-5.1.

**Query params:** `page` (default 1), `limit` (default 20, máx. 100), `category` (slug, opcional).

**Respuesta 200:**
```json
{
  "items": [
    {
      "product_id": "uuid",
      "name": "Zapatilla Running",
      "slug": "zapatilla-running",
      "price_list": 1299900,
      "price_final": 909930,
      "discount_pct": 30.00,
      "ribbon": "30 % OFF",
      "flash": { "units_left": 5, "ends_at": "2026-11-30T03:00:00Z" }
    }
  ],
  "total": 42,
  "page": 1,
  "limit": 20
}
```

---

### POST /admin/discounts

Crea un descuento. Cubre CA-6.2. Roles: `admin`, `marketing`.

**Pedido:**
```json
{
  "type": "percentage",
  "value": 3000,
  "scope": "category",
  "scope_id": "uuid-categoria-mujer",
  "starts_at": "2026-11-29T03:00:00Z",
  "ends_at": "2026-11-30T03:00:00Z",
  "campaign_id": null,
  "non_combinable": false
}
```

`value`: si `type=percentage`, entero 1–10000 donde 10000 = 100 %. Si `type=fixed_amount`, centavos > 0.

**Respuesta 201:** objeto `Discount` completo (ver modelo de datos).

**Errores:**
| Código HTTP | `code` | Cuándo |
|---|---|---|
| 400 | `BAD_REQUEST` | datos inválidos |
| 401 | `UNAUTHORIZED` | sin JWT |
| 403 | `FORBIDDEN` | rol insuficiente (CA-6.1) |
| 422 | `SCOPE_NOT_FOUND` | `scope_id` no existe en E3 |

---

### PATCH /admin/discounts/:id

Edita un descuento. Invalida la caché Redis de los productos afectados. Cubre CA-6.7. Roles: `admin`, `marketing`.

**Pedido:** mismos campos que `POST /admin/discounts`, todos opcionales.

**Respuesta 200:** objeto `Discount` actualizado.

**Errores:** 404 `NOT_FOUND`, 401, 403.

---

### DELETE /admin/discounts/:id

Elimina un descuento. No se puede eliminar si está asociado a una campaña activa (422). Roles: `admin`, `marketing`.

**Respuesta 204.**

**Errores:** 404, 401, 403, 422 `CAMPAIGN_ACTIVE`.

---

### POST /admin/campaigns

Crea una campaña. Cubre CA-6.3. Roles: `admin`, `marketing`.

**Pedido:**
```json
{
  "name": "Black Friday",
  "slug": "black-friday",
  "starts_at": "2026-11-29T03:00:00Z",
  "ends_at": "2026-11-30T03:00:00Z",
  "banner": {
    "image_url": "/images/bf.jpg",
    "text": "Hasta 50 % OFF",
    "href": "/campanas/black-friday"
  },
  "theme": "black_friday",
  "non_combinable": false
}
```

`banner.href` pasa validación `safeInternalHref` antes de guardarse; si falla → 422 `INVALID_HREF`.
`theme` pasa `validateSeasonTheme`; si falla → 422 `INVALID_THEME`.

**Respuesta 201:** objeto `Campaign` completo.

**Errores:** 400, 401, 403, 422 `SLUG_DUPLICATE`, 422 `INVALID_HREF`, 422 `INVALID_THEME`.

---

### PATCH /admin/campaigns/:id

Edita una campaña. Roles: `admin`, `marketing`.

Mismas validaciones que `POST`. Invalida caché de precios de los productos afectados.

**Respuesta 200:** objeto `Campaign`.

---

### DELETE /admin/campaigns/:id

Elimina una campaña. Solo campañas con `status: ended` o `upcoming`. Rol: solo `admin` para campañas pasadas.

**Respuesta 204.**

**Errores:** 403, 404, 422 `CAMPAIGN_ACTIVE` (no se puede borrar una campaña activa).

---

### POST /admin/campaigns/:id/discounts

Asocia un descuento existente a una campaña. Roles: `admin`, `marketing`.

**Pedido:** `{ "discount_id": "uuid" }`

**Respuesta 201:** `{ campaign_id, discount_id }`.

**Errores:** 404, 401, 403.

---

### POST /admin/coupons

Crea un cupón. Cubre CA-6.8. Roles: `admin`, `marketing`.

**Pedido:**
```json
{
  "code": "BFRIDAY30",
  "type": "percentage",
  "value": 3000,
  "min_amount": 500000,
  "max_uses": 1000,
  "max_uses_per_customer": 1,
  "first_purchase_only": false,
  "category_ids": [],
  "starts_at": "2026-11-29T03:00:00Z",
  "expires_at": "2026-11-30T03:00:00Z"
}
```

**Respuesta 201:** objeto `Coupon` completo.

**Errores:** 400, 401, 403, 422 `CODE_DUPLICATE`.

---

### PATCH /admin/coupons/:id

Edita un cupón. Invalida caché. Roles: `admin`, `marketing`.

**Respuesta 200:** objeto `Coupon`.

---

### POST /admin/flash-offers

Crea una oferta relámpago. Roles: `admin`, `marketing`.

**Pedido:**
```json
{
  "product_id": "uuid",
  "variant_id": null,
  "discount_id": "uuid",
  "stock": 50,
  "starts_at": "2026-11-29T03:00:00Z",
  "ends_at": "2026-11-29T06:00:00Z"
}
```

**Respuesta 201:** objeto `FlashOffer` completo.

**Errores:** 400, 401, 403, 422 `PRODUCT_NOT_FOUND`, 422 `DISCOUNT_INACTIVE`.

---

### PATCH /admin/flash-offers/:id

Edita una oferta relámpago. Solo cuando `status: upcoming`. Roles: `admin`, `marketing`.

**Respuesta 200:** objeto `FlashOffer`.

**Errores:** 404, 401, 403, 422 `CANNOT_EDIT_ACTIVE`.

---

### POST /admin/discounts/import

Carga masiva de descuentos por CSV. Asíncrona. Cubre CA-6.5, CA-6.6, RN-18. Roles: `admin`, `marketing`.

**Pedido:** `multipart/form-data`, campo `file` (`.csv`).

Límite: 1 000 filas por carga. Encabezado esperado:
```
type,value,scope,scope_id,starts_at,ends_at,campaign_id,non_combinable
```

**Respuesta 202:**
```json
{
  "job_id": "uuid",
  "status": "accepted",
  "message": "Importación en proceso. Consultá el estado con GET /admin/discounts/import/:job_id"
}
```

**GET /admin/discounts/import/:job_id** (admin, marketing): estado del job.
```json
{
  "job_id": "uuid",
  "status": "completed",
  "total_rows": 500,
  "imported": 498,
  "errors": [
    { "row": 12, "field": "value", "reason": "debe ser mayor a 0" },
    { "row": 47, "field": "scope_id", "reason": "categoría no encontrada" }
  ]
}
```

**Errores:** 400 si CSV vacío, 401, 403, 422 si cero filas válidas.

---

### GET /admin/pricing/preview

Vista previa del precio de un producto en una fecha futura. Cubre CA-6.4. Roles: `admin`, `marketing`.

**Query params:** `product_id` (UUID, obligatorio), `variant_id` (UUID, opcional), `at` (ISO-8601, obligatorio).

**Respuesta 200:** igual estructura que un ítem de `POST /pricing/products`.

**Errores:** 400 `INVALID_DATE` si `at` no es ISO-8601 válido, 404 `NOT_FOUND` si el producto no existe.

---

### Endpoints internos (cola / E6 API)

Protegidos por `X-Internal-Token` (igual que el módulo `catalog`).

#### POST /internal/promotions/flash-stock/decrement

Descuenta stock de oferta relámpago al confirmar un pago (E6 API). Atómico con `SELECT FOR UPDATE`.

**Pedido:**
```json
{ "flash_offer_id": "uuid", "quantity": 1, "order_id": "uuid" }
```

**Respuesta 200:** `{ "stock_remaining": 4 }`

**Respuesta 409:** si `stock_sold + quantity > stock` → 409 `FLASH_OFFER_SOLD_OUT`.

Cuando `stock_sold` llega a `stock`, encola `promotions.event` con `flash_offer.sold_out`.

---

## Datos

### Esquema Prisma (nuevas entidades)

```prisma
model Discount {
  id             String          @id @default(uuid())
  type           DiscountType
  value          Int
  scope          DiscountScope
  scope_id       String          @db.Uuid
  starts_at      DateTime        @db.Timestamptz
  ends_at        DateTime?       @db.Timestamptz
  campaign_id    String?         @db.Uuid
  campaign       Campaign?       @relation(fields: [campaign_id], references: [id])
  flash_offers   FlashOffer[]
  non_combinable Boolean         @default(false)
  created_by     String          @db.Uuid
  created_at     DateTime        @default(now())
  updated_at     DateTime        @updatedAt

  @@index([scope, scope_id])
  @@index([starts_at, ends_at])
  @@index([campaign_id])
}

enum DiscountType {
  percentage
  fixed_amount
}

enum DiscountScope {
  product
  variant
  category
  collection
}

model Coupon {
  id                   String       @id @default(uuid())
  code                 String       @unique @db.VarChar(32)
  type                 DiscountType
  value                Int
  min_amount           Int?
  max_uses             Int?
  max_uses_per_customer Int?
  first_purchase_only  Boolean      @default(false)
  category_ids         String[]     @db.Uuid
  starts_at            DateTime     @db.Timestamptz
  expires_at           DateTime?    @db.Timestamptz
  active               Boolean      @default(true)
  uses_count           Int          @default(0)
  uses                 CouponUse[]
  created_by           String       @db.Uuid
  created_at           DateTime     @default(now())
  updated_at           DateTime     @updatedAt

  @@index([code])
  @@index([expires_at])
  @@index([active])
}

model CouponUse {
  id          String   @id @default(uuid())
  coupon_id   String
  coupon      Coupon   @relation(fields: [coupon_id], references: [id])
  customer_id String   @db.Uuid
  order_id    String   @db.Uuid
  used_at     DateTime @default(now())

  @@index([coupon_id, customer_id])
}

enum CampaignStatus {
  upcoming
  active
  ended
}

model Campaign {
  id              String         @id @default(uuid())
  name            String         @db.VarChar(100)
  slug            String         @unique @db.VarChar(100)
  starts_at       DateTime       @db.Timestamptz
  ends_at         DateTime       @db.Timestamptz
  banner_image_url String?
  banner_text      String?       @db.VarChar(200)
  banner_href      String?
  theme           CampaignTheme  @default(default)
  non_combinable  Boolean        @default(false)
  status          CampaignStatus @default(upcoming)
  discounts       Discount[]
  flash_offers    FlashOffer[]
  created_by      String         @db.Uuid
  created_at      DateTime       @default(now())
  updated_at      DateTime       @updatedAt

  @@index([slug])
  @@index([status])
  @@index([starts_at, ends_at])
}

enum CampaignTheme {
  default
  black_friday
  cyber_monday
  hot_sale
}

model FlashOffer {
  id           String          @id @default(uuid())
  product_id   String          @db.Uuid
  variant_id   String?         @db.Uuid
  discount_id  String
  discount     Discount        @relation(fields: [discount_id], references: [id])
  campaign_id  String?
  campaign     Campaign?       @relation(fields: [campaign_id], references: [id])
  stock        Int
  stock_sold   Int             @default(0)
  starts_at    DateTime        @db.Timestamptz
  ends_at      DateTime        @db.Timestamptz
  status       FlashOfferStatus @default(upcoming)
  created_by   String          @db.Uuid
  created_at   DateTime        @default(now())
  updated_at   DateTime        @updatedAt

  @@index([product_id])
  @@index([status, starts_at, ends_at])
}

enum FlashOfferStatus {
  upcoming
  active
  sold_out
  ended
}

model Installment {
  id          String   @id @default(uuid())
  count       Int
  min_amount  Int?
  created_by  String   @db.Uuid
  created_at  DateTime @default(now())
  updated_at  DateTime @updatedAt

  @@unique([count])
}

model PromotionAuditLog {
  id          String   @id @default(uuid())
  entity_type String   @db.VarChar(50)
  entity_id   String   @db.Uuid
  action      String   @db.VarChar(20)
  diff        Json
  performed_by String  @db.Uuid
  performed_at DateTime @default(now())

  @@index([entity_type, entity_id])
  @@index([performed_at])
}
```

### Migración

Nueva migración: `20261202_e4_promotions`

Crea las tablas: `Discount`, `Coupon`, `CouponUse`, `Campaign`, `FlashOffer`, `Installment`, `PromotionAuditLog`.
Crea los enums: `DiscountType`, `DiscountScope`, `CampaignStatus`, `CampaignTheme`, `FlashOfferStatus`.

No modifica tablas existentes del módulo `catalog`.

---

## Estructura del módulo

```
apps/api/src/modules/promotions/
├── promotions.module.ts
├── promotions.constants.ts          # cola, jobs, TTLs Redis, constantes
├── controllers/
│   ├── pricing.controller.ts        # /pricing/products, /pricing/cart
│   ├── coupons.controller.ts        # /coupons/validate
│   ├── campaigns.controller.ts      # /campaigns/active, /campaigns/upcoming, /campaigns/:slug, /offers
│   ├── admin-discounts.controller.ts
│   ├── admin-campaigns.controller.ts
│   ├── admin-coupons.controller.ts
│   ├── admin-flash-offers.controller.ts
│   ├── admin-import.controller.ts   # /admin/discounts/import
│   ├── admin-preview.controller.ts  # /admin/pricing/preview
│   └── internal-flash.controller.ts # /internal/promotions/flash-stock/* (@ApiExcludeController)
├── services/
│   ├── pricing.service.ts           # motor de precios (precio de producto)
│   ├── cart-pricing.service.ts      # motor de precio de carrito
│   ├── coupon.service.ts            # validación y aplicación de cupones
│   ├── campaign.service.ts          # campañas, estado, productos
│   ├── flash-offer.service.ts       # ofertas relámpago, stock atómico
│   ├── discount.service.ts          # CRUD de descuentos
│   ├── installment.service.ts       # configuración de cuotas
│   ├── promotions-cache.service.ts  # get/set/del Redis con manejo de errores
│   ├── csv-import.service.ts        # parseo y validación del CSV
│   └── audit.service.ts             # PromotionAuditLog
├── workers/
│   ├── promotions.processor.ts      # @Processor('promotions'); despacha por job.name
│   ├── events.processor.ts          # promotions.event
│   ├── campaign-transition.processor.ts  # promotions.campaign-transitions
│   └── csv-import.processor.ts     # promotions.csv-import
├── dto/
│   ├── pricing-products.dto.ts
│   ├── pricing-cart.dto.ts
│   ├── validate-coupon.dto.ts
│   ├── create-discount.dto.ts / update-discount.dto.ts
│   ├── create-campaign.dto.ts / update-campaign.dto.ts
│   ├── create-coupon.dto.ts / update-coupon.dto.ts
│   ├── create-flash-offer.dto.ts / update-flash-offer.dto.ts
│   └── pricing-preview.dto.ts
└── seed/
    └── promotions.seed.ts           # Black Friday de ejemplo
```

**Contratos compartidos:** `packages/contracts/src/promotions/index.ts`
Tipos: `ProductPricing`, `CartPricing`, `CouponValidation`, `Campaign`, `FlashOffer`, `Discount`, `Coupon`, `Installment`.
Schemas Zod para validación en frontend y contratos entre servicios.

---

## Decisiones

- **ADR-005**: Orden de aplicación de descuentos (precio → descuento directo → promo cantidad → cupón → envío).
- **ADR-006**: Caché Redis con TTL corto e invalidación explícita.
- **ADR-007**: Cola BullMQ `promotions` con un `@Processor` que despacha por `job.name`.
- **ADR-008**: Zona horaria Argentina con `date-fns-tz`; timestamps en UTC en Postgres; clock injection para tests.

**Convenciones que se reutilizan del módulo `catalog`:**
- `JwtAuthGuard` + `RolesGuard` del módulo `catalog` (guards compartidos en `src/modules/catalog/guards/`).
- `InternalTokenGuard` del módulo `catalog` para `/internal/promotions/flash-stock/*`.
- `AllExceptionsFilter` y `CorrelationIdInterceptor` globales (ya en `AppModule`).
- `PrismaModule` global.
- `PromotionsModule` se agrega a `AppModule` igual que `CatalogModule`.

---

## Observabilidad

**Logs (JSON estructurado con `correlationId`):**
- Cada cálculo de precio: nivel `debug`, contexto `PricingService`, campos `product_id`, `variant_id`, `discount_applied`, `price_final`, `cache_hit`.
- Cache miss/hit: nivel `debug`, campo `cache_key`.
- Redis caído: nivel `warn`, campo `error` sin stack trace completo.
- Creación/edición de descuento, cupón, campaña: nivel `info`, campos `entity_type`, `entity_id`, `performed_by`.
- Transición de estado de campaña/oferta: nivel `info`, campos `campaign_id`/`flash_offer_id`, `from`, `to`.
- Eventos emitidos: nivel `info`, campo `event`, payload sin datos personales.
- Error en importación CSV: nivel `warn` por fila, `error` si el job falla completo.

**No se loguea nunca:** `coupon_code` en contexto de cliente, `customer_id` en texto libre, ni datos de tarjeta.

**Métricas (formato Prometheus en `/metrics`):**
- `promotions_pricing_duration_ms` (histograma): latencia de `POST /pricing/products` y `POST /pricing/cart`.
- `promotions_cache_hits_total` / `promotions_cache_misses_total` (contadores): por tipo de clave.
- `promotions_coupon_validations_total` (contador): por `valid` (true/false).
- `promotions_flash_stock_remaining` (gauge): por `flash_offer_id`.

**Salud:**
- `GET /health/ready` del módulo `catalog` ya verifica DB y Redis; no se duplica.
- El módulo `promotions` contribuye al check de Redis (misma conexión).

---

## Seguridad

| Amenaza | Protección |
|---|---|
| Acceso no autorizado a endpoints admin | `JwtAuthGuard` + `RolesGuard(['admin','marketing'])` en todos los endpoints `/admin/*`; 401 sin JWT, 403 con rol insuficiente (CA-6.1) |
| Fuerza bruta en `POST /coupons/validate` para enumerar cupones | Rate limit 20 req / 60 s / IP con `ThrottlerGuard` (CA-3.8); respuesta uniforme para cupón no encontrado y expirado (no revela si existe) |
| Manipulación de precio desde el cliente | El precio de lista siempre viene de E3 API o se envía en el pedido pero el motor valida que sea coherente con E3; el `price_final` lo calcula solo el servidor |
| Redirect abierto vía `banner.href` | Validación con `safeInternalHref` del paquete `@aurora/ui/season-theme-server` antes de guardar (RN-19); 422 si no pasa |
| `banner.text` con HTML/XSS | Tratado como texto plano; el frontend lo muestra con `textContent` / JSX, no con `innerHTML` |
| Enumeración de IDs de campañas y cupones | UUIDs; los endpoints públicos no revelan IDs internos; los errores de cupón no distinguen "no existe" vs "expirado" para el público (CA-3.7 devuelve `NOT_FOUND` uniforme) |
| Carrera en stock de oferta relámpago | `SELECT FOR UPDATE` en `FlashOffer.stock_sold` antes del decremento; solo un comprador confirma la última unidad (CA-5.2, caso borde documentado en requerimientos) |
| Inyección SQL | Prisma ORM con consultas parametrizadas; sin SQL armado con texto |
| CSV malicioso (fórmulas en celdas) | El parser solo lee texto; las celdas que empiezan con `=`, `+`, `-`, `@` se rechazan con error de validación por fila |
| Datos personales en logs | `customer_id` solo en contexto de debug de cupones; nunca en texto de mensaje ni en campos indexados |
| Secreto `INTERNAL_API_SECRET` | Solo por variable de entorno; verificado en `InternalTokenGuard` con comparación en tiempo constante (`crypto.timingSafeEqual`) |

---

## Verificación

| CA | Prueba |
|---|---|
| CA-1.1 | Unit test `PricingService`: producto con descuento de categoría 20 % → `price_final = floor(price_list * 0.80)`, `discount_pct = 20`, `ribbon = "20 % OFF"`, `breakdown` tiene 1 entrada aplicada |
| CA-1.2 | Unit test: descuento categoría 20 % + campaña 30 % → gana 30 %; el de 20 % en `breakdown` con `applied: false` |
| CA-1.3 | Unit test: sin descuentos → `price_final = price_list`, `discount_pct = 0`, `breakdown = []` |
| CA-1.4 | Unit test: descuento 95 % con `price_list = 100000` → `price_final = 10000`, `breakdown` incluye entrada `type: "cap"` |
| CA-1.5 | Integration test (Testcontainers PG + Redis mock): batch de 50 products → 50 ítems en respuesta; tiempo p95 < 200 ms sin caché |
| CA-1.6 | Unit test: descuento vigente, `price_list` sin historial de 30 días → `price_before = null` |
| CA-1.7 | Unit test: `product_id` inexistente en batch → ítem con `error: "NOT_FOUND"`, los demás correctos |
| CA-2.1 | Unit test `CartPricingService`: 3 unidades misma SKU con promo 3x2 → `qty_charged = 2`, `promotions` describe 3x2 |
| CA-2.2 | Unit test: cupón con mínimo $10 000 y subtotal $7 000 → `coupon.applied = false`, `reason = "BELOW_MINIMUM"`, `missing_amount = 300000` |
| CA-2.3 | Unit test: cupón 15 % aplicado sobre subtotal ya descontado → `total = subtotal - descuentos - cupon + envío` |
| CA-2.4 | Unit test: `postal_code` con subtotal >= umbral → `shipping.free = true`, `shipping.amount = 0` |
| CA-2.5 | Unit test: subtotal < umbral → `shipping.free = false`, `shipping.missing_for_free = diferencia` |
| CA-2.6 | Unit test: campaña `non_combinable = true` → `coupon.applied = false`, `reason = "NOT_COMBINABLE"` |
| CA-2.7 | Unit test: `items = []` → 400 `EMPTY_CART` |
| CA-2.8 | Unit test: oferta relámpago agotada → `price_final = price_list`, `flash = null` |
| CA-3.1 | Unit test `CouponService`: cupón válido, subtotal suficiente → `valid = true`, campos de descuento correctos |
| CA-3.2 | Unit test: cupón con mínimo > subtotal → `valid = false`, `reason = "BELOW_MINIMUM"`, `missing_amount` correcto |
| CA-3.3 | Unit test: cupón expirado → `valid = false`, `reason = "EXPIRED"` |
| CA-3.4 | Unit test: `uses_count >= max_uses` → `valid = false`, `reason = "MAX_USES_REACHED"` |
| CA-3.5 | Unit test: `CouponUse` del mismo cliente >= `max_uses_per_customer` → `valid = false`, `reason = "CUSTOMER_MAX_USES_REACHED"` |
| CA-3.6 | Unit test: `first_purchase_only = true` y cliente con historial → `valid = false`, `reason = "FIRST_PURCHASE_ONLY"` |
| CA-3.7 | Unit test: código inexistente → `valid = false`, `reason = "NOT_FOUND"` |
| CA-3.8 | Integration test (Testcontainers): 21 llamadas seguidas desde misma IP → la 21ª devuelve 429 con `Retry-After` |
| CA-4.1 | Unit test `CampaignService` con reloj simulado: `now < starts_at` → campaña NO en `/campaigns/active` |
| CA-4.2 | Unit test con reloj en `2026-11-29T03:00:00Z` (00:00 Argentina): Black Friday aparece en `/campaigns/active`; sus productos tienen descuento |
| CA-4.3 | Unit test: `now > ends_at` → campaña NO en `/campaigns/active`; evento `campaign.ended` encolado |
| CA-4.4 | Unit test: `starts_at` dentro de 7 días → campaña en `/campaigns/upcoming` con fechas y banner |
| CA-4.5 | Unit test: slug existente → respuesta con todos los campos de `Campaign` más `products[]` con precios |
| CA-4.6 | Unit test: slug inexistente → 404 `NOT_FOUND` |
| CA-4.7 | Integration test: varios productos con descuento → `/offers` los devuelve ordenados por `discount_pct` desc |
| CA-5.1 | Unit test: oferta relámpago activa → `flash.units_left = 5`, `flash.ends_at` correcto |
| CA-5.2 | Integration test (Testcontainers PG): E6 decrementa último stock → `stock_sold = stock`; evento `flash_offer.sold_out` encolado; siguiente llamada a precios → `price_final = price_list`, `flash = null` |
| CA-5.3 | Unit test con reloj simulado en `ends_at` + 1 s: productos vuelven a precio normal |
| CA-6.1 | Integration test: `POST /admin/discounts` sin JWT → 401; con rol `viewer` → 403 |
| CA-6.2 | Integration test (Testcontainers): crear descuento con `starts_at` futuro → 201; `GET /pricing/products` aún no muestra el descuento |
| CA-6.3 | Integration test: crear campaña + asociar descuento → 201 en ambos; reloj simulado en `starts_at` → estado `active`, evento `campaign.started` encolado |
| CA-6.4 | Unit test: `GET /admin/pricing/preview?product_id=...&at=<futuro>` → precio con descuentos programados para esa fecha |
| CA-6.5 | Integration test: `POST /admin/discounts/import` con 500 filas → 202; tras procesar, 500 descuentos en DB |
| CA-6.6 | Integration test: CSV con 2 filas con errores y 498 válidas → 498 importadas; respuesta del job con las 2 filas con error y motivo |
| CA-6.7 | Integration test: `PATCH /admin/discounts/:id` → Redis invalida las claves afectadas; siguiente `/pricing/products` refleja el cambio |
| CA-6.8 | Integration test: `POST /admin/coupons` con `max_uses = 10`, `max_uses_per_customer = 1` → 201; `POST /coupons/validate` respeta los límites |
| CA-7.1 | Unit test: producto con cuotas configuradas (3 y 6) → `installments` con `count` y `amount` correcto (`floor`) |
| CA-7.2 | Unit test: sin cuotas → `installments = []` |

**Total pruebas especificadas:** ≥ 44 casos (cubre el requisito de más de 40, RNF). Los casos de integración usan Testcontainers PostgreSQL; Redis se mockea salvo CA-3.8 y CA-6.7 que necesitan el comportamiento real.

---

## Variables de entorno nuevas

Agregar a `.env.example`:

```bash
# Umbral de envío gratis (centavos ARS); 0 = nunca gratis
PROMOTIONS_FREE_SHIPPING_THRESHOLD=5000000
# Monto de envío estándar (centavos ARS)
PROMOTIONS_SHIPPING_AMOUNT=150000
# TTL caché precios en segundos
PROMOTIONS_CACHE_TTL_PRODUCT=60
PROMOTIONS_CACHE_TTL_CAMPAIGN=30
PROMOTIONS_CACHE_TTL_FLASH=10
```

Estas variables se agregan al schema de `env.ts` con sus defaults.
