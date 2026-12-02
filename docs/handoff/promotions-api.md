# Handoff — E4 API Motor de precios y campañas

Módulo NestJS en `apps/api/src/modules/promotions/`.  
Tipos compartidos en `packages/contracts/src/promotions/`.  
Migraciones en `apps/api/prisma/migrations/`.

---

## Variables de entorno nuevas (`.env.example`)

```bash
# Umbral de envío gratis (centavos ARS); 0 = nunca gratis por monto
PROMOTIONS_FREE_SHIPPING_THRESHOLD=5000000
# Monto de envío estándar cuando no es gratis (centavos ARS)
PROMOTIONS_SHIPPING_AMOUNT=150000
# TTL caché Redis (segundos)
PROMOTIONS_CACHE_TTL_PRODUCT=60
PROMOTIONS_CACHE_TTL_CAMPAIGN=30
PROMOTIONS_CACHE_TTL_FLASH=10
```

Variables ya existentes que usa el módulo: `REDIS_URL`, `DATABASE_URL`, `JWT_ACCESS_SECRET`, `INTERNAL_API_SECRET`, `THROTTLE_TTL`, `THROTTLE_LIMIT`.

---

## Estructura del módulo

```
apps/api/src/modules/promotions/
├── promotions.module.ts
├── promotions.constants.ts              # cola, jobs, claves Redis, límite de cupón
├── clock.ts                             # DATE_PROVIDER + zona America/Argentina/Buenos_Aires (ADR-008)
├── controllers/
│   ├── pricing.controller.ts            # POST /pricing/products, POST /pricing/cart
│   ├── coupons.controller.ts            # POST /coupons/validate (CouponThrottleGuard)
│   ├── campaigns.controller.ts          # GET /campaigns/*, GET /offers
│   ├── admin-discounts.controller.ts    # CRUD descuentos
│   ├── admin-campaigns.controller.ts    # CRUD campañas + asociar descuentos
│   ├── admin-coupons.controller.ts      # alta/edición de cupones (soft-delete)
│   ├── admin-flash-offers.controller.ts # alta/edición de ofertas relámpago
│   ├── admin-import.controller.ts       # CSV import 202 + status del job
│   ├── admin-preview.controller.ts      # GET /admin/pricing/preview
│   ├── metrics.controller.ts            # GET /metrics (Prometheus)
│   └── internal-flash.controller.ts     # POST /internal/promotions/flash-stock/decrement
├── services/
│   ├── pricing.service.ts               # motor: descuento directo, promo cantidad, tope
│   ├── cart-pricing.service.ts          # precio del carrito completo
│   ├── coupon.service.ts                # validación pública de cupones y conteo de usos
│   ├── campaign.service.ts              # campañas activas/próximas/detalle y /offers
│   ├── discount.service.ts              # CRUD + invalidación de caché
│   ├── campaign-admin.service.ts        # CRUD campañas + asociación de descuentos
│   ├── coupon-admin.service.ts          # alta/edición de cupones (soft-delete via active)
│   ├── flash-offer.service.ts           # alta/edición + decremento atómico de stock
│   ├── installment.service.ts           # configuración de cuotas (solo admin)
│   ├── pricing-invalidation.service.ts  # borra claves Redis de productos afectados
│   ├── promotions-cache.service.ts      # Redis get/set(ttl)/del con degradación elegante
│   ├── csv-import.service.ts            # parseo CSV + enqueue + process
│   ├── audit.service.ts                 # PromotionAuditLog
│   └── admin-support.ts                 # parseRequest, domainError, ventanas de fechas
├── utils/
│   └── banner-validation.ts             # safeInternalHref + validateSeasonTheme
├── guards/
│   └── coupon-throttle.guard.ts         # 20 req / 60 s / IP para pedidos con cupón
├── workers/
│   ├── promotions.processor.ts          # @Processor('promotions'); despacha por job.name
│   ├── events.processor.ts              # promotions.event (started/ended/sold_out/dropped)
│   ├── campaign-transition.processor.ts # scheduler 60 s + DATE_PROVIDER (ADR-008)
│   ├── csv-import.processor.ts          # promotions.csv-import
│   └── price-history.processor.ts       # promotions.catalog-event
├── dto/                                 # esquemas Zod reexportados de @aurora/contracts/promotions
├── metrics/
│   └── promotions.metrics.ts            # histograma, contadores y gauge Prometheus
└── seed/
    └── promotions.seed.ts               # Black Friday, cupón BFRIDAY30, flash 50 u., cuotas
```

---

## Rutas disponibles

### Públicas (sin autenticación)

```
POST /pricing/products                  → { items: ProductPricing[] }
POST /pricing/cart                      → CartPricing
POST /coupons/validate                  → CouponValidation  (rate-limited: 20 req/60s/IP)
GET  /campaigns/active                  → { items: Campaign[] }
GET  /campaigns/upcoming                → { items: Campaign[] }
GET  /campaigns/:slug                   → CampaignDetail (con products[])
GET  /offers                            → { items: OfferItem[], total, page, limit }
GET  /offers?category=<slug>            → filtrado por categoría
GET  /metrics                           → texto Prometheus (pricing, caché, cupones, flash)
```

### Administración (cookie `access_token`, roles `admin` o `marketing`)

```
POST   /admin/discounts                              → Discount (201)
PATCH  /admin/discounts/:id                          → Discount (200)
DELETE /admin/discounts/:id                          → 204
POST   /admin/discounts/import                       → { job_id, status } (202)
GET    /admin/discounts/import/:job_id               → estado del job

POST   /admin/campaigns                              → Campaign (201)
PATCH  /admin/campaigns/:id                          → Campaign (200)
DELETE /admin/campaigns/:id                          → 204 (campañas activas: 422; terminadas: solo admin)
POST   /admin/campaigns/:id/discounts                → { campaign_id, discount_id } (201)

POST   /admin/coupons                                → Coupon (201)
PATCH  /admin/coupons/:id                            → Coupon (200)

POST   /admin/flash-offers                           → FlashOffer (201)
PATCH  /admin/flash-offers/:id                       → FlashOffer (200)

GET    /admin/pricing/preview?product_id=...&at=...  → ProductPricing
```

### Interna (header `X-Internal-Token`)

```
POST /internal/promotions/flash-stock/decrement   → { stock_remaining }
```

Usada por E6 API (Checkout) al confirmar un pago con oferta relámpago activa.

---

## Motor de precios — orden de aplicación (RN-1)

1. `price_list` del catálogo (E3); el que llegue en el pedido no se usa para calcular
2. Mejor descuento directo vigente (gana el mayor; no se acumulan)
3. Promoción por cantidad (3x2, 2° al 50 %)
4. Cupón (sobre el subtotal del paso 3; no aplica si campaña es `non_combinable`)
5. Envío (umbral sobre subtotal del paso 3, antes del cupón)

Tope: `price_final` nunca baja del 10 % de `price_list`.

Todo el dinero en centavos enteros ARS; redondeo `Math.floor`.

### Cómo se comporta el motor (lo que conviene saber antes de usarlo)

**`POST /pricing/products`**

- `Discount.value` va en **puntos básicos** si el tipo es `percentage` (`3000` = 30 %) y en centavos si es `fixed_amount`.
- Devuelve un ítem por cada ítem pedido, en el mismo orden. Un producto o una variante que no existe vuelve con
  `error: "NOT_FOUND"` y no corta el resto.
- `price_list` del pedido es opcional y **nunca se usa para calcular**: el motor toma siempre el precio de lista del
  catálogo y lo devuelve en `price_list`. Si el valor enviado no coincide se ignora (no es un error) y queda un
  aviso en los logs. Vale igual para `POST /pricing/cart`. Quien muestre o cobre un precio tiene que usar el de la
  respuesta, no el que mandó.
- Solo se precian productos **publicados**: un borrador o un archivado responde `error: "NOT_FOUND"` (con
  `price_list` y `price_final` en `0`), igual que uno que no existe.
- `breakdown` lista todos los descuentos directos que tocan al producto (producto, variante, categoría, colección):
  el primero es el aplicado y los demás llevan `applied: false` y `reason`. Si actuó el tope se agrega
  `{ "type": "cap", "label": "tope 90 %", "applied": true }`.
- `price_before` es el precio de lista solo si figura en `PriceListHistory` como vigente en los últimos 30 días
  (incluye el último precio registrado antes de esa ventana, que seguía vigente al empezarla). Si no, `null`.
- `flash` aparece solo cuando el descuento aplicado viene de una oferta relámpago viva; agotada o vencida, el
  producto vuelve a su precio normal y `flash` es `null`.
- `installments`: una entrada por plan de cuotas cuyo `min_amount` se alcanza; `amount = floor(precio / cuotas)`.
- Más de 50 ítems, `items` vacío o un `product_id` que no es UUID → `400 BAD_REQUEST` con `details` (campo y motivo).

**`POST /pricing/cart`**

- Cada línea toma el precio unitario del motor de productos y después la promoción por cantidad que más ahorra
  (una por línea). El 3x2 informa `qty_charged`; el 2° al 50 % descuenta `floor(precio / 2)` por cada par.
  Una línea nunca queda por debajo del 10 % de su precio de lista.
- `coupon` es `null` si no se mandó `coupon_code`. Si se mandó, siempre vuelve con `applied` y, cuando no aplica,
  con `reason`:

  | `reason` | Cuándo | Extra |
  |---|---|---|
  | `NOT_FOUND` | el código no existe, está inactivo, todavía no empezó o ya venció (respuesta uniforme: no revela si el código existe) | — |
  | `MAX_USES_REACHED` | se agotaron los usos totales | — |
  | `NOT_COMBINABLE` | alguna línea tiene aplicado un descuento, una promoción o una campaña `non_combinable` | — |
  | `NO_ELIGIBLE_ITEMS` | el cupón es de otras categorías | — |
  | `BELOW_MINIMUM` | el subtotal no llega al mínimo | `missing_amount` |

- El cupón se calcula sobre el subtotal de las líneas elegibles (ya con descuentos y promociones) y no puede
  superarlo. El mínimo del cupón y el umbral de envío miran el subtotal **antes** del cupón (RN-15).
- El carrito no identifica al cliente: los límites por cliente y de primera compra **no** se comprueban acá.
  Los valida `POST /coupons/validate` (con `customer_id`) y los tiene que volver a validar el checkout.
- `shipping.missing_for_free` es lo que falta para el envío gratis; con `PROMOTIONS_FREE_SHIPPING_THRESHOLD=0`
  el envío nunca es gratis por monto y `missing_for_free` es `0`. `postal_code` se acepta pero todavía no cambia el
  monto (no hay zonas de envío definidas).
- `items` vacío → `400 EMPTY_CART`. Producto o variante inexistente (o no publicado) → `400 BAD_REQUEST` con `details`.
- Topes del pedido (fuera de ellos → `400 BAD_REQUEST`): hasta 100 ítems, `quantity` de 1 a 999, `price_list` hasta
  2 147 483 647, `coupon_code` hasta 64 caracteres y `postal_code` con formato argentino (`1001` o `C1001ABC`).
- Límite de pedidos: los que traen `coupon_code` tienen un tope propio de **20 cada 60 s por IP**
  (`429 TOO_MANY_REQUESTS` con `Retry-After`), además del límite general de la API. Sin `coupon_code` solo corre el
  general. El frontend no debería recalcular el carrito con cupón en cada tecla.

**Para los módulos que siguen en este mismo backend**

- `PromotionsModule` exporta `PricingService`, `CartPricingService` y `PromotionsCacheService`.
- `priceProducts(items, { at })` y `priceCart(request, { at })` calculan para una fecha dada sin leer ni escribir
  la caché: es lo que necesita la vista previa de precios y las pruebas con reloj simulado.
- Las reglas puras (mejor descuento, tope, 3x2, cuotas) están en `services/pricing-rules.ts`; el filtro de
  descuentos vigentes por ámbito, en `services/discount-query.ts`.
- Quien cree o edite un descuento, una campaña o una oferta relámpago tiene que invalidar las claves
  `pricing:product:<id>:<variant_id|_>` de los productos afectados con `PromotionsCacheService.del`
  (`productPricingCacheKey` arma la clave).

---

## Eventos de dominio

Cola BullMQ: **`promotions`**

| Job | Evento | Payload |
|-----|--------|---------|
| `promotions.event` | `campaign.started` | `{ event, campaign_id, slug, started_at }` |
| `promotions.event` | `campaign.ended` | `{ event, campaign_id, slug, ended_at }` |
| `promotions.event` | `flash_offer.sold_out` | `{ event, flash_offer_id, product_id, variant_id, sold_out_at }` |
| `promotions.event` | `price.dropped` | `{ event, product_id, price_before, price_final, discount_pct, updated_at }` |

E8 API y E9 API se suscriben a la cola `promotions` procesando jobs de tipo `promotions.event`.

Scheduler interno: `promotions.campaign-transitions` cada 60 s (evalúa `starts_at`/`ends_at` próximas).

---

## Caché Redis

| Clave | TTL | Cuándo se invalida |
|-------|-----|--------------------|
| `pricing:product:<product_id>:_` | 60 s | Al editar/crear descuento o campaña que afecta ese producto |
| `pricing:product:<product_id>:<variant_id>` | 60 s | Ídem |
| `pricing:campaigns:active` | 30 s | Al cambiar estado de campaña |
| `pricing:flash:<flash_offer_id>` | 10 s | Al decrementar stock o cambiar estado |

Redis caído: el motor calcula en frío y responde normalmente; loguea `warn`.

---

## Ejemplos de llamadas

### POST /pricing/products

```bash
curl -X POST http://localhost:4000/pricing/products \
  -H 'Content-Type: application/json' \
  -d '{
    "items": [
      { "product_id": "uuid-zapatilla", "variant_id": null, "price_list": 1299900 }
    ]
  }'
```

**Response 200:**
```json
{
  "items": [
    {
      "product_id": "uuid-zapatilla",
      "variant_id": null,
      "price_list": 1299900,
      "price_final": 909930,
      "price_before": 1299900,
      "discount_pct": 30.00,
      "ribbon": "30 % OFF",
      "installments": [
        { "count": 3, "amount": 303310 },
        { "count": 6, "amount": 151655 }
      ],
      "flash": null,
      "breakdown": [
        { "type": "campaign_discount", "label": "Black Friday", "discount_pct": 30, "applied": true },
        { "type": "category_discount", "label": "Mujer 20 %", "discount_pct": 20, "applied": false, "reason": "superado por campaña" }
      ]
    }
  ]
}
```

### POST /pricing/cart

```bash
curl -X POST http://localhost:4000/pricing/cart \
  -H 'Content-Type: application/json' \
  -d '{
    "items": [
      { "product_id": "uuid", "variant_id": "uuid-v1", "quantity": 3, "price_list": 500000 }
    ],
    "coupon_code": "BFRIDAY30",
    "postal_code": "1001"
  }'
```

**Response 200:**
```json
{
  "line_items": [
    {
      "product_id": "uuid",
      "variant_id": "uuid-v1",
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
  "coupon": { "code": "BFRIDAY30", "applied": false, "reason": "NOT_COMBINABLE" },
  "shipping": { "free": false, "amount": 150000, "missing_for_free": 0 },
  "total": 1150000,
  "installments": [
    { "count": 3, "amount": 383333 },
    { "count": 6, "amount": 191666 }
  ]
}
```

**Response 400 (carrito vacío):**
```json
{ "code": "EMPTY_CART", "message": "El carrito no puede estar vacío", "correlationId": "uuid" }
```

### POST /coupons/validate

```bash
curl -X POST http://localhost:4000/coupons/validate \
  -H 'Content-Type: application/json' \
  -d '{ "code": "BFRIDAY30", "subtotal": 700000, "customer_id": "uuid-cliente" }'
```

**Response 200 (válido):** `discount_value` usa la misma escala que `Discount.value` (porcentaje: 3000 = 30 %).
```json
{
  "valid": true,
  "discount_type": "percentage",
  "discount_value": 3000,
  "discount_amount": 210000
}
```

**Response 200 (inválido):**
```json
{
  "valid": false,
  "reason": "BELOW_MINIMUM",
  "missing_amount": 300000
}
```

Razones públicas: `NOT_FOUND` (código inexistente, inactivo, sin empezar o vencido — no se distingue), `MAX_USES_REACHED`, `CUSTOMER_MAX_USES_REACHED`, `FIRST_PURCHASE_ONLY`, `BELOW_MINIMUM` (con `missing_amount`), `NOT_COMBINABLE`, `NO_ELIGIBLE_ITEMS` (estas dos últimas requieren `items` en el pedido). `EXPIRED` solo se revela con `revealExpired` en contextos de gestión/checkout, no en esta ruta.

**Response 429** (cabecera `Retry-After: 60`):
```json
{ "code": "TOO_MANY_REQUESTS", "message": "Too Many Requests", "correlationId": "uuid" }
```

### GET /campaigns/active

```bash
curl http://localhost:4000/campaigns/active
```

**Response 200:**
```json
{
  "items": [
    {
      "id": "uuid-bf",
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

### GET /campaigns/black-friday

```bash
curl http://localhost:4000/campaigns/black-friday
```

**Response 200:** igual que arriba más `non_combinable`, hasta 100 productos (del mayor descuento al menor) y `products_total`:
```json
{
  "non_combinable": false,
  "products": [
    {
      "product_id": "uuid-zapatilla",
      "variant_id": null,
      "price_list": 1299900,
      "price_final": 909930,
      "discount_pct": 30.00,
      "ribbon": "30 % OFF",
      "flash": { "units_left": 5, "ends_at": "2026-11-30T03:00:00Z" }
    }
  ],
  "products_total": 1
}
```

El estado (`active` / `upcoming` / `ended`) sale de comparar el reloj inyectado (`DATE_PROVIDER`) con `starts_at` / `ends_at` en UTC (equivalente a `America/Argentina/Buenos_Aires`); un `status: ended` guardado cierra la campaña a mano aunque las fechas sigan vigentes.

**Response 404:**
```json
{ "code": "NOT_FOUND", "message": "Campaña no encontrada", "correlationId": "uuid" }
```

### POST /admin/discounts

```bash
curl -X POST http://localhost:4000/admin/discounts \
  -H 'Content-Type: application/json' \
  -b 'access_token=<jwt-admin>' \
  -d '{
    "type": "percentage",
    "value": 3000,
    "scope": "category",
    "scope_id": "uuid-mujer",
    "starts_at": "2026-11-29T03:00:00Z",
    "ends_at": "2026-11-30T03:00:00Z",
    "non_combinable": false
  }'
```

**Response 201:** objeto `Discount` completo.

**Response 403:** `{ "code": "FORBIDDEN", "message": "No tenés permisos para esta acción", "correlationId": "uuid" }`

### POST /admin/discounts/import

```bash
curl -X POST http://localhost:4000/admin/discounts/import \
  -b 'access_token=<jwt-admin>' \
  -F 'file=@descuentos.csv'
```

**Response 202:**
```json
{
  "job_id": "import-uuid",
  "status": "accepted",
  "message": "Importación en proceso. Consultá el estado con GET /admin/discounts/import/import-uuid"
}
```

### GET /admin/pricing/preview

```bash
curl 'http://localhost:4000/admin/pricing/preview?product_id=uuid&at=2026-11-29T03:00:00Z' \
  -b 'access_token=<jwt-admin>'
```

**Response 200:** igual estructura que un ítem de `POST /pricing/products`, con los descuentos que estarían vigentes en esa fecha.

**Response 400:** `{ "code": "INVALID_DATE", "message": "El parámetro 'at' debe ser una fecha ISO-8601 válida", "correlationId": "uuid" }`

### POST /internal/promotions/flash-stock/decrement

```bash
curl -X POST http://localhost:4000/internal/promotions/flash-stock/decrement \
  -H 'Content-Type: application/json' \
  -H 'X-Internal-Token: ${INTERNAL_API_SECRET}' \
  -d '{ "flash_offer_id": "uuid-fo", "quantity": 1, "order_id": "uuid-orden" }'
```

**Response 200:** `{ "stock_remaining": 4 }`

**Response 409:** `{ "code": "FLASH_OFFER_SOLD_OUT", "message": "El stock de la oferta relámpago se agotó", "correlationId": "uuid" }`

---

## Semilla de promociones

```bash
pnpm --filter @aurora/api seed:promotions
# o como parte de la semilla completa:
pnpm db:seed
```

La semilla crea (idempotente con upsert; requiere `pnpm seed:catalog` antes):
- Descuento de categoría "Mujer 20 %" (scope: `category`, vigente siempre).
- Campaña "Black Friday" con `starts_at = 2026-11-29T03:00:00Z` / `ends_at = 2026-11-30T03:00:00Z` (00:00 Argentina), descuento directo 30 % en categoría Mujer, `theme: black_friday`, `non_combinable: true`.
- Oferta relámpago en `zapatilla-running-negra` durante el Black Friday (**50** unidades; descuento propio 40 % mientras el stock viva).
- Cupón `BFRIDAY30`: 30 % OFF, mínimo $5 000 (500000 centavos), 1000 usos totales, 1 por cliente.
- Cuotas: 3, 6 y 12 cuotas sin interés.

Para probar el Black Friday con reloj simulado (variable de entorno; la lee `dateProviderFromEnv` / `DATE_PROVIDER`):

```bash
PROMOTIONS_CLOCK_NOW=2026-11-29T03:00:00Z pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions
```

---

## Observabilidad

- **Logs**: JSON estructurado (nestjs-pino) con `correlationId` del pedido. Cada cálculo de precio en nivel `debug` incluye `product_id`, `variant_id`, `discount_applied`, `price_final`, `cache_hit`. Nunca se loguea `coupon_code` en contexto de cliente ni `customer_id` en texto libre.
- **Métricas en `GET /metrics`** (Prometheus, `prom-client`):
  - `promotions_pricing_duration_ms` — histograma de latencia de `POST /pricing/products` y `POST /pricing/cart` (label `endpoint`).
  - `promotions_cache_hits_total` / `promotions_cache_misses_total` — aciertos y fallos de Redis (label `key_type`).
  - `promotions_coupon_validations_total` — validaciones por resultado (label `valid`).
  - `promotions_flash_stock_remaining` — gauge de stock restante por oferta (label `flash_offer_id`).
- **Dónde mirar en local**: `pnpm --filter @aurora/api dev` y filtrar por `"context":"PricingService"` / `"context":"CouponService"`; métricas en `http://localhost:4000/metrics`.

---

## Contratos que respeta

- `docs/handoff/catalog-api.md` (E3): usa `price_list`, `category_id`, `collection_id` de los productos; recibe eventos `product.updated` de la cola `catalog` para invalidar caché.
- `docs/handoff/plataforma.md` (E1): estructura del monorepo, puertos, BullMQ, Redis.

## Contratos que deja para otros módulos

- **E3 WEB / E4 WEB**: endpoints públicos de pricing y campañas; tipos en `packages/contracts/src/promotions/`.
- **E5 API (Carrito)**: `POST /pricing/cart`.
- **E6 API (Checkout)**: `POST /pricing/cart` antes del pago; `POST /internal/promotions/flash-stock/decrement` al confirmar pago con oferta relámpago.
- **E8 API (Fidelización)**: evento `price.dropped` desde la cola `promotions`.
- **E9 API (Notificaciones)**: eventos `campaign.started`, `campaign.ended`, `price.dropped` desde la cola `promotions`.
- **E10 API (Backoffice)**: todos los endpoints `/admin/*`.

---

## Cambios en partes compartidas

- **Error estándar** (`apps/api/src/common/filters/all-exceptions.filter.ts`): si una excepción HTTP manda en su
  cuerpo un `code` con forma de código (`MAYÚSCULAS_CON_GUIONES`), la respuesta usa ese `code` en vez del nombre del
  estado HTTP. Así `EMPTY_CART` llega tal cual. Las excepciones que no mandan `code` responden igual que antes.
- **Roles** (`apps/api/src/modules/catalog/auth/roles.decorator.ts`): se agregó el rol `marketing` a `AccountRole`
  para los endpoints `/admin/*` de promociones (RN-16). El contrato de catálogo no cambia.
- **Banner / tema** (`utils/banner-validation.ts`): `safeInternalHref` y `validateSeasonTheme` viven en el módulo
  promotions (misma semántica que `@aurora/ui/season-theme-server`) hasta que el paquete UI esté disponible en este
  monorepo. `INVALID_HREF` / `INVALID_THEME` → 422.
- **Base de datos**: migración `20261202_e4_promotions_price_history` — tabla `PriceListHistory` y los valores
  `quantity_3x2` y `quantity_2nd_half` en el enum `DiscountType` (las promociones por cantidad son filas de
  `Discount` con ese tipo; `value` no se usa en ellas).
- **Catálogo** (`workers/events.processor.ts`): al procesar `product.updated` reenvía el evento a la cola
  `promotions` como job `promotions.catalog-event`. Promociones lo usa para registrar el precio de lista en
  `PriceListHistory` e invalidar la caché de ese producto. El contrato de catálogo no cambia.
  Límite conocido: se guarda el precio vigente al procesar el evento; si el precio cambia varias veces antes de
  procesarlo, los valores intermedios no quedan en el historial.
- Cola `promotions`: un solo `@Processor` (`workers/promotions.processor.ts`) despacha por `job.name` a
  `EventsProcessor`, `CampaignTransitionProcessor`, `CsvImportProcessor` y `PriceHistoryProcessor`
  (ADR-007; varios `@Processor` en la misma cola competirían y se perderían trabajos).
  `defaultJobOptions`: `attempts: 3`, backoff exponencial 1000 ms. El CSV fuerza `attempts: 1` al encolar
  para no duplicar descuentos ya importados.

## Cómo se prueba

```bash
# Unitarias + HTTP del módulo (excluye *.integration.spec.ts si el runner las filtra)
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions

# Semilla + métricas + reloj
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions/seed src/modules/promotions/metrics src/modules/promotions/clock.test.ts src/modules/promotions/promotions.openapi.test.ts

# Integración contra PostgreSQL (Testcontainers; Redis simulado)
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions/services/public-promotions.integration.spec.ts
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions/services/pricing.service.integration.spec.ts
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions/services/flash-offer.service.integration.spec.ts
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions/workers/campaign-transition.processor.integration.spec.ts
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions/seed/promotions.seed.integration.spec.ts
```

Necesita Docker (PostgreSQL de prueba) y Node 24. `pnpm run verify` en la raíz corre lint, tipos y el conjunto de pruebas del monorepo.

| Criterio | Prueba |
|---|---|
| CA-1.1 a CA-1.4, CA-1.6, CA-1.7 | `services/pricing.service.test.ts` |
| CA-1.5 (50 productos, p95 < 200 ms sin caché, contra PostgreSQL) | `services/pricing.service.integration.spec.ts` |
| CA-2.1 a CA-2.8 | `services/cart-pricing.service.test.ts` y `services/pricing.service.integration.spec.ts` |
| CA-3.1 a CA-3.7 (validación de cupón; vencido = `NOT_FOUND` en público) | `services/coupon.service.test.ts` y `services/public-promotions.integration.spec.ts` |
| CA-3.8 (20 / 60 s / IP → 429 + `Retry-After`) | `controllers/public-promotions.controller.test.ts` y `guards/coupon-throttle.guard.test.ts` |
| CA-4.1 a CA-4.6 (campañas con reloj simulado; Black Friday 00:00 Argentina) | `services/campaign.service.test.ts` y `services/public-promotions.integration.spec.ts` |
| CA-4.2, CA-4.3, CA-5.3, CA-6.3 (transiciones + eventos con reloj inyectado) | `workers/campaign-transition.processor.test.ts` y `workers/campaign-transition.processor.integration.spec.ts` |
| CA-4.7, CA-5.1 (`/offers` ordenado, paginado, flash) | `services/campaign.service.test.ts` y `services/public-promotions.integration.spec.ts` |
| CA-5.2 (última unidad, concurrencia, 409 FLASH_OFFER_SOLD_OUT) | `services/flash-offer.service.integration.spec.ts` |
| CA-5.2, CA-7.1, CA-7.2 — parte de precios | `services/pricing.service.test.ts` y `services/pricing.service.integration.spec.ts` |
| Reglas de redondeo y tope (RN-9) | `services/pricing-rules.test.ts` |
| Caché: clave, acierto, Redis caído, entrada ilegible | `services/pricing.service.test.ts`, `services/campaign.service.test.ts` |
| Historial de precios e invalidación de caché | `workers/price-history.processor.test.ts` |
| Cola promotions: un `@Processor`, despacho por nombre, defaultJobOptions | `workers/promotions.processor.test.ts` |
| Seguridad: `price_list` manipulado, productos no publicados, cupón con respuesta uniforme, topes del carrito | `services/pricing.service.test.ts`, `services/cart-pricing.service.test.ts` y `services/pricing.service.integration.spec.ts` |
| Seguridad: límite de 20 / 60 s para pedidos con cupón (CA-3.8 en el carrito) | `guards/coupon-throttle.guard.test.ts` |
| Rutas HTTP públicas (validación Zod, 404 de slug, rate limit) | `controllers/public-promotions.controller.test.ts` |
| Endpoint interno flash-stock + InternalTokenGuard | `controllers/internal-flash.controller.test.ts` |
| CA-6.1 permisos admin (401 sin JWT, 403 rol incorrecto, marketing OK) | `__tests__/admin-permissions.test.ts` |
| CA-6.2, CA-6.3, CA-6.4, CA-6.7, CA-6.8 + auditoría + CAMPAIGN_ACTIVE | `__tests__/admin-promotions.integration.spec.ts` |
| CA-6.5, CA-6.6 CSV: límite 1000, fórmulas `=+-@`, enqueue 202, process | `services/csv-import.service.test.ts` y `workers/csv-import.processor.test.ts` |
| Banner href / theme | `utils/banner-validation.test.ts` |
| Vista previa `at` inválido → INVALID_DATE | `controllers/admin-preview.controller.test.ts` |
| Semilla Black Friday idempotente; reloj 00:00 AR → active + 30 % | `seed/promotions.seed.test.ts`, `seed/promotions.seed.integration.spec.ts` |
| Métricas Prometheus en `/metrics` | `metrics/promotions.metrics.test.ts` |
| OpenAPI con rutas del módulo promotions | `promotions.openapi.test.ts` |

## Qué falta o queda para después

- `postal_code` en `POST /pricing/cart`: se acepta pero no cambia el envío hasta que existan zonas.
- Un cupón de monto fijo puede dejar el total de productos en `0`: el tope del 10 % protege el precio de cada
  producto, no el cupón. Falta que negocio confirme si es lo esperado.
- Configuración de cuotas por rango de monto o por tarjeta/banco (hoy es global por número de cuotas).
- Filtro por colección en `/offers` (igual que el pendiente de `/search` en E3).
- Circuit breaker en `PromotionsCacheService` si Redis se degrada de forma sostenida.
- `date-fns-tz` figura en ADR-008 para parsear fechas de gestión con zona; hoy las rutas públicas comparan instantes UTC con `DATE_PROVIDER` (suficiente mientras las fechas se guarden ya convertidas).
