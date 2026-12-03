# Handoff — E4 API Motor de precios y campañas

Módulo NestJS en `apps/api/src/modules/promotions/`.  
Tipos compartidos en `packages/contracts/src/promotions/`.  
Migraciones en `apps/api/prisma/migrations/`.

Qué hace: calcula el precio final de un producto o de un carrito (descuentos, promociones por cantidad, cupón,
envío y cuotas), publica las campañas y las ofertas del día, y le da a marketing las rutas para cargar todo eso.
No tiene pantallas: lo consumen la tienda, el carrito, el checkout y el backoffice.

Tareas de todos los días (activar el Black Friday de demo, mirar la cola, diagnosticar un precio):
[`docs/operacion/promociones.md`](../operacion/promociones.md).

---

## Cómo se levanta

El módulo forma parte de la API: no tiene un proceso ni un contenedor propio. Desde la raíz del repositorio, con
el `.env` copiado de `.env.example` (instalación completa en [`docs/instalacion/`](../instalacion/README.md)):

```sh
docker compose up -d --wait
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm seed:catalog
pnpm seed:promotions
pnpm dev
```

- `pnpm db:migrate` crea las tablas del módulo (`Discount`, `Campaign`, `Coupon`, `CouponUsage`, `FlashOffer`,
  `Installment`, `PriceListHistory`, `PromotionAuditLog`).
- `pnpm seed:promotions` necesita el catálogo cargado: si falta, corta con
  `falta la categoría "mujer". Corré primero la semilla del catálogo.` `pnpm db:seed` corre las dos semillas en orden.
- Comprobación: `curl http://localhost:4000/offers?limit=1` responde `200` con `"total":15` (los 15 productos de
  la categoría Mujer, que tienen 20 % de descuento siempre).

La campaña de la semilla ocurre en una fecha fija (29/11/2026). Para verla activa en cualquier otro momento hay que
levantar la API con el reloj simulado: ver [Semilla de promociones](#semilla-de-promociones).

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
# Reloj simulado (solo pruebas y demo); comentada por defecto
# PROMOTIONS_CLOCK_NOW=2026-11-29T03:00:00Z
```

| Variable | Para qué sirve | Valor por defecto |
|---|---|---|
| `PROMOTIONS_FREE_SHIPPING_THRESHOLD` | Subtotal (centavos) desde el que el envío es gratis. `0` = nunca gratis por monto | `5000000` ($50 000) |
| `PROMOTIONS_SHIPPING_AMOUNT` | Costo del envío estándar (centavos) cuando no es gratis | `150000` ($1 500) |
| `PROMOTIONS_CACHE_TTL_PRODUCT` | Segundos que vive en Redis el precio calculado de un producto | `60` |
| `PROMOTIONS_CACHE_TTL_CAMPAIGN` | Segundos que viven en Redis los listados de `/offers` y los productos de una campaña | `30` |
| `PROMOTIONS_CACHE_TTL_FLASH` | Reservada para una caché propia de ofertas relámpago. Se valida al arrancar, pero hoy ninguna clave la usa | `10` |
| `PROMOTIONS_CLOCK_NOW` | Fecha ISO-8601 en UTC que congela el reloj de campañas y cupones. Vacía o inválida = reloj del sistema | sin definir |

Las cinco primeras tienen valor por defecto en `apps/api/src/config/env.ts`: si faltan en el `.env`, la API arranca
igual. `PROMOTIONS_CLOCK_NOW` no se usa en producción.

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

`GET /offers` acepta `category` (slug), `page` y `limit`. `GET /metrics` no pide autenticación: en un entorno
expuesto hay que dejarlo detrás de la red interna.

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

Sin cookie responden `401 UNAUTHORIZED`; con un rol que no es `admin` ni `marketing`, `403 FORBIDDEN`. No hay
rutas para listar (`GET`) descuentos, campañas, cupones ni ofertas relámpago: el backoffice tiene que guardar el
`id` que devuelve cada alta. Los cupones y las ofertas relámpago no se borran: un cupón se da de baja con
`PATCH` y `{ "active": false }`.

Errores propios de gestión (todos con el formato estándar `{ code, message, correlationId }`):

| Código | Estado | Cuándo |
|---|---|---|
| `SCOPE_NOT_FOUND` | 422 | `scope_id` (o alguna categoría de `category_ids`) no existe |
| `CAMPAIGN_NOT_FOUND` | 422 | `campaign_id` no existe |
| `CAMPAIGN_ACTIVE` | 422 | se quiere borrar una campaña que está corriendo o un descuento de una campaña activa |
| `DISCOUNT_IN_USE` | 422 | se quiere borrar un descuento que tiene ofertas relámpago asociadas |
| `SLUG_DUPLICATE` | 422 | ya hay una campaña con ese `slug` |
| `CODE_DUPLICATE` | 422 | ya hay un cupón con ese `code` |
| `INVALID_HREF` | 422 | `banner.href` no es una ruta interna del sitio |
| `INVALID_THEME` | 422 | `theme` no es `default`, `black_friday`, `cyber_monday` ni `hot_sale` |
| `PRODUCT_NOT_FOUND` | 422 | el producto o la variante de la oferta relámpago no existe |
| `DISCOUNT_INACTIVE` | 422 | el descuento de la oferta relámpago no existe o no está vigente durante la oferta |
| `CANNOT_EDIT_ACTIVE` | 422 | se quiere editar una oferta relámpago que ya empezó |
| `NO_VALID_ROWS` | 422 | ninguna fila del CSV tiene formato válido (`details` trae el motivo de cada una) |
| `INVALID_DATE` | 400 | `at` de la vista previa no es una fecha ISO-8601 |

Las reglas de gestión (qué campaña está «corriendo» o «terminada») miran el reloj del sistema, no
`PROMOTIONS_CLOCK_NOW`.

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

Otros trabajos de la misma cola (no son eventos para otros módulos): `promotions.csv-import` (carga masiva) y
`promotions.catalog-event` (cambio de precio de lista que llega del catálogo).

Cada evento emitido deja una línea en el log de la API:

```json
{"level":30,"context":"EventsProcessor","msg":"domain event emitted","event":"campaign.started","campaign_id":"c8a8be49-060f-4e50-a53b-21619d78eaf3","slug":"black-friday","started_at":"2026-11-29T03:00:00.000Z","jobId":"3"}
```

---

## Caché Redis

| Clave | TTL | Cuándo se invalida |
|-------|-----|--------------------|
| `pricing:product:<product_id>:_` | `PROMOTIONS_CACHE_TTL_PRODUCT` (60 s) | Al editar/crear descuento, campaña u oferta relámpago que afecta ese producto, y al cambiar su precio de lista |
| `pricing:product:<product_id>:<variant_id>` | `PROMOTIONS_CACHE_TTL_PRODUCT` (60 s) | Ídem |
| `pricing:offers:<slug de categoría>` (`pricing:offers:_` sin filtro) | `PROMOTIONS_CACHE_TTL_CAMPAIGN` (30 s) | Vence sola; quien edite descuentos o campañas tiene que borrarla además de `pricing:product:*` |
| `pricing:campaign:<slug>:<status>:products` | `PROMOTIONS_CACHE_TTL_CAMPAIGN` (30 s) | Vence sola; el estado va en la clave, así que se recalcula cuando la campaña arranca o termina |

Las funciones que arman las claves están en `promotions.constants.ts` (`productPricingCacheKey`, `offersCacheKey`,
`campaignProductsCacheKey`). Los listados de campañas activas y próximas no se guardan en caché.

Redis caído: el motor calcula en frío y responde normalmente; loguea `warn`.

Las claves `bull:promotions:*` del mismo Redis son de la cola, no de la caché.

---

## Ejemplos de llamadas

Todos los ejemplos se corren con la API levantada (`pnpm dev`) y las dos semillas cargadas. Las respuestas son las
que devuelve la semilla; los `id` cambian en cada base, así que primero hay que buscar uno real:

```sh
curl -s 'http://localhost:4000/products?category=mujer&limit=1'
# → {"items":[{"id":"<uuid del producto>","name":"Sandalia Cuero", ...
```

En los ejemplos, `<uuid-producto>` es ese `id` y `$TOKEN` es un token de gestión (ver
[Token de gestión para probar en local](#token-de-gestión-para-probar-en-local)).

### POST /pricing/products

```bash
curl -X POST http://localhost:4000/pricing/products \
  -H 'Content-Type: application/json' \
  -d '{ "items": [ { "product_id": "<uuid-producto>", "variant_id": null } ] }'
```

**Response 200** (un producto de la categoría Mujer durante el Black Friday de la semilla: hay 20 % por categoría y
30 % por campaña, gana el mayor):
```json
{
  "items": [
    {
      "product_id": "8a3e252b-8585-478d-b0aa-094b74b21953",
      "variant_id": null,
      "price_list": 1899900,
      "price_final": 1329930,
      "price_before": null,
      "discount_pct": 30,
      "ribbon": "30 % OFF",
      "installments": [
        { "count": 3, "amount": 443310 },
        { "count": 6, "amount": 221655 },
        { "count": 12, "amount": 110827 }
      ],
      "flash": null,
      "breakdown": [
        { "type": "campaign_discount", "label": "Black Friday", "discount_pct": 30, "applied": true },
        { "type": "category_discount", "label": "Descuento de la categoría", "discount_pct": 20, "applied": false, "reason": "superado por campaña" }
      ]
    }
  ]
}
```

Fuera de las fechas de la campaña, el mismo pedido devuelve `price_final: 1519920`, `discount_pct: 20`,
`ribbon: "20 % OFF"` y un solo elemento en `breakdown` (el de categoría).

### POST /pricing/cart

```bash
curl -X POST http://localhost:4000/pricing/cart \
  -H 'Content-Type: application/json' \
  -d '{
    "items": [ { "product_id": "<uuid-producto>", "quantity": 3 } ],
    "coupon_code": "BFRIDAY30",
    "postal_code": "1001"
  }'
```

**Response 200** (fuera de las fechas del Black Friday: aplica el 20 % de la categoría y el cupón de la semilla
todavía no está vigente, por eso responde `NOT_FOUND`):
```json
{
  "line_items": [
    {
      "product_id": "8a3e252b-8585-478d-b0aa-094b74b21953",
      "variant_id": null,
      "quantity": 3,
      "qty_charged": 3,
      "price_list": 1899900,
      "price_unit": 1519920,
      "price_line": 4559760,
      "discounts": [
        { "type": "category_discount", "label": "Descuento de la categoría", "discount_pct": 20, "applied": true }
      ],
      "promotions": [],
      "flash": null
    }
  ],
  "subtotal": 4559760,
  "discounts": [
    { "type": "category_discount", "label": "Descuento de la categoría", "discount_pct": 20, "applied": true }
  ],
  "promotions": [],
  "coupon": { "code": "BFRIDAY30", "applied": false, "reason": "NOT_FOUND" },
  "shipping": { "free": false, "amount": 150000, "missing_for_free": 440240 },
  "total": 4709760,
  "installments": [
    { "count": 3, "amount": 1569920 },
    { "count": 6, "amount": 784960 },
    { "count": 12, "amount": 392480 }
  ]
}
```

Cuando la línea tiene un 3x2, `qty_charged` pasa a `2` y `promotions` trae
`{ "type": "3x2", "label": "3x2", "saved": <centavos> }`.

**Response 400 (carrito vacío):**
```json
{ "code": "EMPTY_CART", "message": "El carrito no puede estar vacío", "correlationId": "uuid" }
```

### POST /coupons/validate

```bash
curl -X POST http://localhost:4000/coupons/validate \
  -H 'Content-Type: application/json' \
  -d '{ "code": "BFRIDAY30", "subtotal": 700000 }'
```

Campos opcionales: `customer_id` (para los límites por cliente y de primera compra) e `items` (para saber si el
cupón combina y si hay productos de sus categorías).

**Response 200 (válido):** `discount_value` usa la misma escala que `Discount.value` (porcentaje: 3000 = 30 %).
```json
{
  "valid": true,
  "discount_type": "percentage",
  "discount_value": 3000,
  "discount_amount": 210000
}
```

**Response 200 (no llega al mínimo; con `"subtotal": 200000`):**
```json
{
  "valid": false,
  "reason": "BELOW_MINIMUM",
  "missing_amount": 300000
}
```

**Response 200 (el código no existe o no está vigente):** `{ "valid": false, "reason": "NOT_FOUND" }`

Razones públicas: `NOT_FOUND` (código inexistente, inactivo, sin empezar o vencido — no se distingue), `MAX_USES_REACHED`, `CUSTOMER_MAX_USES_REACHED`, `FIRST_PURCHASE_ONLY`, `BELOW_MINIMUM` (con `missing_amount`), `NOT_COMBINABLE`, `NO_ELIGIBLE_ITEMS` (estas dos últimas requieren `items` en el pedido). `EXPIRED` solo se revela con `revealExpired` en contextos de gestión/checkout, no en esta ruta.

**Response 429** (a partir del pedido 21 en 60 s desde la misma IP; cabecera `Retry-After: 60`):
```json
{ "code": "TOO_MANY_REQUESTS", "message": "Too Many Requests", "correlationId": "uuid" }
```

### GET /campaigns/active

```bash
curl http://localhost:4000/campaigns/active
```

**Response 200** (con el Black Friday de la semilla corriendo; si no hay ninguna campaña activa, `{"items":[]}`):
```json
{
  "items": [
    {
      "id": "c8a8be49-060f-4e50-a53b-21619d78eaf3",
      "name": "Black Friday",
      "slug": "black-friday",
      "starts_at": "2026-11-29T03:00:00.000Z",
      "ends_at": "2026-11-30T03:00:00.000Z",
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

`GET /campaigns/upcoming` responde con el mismo formato y `status: "upcoming"`.

### GET /campaigns/black-friday

```bash
curl http://localhost:4000/campaigns/black-friday
```

**Response 200:** los mismos campos que arriba más `non_combinable`, hasta 100 productos (del mayor descuento al menor) y `products_total`:
```json
{
  "non_combinable": true,
  "products": [
    {
      "product_id": "c2be1e14-2008-40de-98be-a19f3f1b7405",
      "variant_id": null,
      "price_list": 1299900,
      "price_final": 779940,
      "discount_pct": 40,
      "ribbon": "40 % OFF",
      "flash": { "units_left": 50, "ends_at": "2026-11-29T06:00:00.000Z" }
    },
    {
      "product_id": "8a3e252b-8585-478d-b0aa-094b74b21953",
      "variant_id": null,
      "price_list": 1899900,
      "price_final": 1329930,
      "discount_pct": 30,
      "ribbon": "30 % OFF",
      "flash": null
    }
  ],
  "products_total": 15
}
```

El estado (`active` / `upcoming` / `ended`) sale de comparar el reloj inyectado (`DATE_PROVIDER`) con `starts_at` / `ends_at` en UTC (equivalente a `America/Argentina/Buenos_Aires`); un `status: ended` guardado cierra la campaña a mano aunque las fechas sigan vigentes.

**Response 404:**
```json
{ "code": "NOT_FOUND", "message": "Campaña no encontrada", "correlationId": "uuid" }
```

### GET /offers

```bash
curl 'http://localhost:4000/offers?category=mujer&page=1&limit=2'
```

**Response 200** (todo lo que tiene descuento en este momento, del mayor descuento al menor):
```json
{
  "items": [
    {
      "product_id": "c2be1e14-2008-40de-98be-a19f3f1b7405",
      "variant_id": null,
      "name": "Zapatilla Running Negra",
      "slug": "zapatilla-running-negra",
      "price_list": 1299900,
      "price_final": 779940,
      "discount_pct": 40,
      "ribbon": "40 % OFF",
      "flash": { "units_left": 50, "ends_at": "2026-11-29T06:00:00.000Z" }
    },
    {
      "product_id": "8a3e252b-8585-478d-b0aa-094b74b21953",
      "variant_id": null,
      "name": "Blazer Oficina",
      "slug": "blazer-oficina",
      "price_list": 1899900,
      "price_final": 1329930,
      "discount_pct": 30,
      "ribbon": "30 % OFF",
      "flash": null
    }
  ],
  "total": 15,
  "page": 1,
  "limit": 2
}
```

`flash` es el estado en vivo de la oferta relámpago: unidades que quedan y hora de fin. Cuando se agota o vence,
el producto vuelve a su precio normal y `flash` pasa a `null`.

### Token de gestión para probar en local

Las rutas `/admin/*` leen la cookie `access_token`: un JWT firmado con `JWT_ACCESS_SECRET` que trae `sub` y `role`.
Mientras no exista el módulo de cuentas, en local se puede firmar uno con el secreto de ejemplo del `.env`. Desde
la raíz del repositorio:

Linux, macOS o Git Bash:

```sh
TOKEN=$(node -e 'const { JwtService } = require(require.resolve(`@nestjs/jwt`, { paths: [`apps/api`] })); console.log(new JwtService({ secret: `changeme-jwt-access-secret` }).sign({ sub: `00000000-0000-4000-8000-0000000000ad`, role: `admin` }, { expiresIn: `1h` }))')
```

Windows PowerShell:

```powershell
$TOKEN = node -e 'const { JwtService } = require(require.resolve(`@nestjs/jwt`, { paths: [`apps/api`] })); console.log(new JwtService({ secret: `changeme-jwt-access-secret` }).sign({ sub: `00000000-0000-4000-8000-0000000000ad`, role: `admin` }, { expiresIn: `1h` }))'
```

El texto `changeme-jwt-access-secret` tiene que ser el mismo valor que `JWT_ACCESS_SECRET` en el `.env`. Sirve solo
para desarrollo local: vale una hora y nunca se usa con un secreto real.

> **Importante:** hoy las rutas `/admin/*` responden `500 INTERNAL_SERVER_ERROR` cuando la API corre con
> `pnpm dev`. Para probarlas hay que levantar la API compilada: ver
> [Qué falta o queda para después](#qué-falta-o-queda-para-después).

### POST /admin/discounts

```bash
curl -X POST http://localhost:4000/admin/discounts \
  -H 'Content-Type: application/json' \
  -b "access_token=$TOKEN" \
  -d '{
    "type": "percentage",
    "value": 1500,
    "scope": "product",
    "scope_id": "<uuid-producto>",
    "starts_at": "2026-11-29T03:00:00Z",
    "ends_at": "2026-11-30T03:00:00Z",
    "non_combinable": false
  }'
```

- `type`: `percentage` (valor en puntos básicos: `1500` = 15 %), `fixed_amount` (centavos), `quantity_3x2` o
  `quantity_2nd_half` (en estos dos `value` no se usa).
- `scope`: `product`, `variant`, `category` o `collection`; `scope_id` es el `id` de ese producto, variante,
  categoría o colección.
- `ends_at` y `campaign_id` son opcionales (`null` = sin fin / sin campaña).

**Response 201:**
```json
{
  "id": "9b297e8e-cf53-4a05-b55d-1b7fa2d56f47",
  "type": "percentage",
  "value": 1500,
  "scope": "product",
  "scope_id": "23049b04-6fcd-4094-bffd-2bb531eee92d",
  "starts_at": "2026-11-29T03:00:00.000Z",
  "ends_at": "2026-11-30T03:00:00.000Z",
  "campaign_id": null,
  "non_combinable": false
}
```

`PATCH /admin/discounts/:id` recibe solo los campos que cambian (por ejemplo `{ "value": 2500 }`) y devuelve el
descuento completo. `DELETE /admin/discounts/:id` responde `204` sin cuerpo.

**Response 401** (sin cookie): `{ "code": "UNAUTHORIZED", "message": "No autenticado", "correlationId": "uuid" }`

**Response 403** (rol sin permiso): `{ "code": "FORBIDDEN", "message": "No autorizado", "correlationId": "uuid" }`

### POST /admin/campaigns

```bash
curl -X POST http://localhost:4000/admin/campaigns \
  -H 'Content-Type: application/json' \
  -b "access_token=$TOKEN" \
  -d '{
    "name": "Cyber Monday",
    "slug": "cyber-monday",
    "starts_at": "2026-12-07T03:00:00Z",
    "ends_at": "2026-12-08T03:00:00Z",
    "banner": {
      "image_url": "/images/cyber-monday.jpg",
      "text": "Cyber Monday: 25 % en Hombre",
      "href": "/campanas/cyber-monday"
    },
    "theme": "cyber_monday",
    "non_combinable": false
  }'
```

`banner`, `theme` y `non_combinable` son opcionales. Las fechas van en UTC: las 00:00 de Argentina son las
`03:00:00Z`.

**Response 201:**
```json
{
  "id": "56940881-f656-45e3-ac94-48425bee3a26",
  "name": "Cyber Monday",
  "slug": "cyber-monday",
  "starts_at": "2026-12-07T03:00:00.000Z",
  "ends_at": "2026-12-08T03:00:00.000Z",
  "banner": {
    "image_url": "/images/cyber-monday.jpg",
    "text": "Cyber Monday: 25 % en Hombre",
    "href": "/campanas/cyber-monday"
  },
  "theme": "cyber_monday",
  "status": "upcoming",
  "non_combinable": false
}
```

**Response 422** (el `href` del banner apunta a otro sitio):
```json
{ "code": "INVALID_HREF", "message": "banner.href tiene que ser una ruta interna del sitio", "correlationId": "uuid" }
```

Para sumar un descuento ya creado a la campaña:

```bash
curl -X POST http://localhost:4000/admin/campaigns/<uuid-campaña>/discounts \
  -H 'Content-Type: application/json' \
  -b "access_token=$TOKEN" \
  -d '{ "discount_id": "<uuid-descuento>" }'
```

**Response 201:** `{ "campaign_id": "<uuid-campaña>", "discount_id": "<uuid-descuento>" }`

`DELETE /admin/campaigns/:id` borra la campaña **junto con sus descuentos y sus ofertas relámpago** y responde
`204`. Una campaña que está corriendo responde `422 CAMPAIGN_ACTIVE`; una terminada solo la borra el rol `admin`.

### POST /admin/coupons

```bash
curl -X POST http://localhost:4000/admin/coupons \
  -H 'Content-Type: application/json' \
  -b "access_token=$TOKEN" \
  -d '{
    "code": "HOLA10",
    "type": "percentage",
    "value": 1000,
    "min_amount": 300000,
    "max_uses": 500,
    "max_uses_per_customer": 1,
    "starts_at": "2026-11-01T03:00:00Z",
    "expires_at": "2026-12-31T03:00:00Z"
  }'
```

`code` va en mayúsculas, de 3 a 32 caracteres (letras, números, `_` y `-`). Opcionales: `min_amount`, `max_uses`,
`max_uses_per_customer`, `first_purchase_only`, `category_ids` (hasta 50 categorías) y `expires_at`.

**Response 201:**
```json
{
  "id": "f2e7cf2e-5aa9-4a8c-a481-ff1c184d3f7b",
  "code": "HOLA10",
  "type": "percentage",
  "value": 1000,
  "min_amount": 300000,
  "max_uses": 500,
  "max_uses_per_customer": 1,
  "first_purchase_only": false,
  "category_ids": [],
  "starts_at": "2026-11-01T03:00:00.000Z",
  "expires_at": "2026-12-31T03:00:00.000Z",
  "active": true,
  "uses_count": 0
}
```

Para darlo de baja: `PATCH /admin/coupons/:id` con `{ "active": false }`.

### POST /admin/flash-offers

```bash
curl -X POST http://localhost:4000/admin/flash-offers \
  -H 'Content-Type: application/json' \
  -b "access_token=$TOKEN" \
  -d '{
    "product_id": "<uuid-producto>",
    "discount_id": "<uuid-descuento>",
    "stock": 2,
    "starts_at": "2026-11-29T03:00:00Z",
    "ends_at": "2026-11-29T09:00:00Z"
  }'
```

La oferta usa un descuento que ya existe y que tiene que estar vigente durante toda la oferta
(`422 DISCOUNT_INACTIVE` si no). `variant_id` es opcional.

**Response 201:**
```json
{
  "id": "47596217-3950-4cc7-91fc-a9fc3c738ccf",
  "product_id": "23049b04-6fcd-4094-bffd-2bb531eee92d",
  "variant_id": null,
  "discount_id": "9b297e8e-cf53-4a05-b55d-1b7fa2d56f47",
  "campaign_id": "56940881-f656-45e3-ac94-48425bee3a26",
  "stock": 2,
  "stock_sold": 0,
  "starts_at": "2026-11-29T03:00:00.000Z",
  "ends_at": "2026-11-29T09:00:00.000Z",
  "status": "upcoming"
}
```

`PATCH /admin/flash-offers/:id` acepta `discount_id`, `stock`, `starts_at` y `ends_at`, y solo mientras la oferta
no empezó (`422 CANNOT_EDIT_ACTIVE` después).

### POST /admin/discounts/import

El archivo es un CSV de texto (UTF-8, hasta 1 MB y 1000 filas) con este encabezado exacto y un descuento por fila:

```csv
type,value,scope,scope_id,starts_at,ends_at,campaign_id,non_combinable
percentage,1000,category,<uuid-categoría>,2026-12-07T03:00:00Z,2026-12-08T03:00:00Z,,false
quantity_3x2,1,category,<uuid-categoría>,2026-12-07T03:00:00Z,,,false
```

`ends_at` y `campaign_id` pueden ir vacíos. Una celda que empieza con `=`, `+`, `-` o `@` se rechaza (evita
fórmulas al abrir el archivo en una planilla).

```bash
curl -X POST http://localhost:4000/admin/discounts/import \
  -b "access_token=$TOKEN" \
  -F 'file=@descuentos.csv'
```

**Response 202:**
```json
{
  "job_id": "81d94671-ac39-41c7-b44c-1d20f9b2eade",
  "status": "accepted",
  "message": "Importación en proceso. Consultá el estado con GET /admin/discounts/import/81d94671-ac39-41c7-b44c-1d20f9b2eade"
}
```

Los descuentos se crean en segundo plano. El resultado se consulta con el `job_id` (se guarda 24 horas):

```bash
curl http://localhost:4000/admin/discounts/import/<job_id> -b "access_token=$TOKEN"
```

**Response 200** (dos filas importadas y una rechazada; `row` es la línea del archivo, el encabezado es la 1):
```json
{
  "job_id": "81d94671-ac39-41c7-b44c-1d20f9b2eade",
  "status": "completed",
  "total_rows": 3,
  "imported": 2,
  "errors": [
    { "row": 4, "field": "value", "reason": "la celda no puede empezar con =, +, - o @" }
  ]
}
```

`status` es `processing`, `completed` o `failed`. Sin archivo, con otro encabezado o con más de 1000 filas:
`400 BAD_REQUEST`. Si ninguna fila es válida: `422 NO_VALID_ROWS`.

### GET /admin/pricing/preview

```bash
curl 'http://localhost:4000/admin/pricing/preview?product_id=<uuid-producto>&at=2026-11-29T03:00:00Z' \
  -b "access_token=$TOKEN"
```

**Response 200:** igual estructura que un ítem de `POST /pricing/products` (el primer ejemplo de esta sección es
esta misma respuesta), con los descuentos que estarían vigentes en esa fecha. `variant_id` es opcional.

**Response 400:** `{ "code": "INVALID_DATE", "message": "El parámetro 'at' debe ser una fecha ISO-8601 válida", "correlationId": "uuid" }`

### POST /internal/promotions/flash-stock/decrement

```bash
curl -X POST http://localhost:4000/internal/promotions/flash-stock/decrement \
  -H 'Content-Type: application/json' \
  -H 'X-Internal-Token: changeme-internal-secret' \
  -d '{ "flash_offer_id": "<uuid-oferta>", "quantity": 1, "order_id": "11111111-1111-4111-8111-111111111111" }'
```

El valor de `X-Internal-Token` es el de `INTERNAL_API_SECRET` en el `.env` (`changeme-internal-secret` es el de
ejemplo). `order_id` tiene que ser un UUID.

**Response 200:** `{ "stock_remaining": 1 }`

Cuando se vende la última unidad la respuesta es `{ "stock_remaining": 0 }`, la oferta pasa a `sold_out`, se emite
`flash_offer.sold_out` y el producto vuelve a su precio normal.

**Response 409** (ya no queda stock): `{ "code": "FLASH_OFFER_SOLD_OUT", "message": "El stock de la oferta relámpago se agotó", "correlationId": "uuid" }`

**Response 401** (sin el header o con otro valor): `{ "code": "UNAUTHORIZED", "message": "Invalid internal token", "correlationId": "uuid" }`

---

## Semilla de promociones

```bash
pnpm seed:promotions
# o como parte de la semilla completa (catálogo + promociones):
pnpm db:seed
```

Termina con una línea `{"msg":"promotions.seed done", ...}` que trae los `id` creados (`campaignId`,
`flashOfferId`, `couponId`, `flashProductId`, `mujerCategoryId`).

La semilla crea (idempotente con upsert: se puede correr las veces que haga falta y deja siempre lo mismo;
requiere `pnpm seed:catalog` antes):
- Descuento de categoría "Mujer 20 %" (scope: `category`, vigente siempre).
- Campaña "Black Friday" con `starts_at = 2026-11-29T03:00:00Z` / `ends_at = 2026-11-30T03:00:00Z` (00:00 Argentina), descuento directo 30 % en categoría Mujer, `theme: black_friday`, `non_combinable: true`.
- Oferta relámpago en `zapatilla-running-negra` durante las primeras tres horas del Black Friday (hasta `2026-11-29T06:00:00Z`; **50** unidades; descuento propio 40 % mientras el stock viva).
- Cupón `BFRIDAY30`: 30 % OFF, mínimo $5 000 (500000 centavos), 1000 usos totales, 1 por cliente, vigente solo durante el Black Friday.
- Cuotas: 3, 6 y 12 cuotas sin interés.

Volver a correrla también **reinicia** la demo: la campaña vuelve a `upcoming` y la oferta relámpago a 50 unidades
sin vender.

### Ver el Black Friday activo (reloj simulado)

La campaña tiene fecha fija, así que con el reloj real se ve como `upcoming` antes del 29/11/2026 y como
terminada después. `PROMOTIONS_CLOCK_NOW` congela el reloj del módulo en el instante que se le indique. Con la API
detenida:

Linux, macOS o Git Bash:

```sh
PROMOTIONS_CLOCK_NOW=2026-11-29T03:00:00Z pnpm dev
```

Windows PowerShell:

```powershell
$env:PROMOTIONS_CLOCK_NOW = '2026-11-29T03:00:00Z'; pnpm dev
```

(También se puede descomentar la línea de `PROMOTIONS_CLOCK_NOW` en el `.env`.)

En el primer minuto, el trabajo `promotions.campaign-transitions` pasa la campaña a `active` y emite
`campaign.started`. A partir de ahí:

```sh
curl http://localhost:4000/campaigns/active
# → la campaña "black-friday" con "status":"active"
curl 'http://localhost:4000/offers?limit=2'
# → "total":15; primero la zapatilla con 40 % y "flash":{"units_left":50,...}, después productos con 30 %
curl -X POST http://localhost:4000/coupons/validate -H 'Content-Type: application/json' -d '{ "code": "BFRIDAY30", "subtotal": 700000 }'
# → {"valid":true,"discount_type":"percentage","discount_value":3000,"discount_amount":210000}
```

Qué respeta el reloj simulado y qué no:

| Usa `PROMOTIONS_CLOCK_NOW` | Usa siempre el reloj del sistema |
|---|---|
| `GET /campaigns/*`, `GET /offers` | `POST /pricing/products`, `POST /pricing/cart` |
| `POST /coupons/validate` | Reglas de gestión (`/admin/*`): qué campaña está corriendo o terminada |
| Trabajo de transiciones de campaña y sus eventos | |

Para ver el precio de un producto en otra fecha sin tocar el reloj está `GET /admin/pricing/preview?at=...`.
Al terminar la demo, quitá la variable (en PowerShell: `Remove-Item Env:PROMOTIONS_CLOCK_NOW`) y volvé a correr
`pnpm seed:promotions` para dejar la campaña como estaba.

Las pruebas automáticas no necesitan la variable: inyectan su propio reloj.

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

- `docs/handoff/catalog-api.md` (E3): usa `price_list`, `category_id`, `collection_id` de los productos; recibe eventos `product.updated` de la cola `catalog` para invalidar caché. Ese contrato no se modificó; queda una diferencia sin resolver con su cliente de precios (ver [Qué falta o queda para después](#qué-falta-o-queda-para-después)).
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

Los cinco criterios de aceptación del pedido y dónde se comprueban:

| Criterio del pedido | Prueba |
|---|---|
| 20 % por categoría y 30 % por campaña → 30 % (gana el mayor) | `services/pricing.service.test.ts`, `seed/promotions.seed.integration.spec.ts` |
| 3x2 cobra 2 de 3 unidades iguales | `services/cart-pricing.service.test.ts`, `services/pricing-rules.test.ts` |
| Un cupón con mínimo devuelve cuánto falta si no se llega | `services/coupon.service.test.ts`, `services/cart-pricing.service.test.ts` |
| El Black Friday de ejemplo se activa solo a las 00:00 hora argentina (reloj simulado) | `workers/campaign-transition.processor.integration.spec.ts`, `seed/promotions.seed.integration.spec.ts` |
| La oferta relámpago se agota y vuelve al precio normal | `services/flash-offer.service.integration.spec.ts`, `services/pricing.service.integration.spec.ts` |

El resto de los criterios de la especificación (los `CA-n.m`) y otras comprobaciones:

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
- **Las rutas `/admin/*` responden `500` con `pnpm dev`.** Con una cookie válida, todas las rutas de gestión (las
  de promociones y las de catálogo) devuelven `500 INTERNAL_SERVER_ERROR` cuando la API corre en modo desarrollo.
  `RolesGuard` (`apps/api/src/modules/catalog/guards/roles.guard.ts`) recibe `Reflector` por el constructor sin
  `@Inject(Reflector)`, y el modo desarrollo (`tsx`) no genera los metadatos de tipos que Nest necesita para
  inyectarlo. Con la API compilada funcionan bien. Mientras no se corrija el guard, para probar gestión en local:

  ```sh
  pnpm --filter @aurora/api build
  cd apps/api
  node dist/main.js
  ```

  (`Ctrl+C` para detenerla y `cd ../..` para volver a la raíz.) Las pruebas automáticas no lo detectan porque no
  pasan por `tsx`.
- **El reloj simulado no llega al motor de precios.** `POST /pricing/products` y `POST /pricing/cart` calculan
  siempre con el reloj del sistema: con `PROMOTIONS_CLOCK_NOW` en el Black Friday, `/offers` y `/campaigns/*`
  muestran el 30 %, pero `/pricing/*` sigue devolviendo el precio de hoy. La demo completa de la campaña fuera de
  su fecha se ve en los listados y en `GET /admin/pricing/preview`.
- **El catálogo todavía no muestra el precio final.** El cliente de precios del catálogo
  (`apps/api/src/modules/catalog/services/pricing.client.ts`) espera `GET {E4_API_URL}/prices?product_ids=...`,
  una ruta que este módulo no expone (el precio se pide con `POST /pricing/products`). Aunque se complete
  `E4_API_URL`, `price_final` de `/products` y `/search` sigue en `null`. Hay que acordar entre catálogo y
  promociones cuál de los dos se adapta; mientras tanto las webs pueden pedir el precio directo a
  `POST /pricing/products`.
- No hay rutas para listar descuentos, campañas, cupones ni ofertas relámpago, ni para cargar los planes de cuotas
  (hoy salen solo de la semilla). El backoffice las va a necesitar.
- `GET /metrics` está sin autenticación y solo junta las métricas de este módulo; al sumar las de otros hay que
  compartir el registro o mover la ruta a un módulo común.
- `PROMOTIONS_CACHE_TTL_FLASH` está definida pero ninguna clave la usa todavía.
