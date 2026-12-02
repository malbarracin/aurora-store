# E4 API — Motor de precios y campañas — requerimientos

## Objetivo

Construir el módulo `promotions` de la API: el motor de precios que calcula el precio final de cada producto y cada carrito aplicando los descuentos, cupones y promociones vigentes, y la API de campañas y ofertas relámpago con su gestión desde el backoffice.

Es la única fuente del precio final: ningún otro módulo ni pantalla calcula descuentos.

Entrega:
- `apps/api/src/modules/promotions/`
- `packages/contracts/src/promotions/`
- `docs/handoff/promotions-api.md`

---

## Actores

| Actor | Qué quiere lograr |
| --- | --- |
| Cliente / visitante | Ver el precio final correcto con descuentos, saber si hay promoción activa, aplicar un cupón, ver cuotas sin interés |
| E3 WEB / E4 WEB | Obtener el precio final de cada producto para mostrarlo en el catálogo, la ficha y la página de campaña |
| E5 API (Carrito) | Calcular el precio del carrito con ítems, cupón y código postal |
| E6 API (Checkout) | Confirmar el precio final antes del pago; restar stock de oferta relámpago al pagar |
| E8 API (Fidelización) | Recibir evento `price.dropped` para notificar usuarios con favoritos |
| E9 API (Notificaciones) | Recibir eventos `campaign.started`, `campaign.ended`, `price.dropped` para enviar emails |
| Administrador / marketing (E10) | Crear y editar descuentos, campañas, cupones, ofertas relámpago; cargar por CSV; previsualizar precios |

---

## Historias de usuario

### HU-1 — Precio final de productos

Como cliente (o módulo que llama a la API), quiero recibir el precio final de uno o varios productos con el detalle de lo que se aplicó, para mostrar precios correctos en el catálogo, la ficha y los listados.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-1.1 | Un producto con precio de lista y un descuento directo del 20 % por categoría activo | Se llama `POST /pricing/products` con ese product_id | La respuesta incluye `price_final` = precio de lista − 20 %, `price_before` = precio de lista, `discount_pct` = 20, `ribbon` = "20 % OFF" y `breakdown` con el descuento aplicado |
| CA-1.2 | Un producto con descuento de categoría del 20 % y descuento de campaña del 30 % activos simultáneamente | Se llama `POST /pricing/products` | Gana el mayor (30 %); `discount_pct` = 30; el de 20 % aparece en el desglose pero no se aplica |
| CA-1.3 | Un producto sin ningún descuento vigente | Se llama `POST /pricing/products` | `price_final` = `price_list`; `discount_pct` = 0; `breakdown` vacío |
| CA-1.4 | Un producto con precio de lista de 100 000 y descuento del 95 % (supera el tope) | Se llama `POST /pricing/products` | `price_final` no baja del 10 % del precio de lista (= 10 000); `breakdown` incluye nota del tope aplicado |
| CA-1.5 | Se piden precios de 50 productos en una sola llamada | Se llama `POST /pricing/products` con 50 product_ids | La respuesta incluye los 50 ítems; tiempo de respuesta con caché menor a 200 ms |
| CA-1.6 | El campo `price_before` se envía a la respuesta | El descuento existe pero el precio de lista no estuvo vigente en los últimos 30 días | `price_before` es `null` (no se muestra como precio anterior) |
| CA-1.7 | Se pide el precio de un product_id inexistente | Se llama `POST /pricing/products` con ese ID | El ítem del resultado incluye `error: "NOT_FOUND"` y no interrumpe los demás |

### HU-2 — Precio del carrito

Como E5 API o E6 API, quiero calcular el precio completo de un carrito con sus descuentos, cupón y envío, para mostrar el resumen al cliente antes de pagar.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-2.1 | Un carrito con 3 unidades del mismo producto (SKU igual), promoción 3x2 activa | Se llama `POST /pricing/cart` | Se cobra el precio de 2 unidades; `line_items[].qty_charged` = 2; `promotions` describe la 3x2 |
| CA-2.2 | Un carrito con subtotal menor al mínimo de un cupón | Se llama `POST /pricing/cart` con ese cupón | `coupon.applied` = false; `coupon.reason` = "BELOW_MINIMUM"; `coupon.missing_amount` = diferencia en centavos |
| CA-2.3 | Un carrito con subtotal suficiente y cupón de 15 % | Se llama `POST /pricing/cart` con ese cupón | `coupon.applied` = true; el descuento del cupón se aplica sobre el subtotal ya descontado; `total` = subtotal − descuentos directos − cupón + envío |
| CA-2.4 | Un carrito con `postal_code` que supera el monto mínimo de envío gratis | Se llama `POST /pricing/cart` | `shipping.free` = true; `shipping.amount` = 0 |
| CA-2.5 | Un carrito con `postal_code` que no supera el mínimo de envío gratis | Se llama `POST /pricing/cart` | `shipping.free` = false; `shipping.amount` = monto configurado; `shipping.missing_for_free` = diferencia en centavos |
| CA-2.6 | Campaña marcada como "no acumulable" activa | Se llama `POST /pricing/cart` con un cupón | `coupon.applied` = false; `coupon.reason` = "NOT_COMBINABLE" |
| CA-2.7 | Carrito vacío (cero ítems) | Se llama `POST /pricing/cart` | Respuesta 400 con `code: "EMPTY_CART"` |
| CA-2.8 | Un producto en un carrito cuya oferta relámpago se agotó durante la sesión | Se llama `POST /pricing/cart` | Ese producto aparece con `price_final` = `price_list` (sin descuento de relámpago) y `flash_offer: null` |

### HU-3 — Validar y aplicar cupón

Como cliente, quiero ingresar un cupón y saber si aplica o cuánto falta, para decidir si compro más antes de pagar.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-3.1 | Un cupón válido, no expirado, con usos disponibles y monto suficiente | Se llama `POST /coupons/validate` con ese código y el subtotal | Respuesta 200 con `valid: true`, `discount_type`, `discount_value`, `discount_amount` (en centavos) |
| CA-3.2 | Un cupón con mínimo de compra de $10 000 y subtotal de $7 000 | Se llama `POST /coupons/validate` | `valid: false`; `reason: "BELOW_MINIMUM"`; `missing_amount` = 300 000 centavos |
| CA-3.3 | Un cupón expirado | Se llama `POST /coupons/validate` | `valid: false`; `reason: "EXPIRED"` |
| CA-3.4 | Un cupón que ya usó todos sus usos totales | Se llama `POST /coupons/validate` | `valid: false`; `reason: "MAX_USES_REACHED"` |
| CA-3.5 | Un cliente que ya usó ese cupón el máximo de veces por cliente | Se llama `POST /coupons/validate` con un `customer_id` | `valid: false`; `reason: "CUSTOMER_MAX_USES_REACHED"` |
| CA-3.6 | Un cupón de "primera compra" para un cliente que ya compró | Se llama `POST /coupons/validate` con `customer_id` que tiene historial | `valid: false`; `reason: "FIRST_PURCHASE_ONLY"` |
| CA-3.7 | Un código de cupón inexistente | Se llama `POST /coupons/validate` | `valid: false`; `reason: "NOT_FOUND"` |
| CA-3.8 | Se llama 20 veces seguidas con el mismo código desde la misma IP (prueba de rate limit) | Se llama `POST /coupons/validate` en exceso | A partir del límite configurado, 429 con `Retry-After` |

### HU-4 — Campañas activas y próximas

Como cliente (a través de E4 WEB o E3 WEB), quiero ver qué campañas están activas ahora y cuáles vienen pronto, para aprovechar las ofertas o prepararme para ellas.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-4.1 | Una campaña Black Friday con `starts_at` en el futuro | Se llama `GET /campaigns/active` antes de esa hora | La campaña NO aparece en la respuesta |
| CA-4.2 | Son exactamente las 00:00 hora argentina del día definido para el Black Friday | Se llama `GET /campaigns/active` | La campaña aparece en la respuesta; los productos de la campaña tienen sus descuentos aplicados |
| CA-4.3 | Una campaña con `ends_at` pasado | Se llama `GET /campaigns/active` | La campaña NO aparece; se emitió el evento `campaign.ended` |
| CA-4.4 | Una campaña a punto de empezar (< 7 días) | Se llama `GET /campaigns/upcoming` | La campaña aparece con sus fechas, banner y tema |
| CA-4.5 | Se pide el slug de una campaña existente | Se llama `GET /campaigns/:slug` | Respuesta con fechas, banner (`image_url`, `text`, `href`), tema de color, productos con descuentos y estado (`active` / `upcoming` / `ended`) |
| CA-4.6 | Se pide el slug de una campaña inexistente | Se llama `GET /campaigns/:slug` | 404 `code: "NOT_FOUND"` |
| CA-4.7 | Hay varios productos con descuento vigente | Se llama `GET /offers` | Lista de productos con `price_final < price_list`, ordenados por `discount_pct` descendente |

### HU-5 — Ofertas relámpago

Como cliente, quiero ver las ofertas relámpago con las unidades que quedan y el tiempo restante, para decidir rápido si compro.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-5.1 | Una oferta relámpago con 5 unidades y `ends_at` en 2 horas | Se llama `GET /offers` o `GET /campaigns/:slug` | La oferta incluye `flash: { units_left: 5, ends_at: "<ISO>" }` |
| CA-5.2 | La última unidad de una oferta relámpago se paga (E6 API descuenta el stock) | El stock de la oferta llega a 0 | Se emite evento `flash_offer.sold_out`; las llamadas siguientes devuelven ese producto con `price_final = price_list` y sin `flash` |
| CA-5.3 | Una oferta relámpago llega a su `ends_at` sin agotarse | Pasa la hora de fin | Los productos vuelven a su precio normal; se emite `campaign.ended` (o un evento equivalente del relámpago) |

### HU-6 — Gestión de descuentos y campañas (backoffice)

Como administrador o usuario de marketing, quiero crear, editar y previsualizar descuentos, cupones, campañas y ofertas relámpago desde el backoffice, para preparar las promociones antes de que empiecen.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-6.1 | Un usuario sin rol `admin` o `marketing` intenta crear un descuento | Se llama `POST /admin/discounts` sin JWT o con rol incorrecto | 401 / 403 según corresponda |
| CA-6.2 | Un usuario `admin` crea un descuento directo del 30 % para la categoría "Mujer" con vigencia futura | Se llama `POST /admin/discounts` con los datos correctos | 201 con el descuento creado; aún no afecta precios (no está vigente) |
| CA-6.3 | Se crea una campaña Black Friday con `starts_at` y `ends_at` y se le asocian descuentos | Se usa `POST /admin/campaigns` y `POST /admin/campaigns/:id/discounts` | 201 en cada caso; al llegar `starts_at` se activa sola y se emite `campaign.started` |
| CA-6.4 | Se pide vista previa del precio de un producto en una fecha futura | Se llama `GET /admin/pricing/preview?product_id=...&at=<ISO>` | Respuesta con el precio que tendría ese producto en esa fecha según los descuentos y campañas programados |
| CA-6.5 | Se carga un CSV de descuentos masivos con 500 filas válidas | Se llama `POST /admin/discounts/import` con el archivo | 202 aceptado; procesamiento asíncrono; al terminar, todos los descuentos quedan creados |
| CA-6.6 | El CSV de carga masiva tiene filas con errores de formato | Se llama `POST /admin/discounts/import` | La respuesta del job incluye las filas con error y su motivo; las filas válidas se importan igual |
| CA-6.7 | Se edita el descuento de una campaña activa | Se llama `PATCH /admin/discounts/:id` | La caché de precios de Redis se invalida; las siguientes llamadas a `/pricing/products` reflejan el cambio |
| CA-6.8 | Se crea un cupón con límite de usos | Se llama `POST /admin/coupons` | 201; el campo `uses_total` y `uses_per_customer` quedan guardados; el sistema los respeta al validar |

### HU-7 — Cuotas sin interés

Como cliente, quiero ver la opción de pagar en cuotas sin interés cuando aplica, para decidir si me conviene financiar la compra.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-7.1 | Un producto con cuotas sin interés en 3, 6 o 12 cuotas por campaña | Se llama `POST /pricing/products` | La respuesta incluye `installments: [{ count: 3, amount: <centavos> }, ...]` con el monto por cuota |
| CA-7.2 | No hay cuotas sin interés configuradas | Se llama `POST /pricing/products` | `installments` = `[]` |

---

## Reglas de negocio

- RN-1: El orden de aplicación es: precio de lista → mejor descuento directo vigente (no se suman; gana el mayor) → promoción por cantidad → cupón sobre el subtotal ya descontado → envío.
- RN-2: Un cupón se combina con descuentos directos salvo que la campaña esté marcada como "no acumulable". Solo un cupón por compra.
- RN-3: El precio final nunca baja del 10 % del precio de lista.
- RN-4: "Precio anterior" (`price_before`) solo si ese precio estuvo vigente en los últimos 30 días; si no, `price_before = null`.
- RN-5: Las campañas empiezan y terminan a la hora exacta en zona `America/Argentina/Buenos_Aires`.
- RN-6: El stock de una oferta relámpago es independiente del stock de catálogo (E3 API); se descuenta al pagar (E6 API).
- RN-7: Agotado el stock de una oferta relámpago, el producto vuelve a su precio normal antes de que el cliente pague; se emite `flash_offer.sold_out`.
- RN-8: Todo cálculo devuelve el desglose completo (`breakdown`): qué regla se aplicó, con qué valor y por qué.
- RN-9: Todo el dinero se maneja en centavos enteros (ARS); el redondeo es hacia abajo (floor) y se prueba con casos concretos.
- RN-10: Los precios calculados se guardan en caché Redis con TTL corto; la caché se invalida al crear o editar un descuento, cupón o campaña.
- RN-11: El motor no inventa datos de producto; los recibe en la llamada (precio de lista, category_id, variant_id) o los consulta a E3 API.
- RN-12: Los descuentos directos aceptan ámbito: producto, variante, categoría, colección (y marca, si el catálogo la agrega). Pueden ser porcentaje o monto fijo.
- RN-13: La promoción "3x2" cobra 2 de cada grupo de 3 unidades iguales (mismo SKU). La "2° al 50 %" aplica 50 % a la segunda unidad del mismo SKU.
- RN-14: El cupón puede restringirse a: porcentaje o monto fijo, monto mínimo de compra, categorías, primera compra, usos totales, usos por cliente y fecha de expiración.
- RN-15: El envío gratis se activa cuando el subtotal después de descuentos directos y promociones por cantidad supera el umbral configurado (el cupón no afecta el umbral de envío gratis).
- RN-16: Los roles que pueden gestionar (crear/editar/eliminar) son `admin` y `marketing`; `admin` puede además eliminar campañas pasadas y configurar cuotas.
- RN-17: Todo cambio de backoffice queda auditado (quién, cuándo, qué cambió).
- RN-18: La carga masiva por CSV es asíncrona (202); las filas válidas se importan aunque haya errores en otras filas.
- RN-19: `banner.href` en campañas solo acepta rutas internas (misma validación que `safeInternalHref` del paquete `@aurora/ui/season-theme-server`); `banner.text` se trata como texto plano.

---

## Datos

### Descuento (`Discount`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `id` | UUID | generado | — |
| `type` | enum: `percentage` \| `fixed_amount` | sí | — |
| `value` | Int (centavos si fixed_amount; 1–10 000 si percentage, donde 10 000 = 100.00 %) | sí | > 0; si porcentaje ≤ 10 000 |
| `scope` | enum: `product` \| `variant` \| `category` \| `collection` | sí | — |
| `scope_id` | UUID | sí | debe existir en E3 |
| `starts_at` | ISO-8601 datetime (hora argentina) | sí | — |
| `ends_at` | ISO-8601 datetime (hora argentina) | no | > `starts_at` si presente |
| `campaign_id` | UUID FK | no | — |
| `non_combinable` | bool | no | default false |
| `created_by` | UUID (account_id) | generado | — |
| `created_at` | ISO-8601 | generado | — |

### Cupón (`Coupon`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `id` | UUID | generado | — |
| `code` | string 3–32 chars, A-Z 0-9 guion | sí | único, case-insensitive |
| `type` | enum: `percentage` \| `fixed_amount` | sí | — |
| `value` | Int | sí | > 0 |
| `min_amount` | Int centavos | no | ≥ 0 |
| `max_uses` | Int | no | ≥ 1 |
| `max_uses_per_customer` | Int | no | ≥ 1 |
| `first_purchase_only` | bool | no | default false |
| `category_ids` | UUID[] | no | deben existir en E3 |
| `starts_at` | ISO-8601 | sí | — |
| `expires_at` | ISO-8601 | no | > `starts_at` |
| `active` | bool | no | default true |

### Campaña (`Campaign`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `id` | UUID | generado | — |
| `name` | string 1–100 | sí | — |
| `slug` | string slug | sí | único |
| `starts_at` | ISO-8601 (hora argentina) | sí | — |
| `ends_at` | ISO-8601 (hora argentina) | sí | > `starts_at` |
| `banner.image_url` | URL absoluta o ruta interna | no | — |
| `banner.text` | string ≤ 200 | no | texto plano |
| `banner.href` | ruta interna | no | pasa `safeInternalHref` |
| `theme` | enum: `default` \| `black_friday` \| `cyber_monday` \| `hot_sale` | no | default `default` |
| `non_combinable` | bool | no | default false |

### Oferta relámpago (`FlashOffer`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `id` | UUID | generado | — |
| `product_id` | UUID FK | sí | debe existir en E3 |
| `variant_id` | UUID FK | no | variante específica o null = todos |
| `discount_id` | UUID FK | sí | descuento vigente durante la oferta |
| `stock` | Int | sí | > 0 |
| `stock_sold` | Int | generado | default 0 |
| `starts_at` | ISO-8601 | sí | — |
| `ends_at` | ISO-8601 | sí | > `starts_at` |

### Respuesta de precio de producto (`ProductPricing`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `product_id` | UUID | — |
| `variant_id` | UUID \| null | null = precio del producto base |
| `price_list` | Int centavos | — |
| `price_final` | Int centavos | — |
| `price_before` | Int centavos \| null | null si no estuvo vigente en 30 días |
| `discount_pct` | number 0–100 con 2 dec | 0 si sin descuento |
| `ribbon` | string \| null | "30 % OFF", "3x2", etc. |
| `installments` | `{ count: Int, amount: Int }[]` | cuotas sin interés |
| `breakdown` | object[] | detalle de lo aplicado |
| `flash` | `{ units_left: Int, ends_at: ISO }` \| null | — |

### Respuesta de precio del carrito (`CartPricing`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `line_items` | array | precio por ítem, qty_charged, descuentos |
| `subtotal` | Int centavos | antes de cupón y envío |
| `discounts` | object[] | cada descuento directo aplicado |
| `promotions` | object[] | 3x2, 2°al50% |
| `coupon` | `{ code, applied, discount_amount, reason?, missing_amount? }` \| null | — |
| `shipping` | `{ free, amount, missing_for_free? }` | — |
| `total` | Int centavos | — |
| `installments` | array | cuotas del total |

---

## Estados y permisos

### Estados de Descuento
- `scheduled` → `active` (al llegar `starts_at`) → `expired` (al llegar `ends_at` o si se desactiva)
- Se puede pausar/reactivar desde admin antes de que empiece.

### Estados de Campaña
- `upcoming` → `active` (al llegar `starts_at`) → `ended` (al llegar `ends_at`)
- Transición automática; también se puede finalizar manualmente desde admin.

### Estados de Oferta Relámpago
- `upcoming` → `active` → `sold_out` (stock = 0) | `ended` (llegó `ends_at`)

### Permisos

| Acción | Rol requerido |
| --- | --- |
| `GET /pricing/products`, `GET /pricing/cart` | ninguno (público) |
| `POST /coupons/validate` | ninguno (público, rate-limited) |
| `GET /campaigns/active`, `GET /campaigns/upcoming`, `GET /campaigns/:slug`, `GET /offers` | ninguno (público) |
| `POST /admin/discounts`, `PATCH /admin/discounts/:id`, `DELETE /admin/discounts/:id` | `admin` o `marketing` |
| `POST /admin/campaigns`, `PATCH /admin/campaigns/:id`, `DELETE /admin/campaigns/:id` | `admin` o `marketing` |
| `POST /admin/coupons`, `PATCH /admin/coupons/:id` | `admin` o `marketing` |
| `POST /admin/flash-offers`, `PATCH /admin/flash-offers/:id` | `admin` o `marketing` |
| `POST /admin/discounts/import` (CSV) | `admin` o `marketing` |
| `GET /admin/pricing/preview` | `admin` o `marketing` |
| `DELETE /admin/campaigns/:id` (campañas pasadas) | solo `admin` |
| Configurar cuotas | solo `admin` |

---

## Casos borde y errores

- **Descuentos solapados en el mismo producto**: el motor evalúa todos los vigentes y elige el mayor; nunca los suma (salvo promoción por cantidad que es acumulable por diseño con descuentos directos).
- **Concurrencia en oferta relámpago**: dos compradores llegan al último stock al mismo tiempo → solo uno confirma (E6 API descuenta con SELECT FOR UPDATE en el stock del relámpago); el otro ve precio normal.
- **Cambio de precio durante una sesión**: el carrito se recalcula en cada llamada a `/pricing/cart`; no persiste el precio calculado.
- **Cupón con categorías restringidas**: si ningún ítem del carrito pertenece a las categorías del cupón → `reason: "NO_ELIGIBLE_ITEMS"`.
- **Campaña sin productos**: válida; `products` = `[]`.
- **CSV con cero filas válidas**: respuesta de error 422 y no se importa nada.
- **CSV con más de 1000 filas**: límite de 1 000 filas por carga; el resto se rechaza con indicación de límite.
- **Caché Redis caída**: el motor calcula en frío y responde (degradación elegante); loguea warning.
- **`at` inválido en vista previa**: 400 con mensaje claro.
- **Mismo cupón enviado dos veces en el mismo request de carrito**: se toma una vez.
- **Redondeo de cuotas**: el monto por cuota es `floor(total / count)`; si hay centavos restantes se suman a la última cuota.

---

## Requisitos no funcionales

- **Rendimiento**: `POST /pricing/products` con caché < 50 ms p95; sin caché < 200 ms p95. Aguantar el pico de tráfico de Black Friday (el catálogo de E3 ya lo menciona como requisito del proyecto).
- **Precisión**: todos los cálculos de dinero en centavos enteros; ningún float en la lógica de precios.
- **Pruebas**: más de 40 casos de prueba del motor (combinaciones, cupones, redondeos) en verde.
- **Observabilidad**: logs JSON estructurados con `correlationId` en cada cálculo; métricas de caché (hit/miss) en `/metrics`.
- **Idioma**: castellano rioplatense en todos los textos de respuesta de error orientados al cliente.
- **Accesibilidad**: este hito es API pura, sin pantallas; aplica a los textos que E4 WEB muestra.
- **Seguridad**: `banner.href` validado con `safeInternalHref`; `banner.text` tratado como texto plano; rate limit en `POST /coupons/validate`; roles verificados en todos los endpoints de gestión.
- **Zona horaria**: todas las comparaciones de fechas de campaña usan `America/Argentina/Buenos_Aires`.

---

## Alcance

- **Incluye**:
  - `POST /pricing/products` — precio de uno o varios productos/variantes
  - `POST /pricing/cart` — precio completo del carrito con cupón y envío
  - `POST /coupons/validate` — validación de cupón
  - `GET /campaigns/active`, `GET /campaigns/upcoming`, `GET /campaigns/:slug`
  - `GET /offers` — productos con descuento vigente hoy
  - Estado en vivo de ofertas relámpago (unidades restantes y hora de fin)
  - Gestión admin: descuentos, campañas, cupones, ofertas relámpago (`/admin/*`)
  - Carga masiva por CSV de descuentos
  - Vista previa del precio en una fecha (`GET /admin/pricing/preview`)
  - Tipos de descuento: directo, por cantidad (3x2, 2° al 50 %), cupón, envío gratis, cuotas sin interés
  - Eventos: `campaign.started`, `campaign.ended`, `flash_offer.sold_out`, `price.dropped`
  - Módulo NestJS `promotions` con cola BullMQ propia
  - Contratos Zod en `packages/contracts/src/promotions/`
  - Semilla con un Black Friday de ejemplo (activable con reloj simulado)
  - `docs/handoff/promotions-api.md`

- **Fuera de alcance**:
  - Pantallas (E4 WEB y carga en backoffice E10 WEB)
  - Puntos o cashback
  - Precios por cliente o mayoristas
  - Integración real con proveedores de pagos para cuotas (la configuración de cuotas es interna)
  - Lógica de pedidos o confirmación de pago (eso es E6 API)

---

## Dependencias

| Módulo | Qué se usa |
| --- | --- |
| **E3 API** (P-4) | Precio de lista (`price_list`) de productos y variantes; `category_id`, `collection_id` para aplicar descuentos por ámbito; evento `product.updated` de la cola `catalog` para invalidar caché. Contrato en `docs/handoff/catalog-api.md` |
| **E5 API** | Llama a `POST /pricing/cart` para calcular el carrito |
| **E6 API** | Llama a `POST /pricing/cart` antes del pago; descuenta stock de oferta relámpago al confirmar el pago |
| **E8 API** | Recibe evento `price.dropped` para notificar usuarios con favoritos |
| **E9 API** | Recibe eventos `campaign.started`, `campaign.ended`, `price.dropped` para enviar emails |
| **E10 API** | Usa todos los endpoints `/admin/*` del módulo promotions |
| **`@aurora/ui/season-theme-server`** | `safeInternalHref` y `validateSeasonTheme` para validar `banner.href` y el `theme` de campaña antes de guardarlos |

---

## Decisiones de la persona

| Fecha | Pregunta | Respuesta |
| --- | --- | --- |
| — | — | — |
