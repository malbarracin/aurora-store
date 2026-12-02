# E3 API — Catálogo y búsqueda — Requerimientos

## Objetivo

Construir el módulo de catálogo de Aurora Store como API backend (NestJS). El módulo expone:

- El catálogo público (productos, variantes, stock, precios, fotos, categorías, colecciones) para la tienda web.
- La búsqueda con tolerancia a errores de tipeo, sinónimos, filtros y facetas indexada en Meilisearch por cola.
- La gestión de catálogo para el panel de administración (crear, editar, publicar, archivar, gestionar stock).
- El servicio interno de reserva de stock que usa el módulo de checkout (E6).
- Los eventos de dominio que consumen otros módulos.
- Una semilla de 60 productos con variantes, stock y fotos.

El módulo no calcula descuentos: guarda el precio de lista y, si E4 API ya está disponible, devuelve el precio final calculado por E4.

---

## Actores

| Actor | Qué quiere lograr |
|---|---|
| Cliente de la tienda (visitante / comprador) | Explorar el catálogo, buscar productos, ver fichas con variantes y stock, navegar la home |
| Administrador / equipo Aurora | Crear, editar, publicar y archivar productos, variantes, fotos, categorías; ajustar stock con motivo |
| Módulo de Checkout (E6, interno) | Reservar, confirmar y liberar unidades de una variante |
| Módulo de Precios (E4 API, externo) | Recibir eventos de producto para calcular precios; ofrecer precio final al catálogo |
| Módulo de Notificaciones / Email (E9 API) | Recibir eventos `stock.back_in_stock` para notificar a suscriptores |
| Otros módulos del sistema | Consumir eventos `product.updated` y `stock.changed` |

---

## Historias de usuario

### HU-1 — Explorar el catálogo por categoría y colección

Como cliente de la tienda, quiero navegar el catálogo filtrando por categoría o colección y ordenar los resultados, para encontrar productos sin saber su nombre exacto.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-1.1 | Que existen productos publicados en la categoría "Mujer" | Cuando el cliente hace `GET /categories/mujer/products` | Entonces la respuesta incluye solo productos publicados de esa categoría, con paginación (page, limit, total) |
| CA-1.2 | Que se piden productos con `order=price_asc` | Cuando el cliente aplica ese orden | Entonces los productos vienen ordenados de menor a mayor precio de lista |
| CA-1.3 | Que se piden productos con `order=price_desc`, `order=newest`, `order=best_seller` | Cuando el cliente aplica cada uno | Entonces los resultados se ordenan por precio descendente, fecha de publicación descendente y unidades vendidas descendente, respectivamente |
| CA-1.4 | Que se pide una página fuera del rango | Cuando el cliente hace `GET /categories/mujer/products?page=999` y no hay resultados | Entonces la respuesta devuelve `items: []` con `total` correcto y HTTP 200 |
| CA-1.5 | Que el cliente filtra por rango de precios, talla y color | Cuando combina dos o más filtros | Entonces solo se devuelven productos que cumplen todos los filtros simultáneamente |
| CA-1.6 | Que el cliente pide una colección | Cuando hace `GET /collections/:slug/products` | Entonces la respuesta incluye los productos de esa colección con la misma estructura que por categoría |

### HU-2 — Buscar productos con autocompletado

Como cliente de la tienda, quiero buscar productos con texto libre y ver sugerencias mientras escribo, para encontrar lo que busco aunque cometa un error de tipeo.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-2.1 | Que el índice de Meilisearch está actualizado | Cuando el cliente hace `GET /search?q=zapatila negra` (con un error de tipeo) | Entonces la respuesta incluye productos de zapatillas negras (tolerancia a tipeo activa) |
| CA-2.2 | Que existen productos "remera" y el sinónimo configurado es "remera" = "camiseta" | Cuando el cliente busca "camiseta" | Entonces los resultados incluyen productos de remeras aunque su nombre diga "remera" |
| CA-2.3 | Que el cliente escribe 2 o más caracteres | Cuando hace `GET /search/autocomplete?q=zap` | Entonces la respuesta devuelve hasta 5 sugerencias de nombres de productos o categorías, en menos de 200 ms |
| CA-2.4 | Que se busca con `q` vacío o sin parámetro | Cuando el cliente llama a `/search?q=` | Entonces la API devuelve HTTP 400 con mensaje de validación |
| CA-2.5 | Que el cliente busca con filtros y facetas | Cuando hace `GET /search?q=zapatilla&category=mujer&color=negro` | Entonces la respuesta incluye solo productos que cumplen los filtros, y las facetas (color, talla, categoría) devuelven el conteo correcto para cada valor |

### HU-3 — Ver la ficha de un producto

Como cliente de la tienda, quiero ver la ficha de un producto con todas sus variantes, stock, fotos y datos SEO, para decidir si lo compro.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-3.1 | Que el producto existe y está publicado | Cuando el cliente hace `GET /products/:slug` | Entonces la respuesta incluye: nombre, descripción, categoría, colecciones, variantes (talla, color, SKU), stock por variante, fotos ordenadas, precio de lista y precio final (si E4 está disponible), datos SEO (title, description, og:image) |
| CA-3.2 | Que el producto no existe o está archivado | Cuando el cliente pide `GET /products/:slug` | Entonces la API devuelve HTTP 404 |
| CA-3.3 | Que E4 API no está disponible | Cuando el cliente pide la ficha | Entonces la respuesta devuelve `price_list` y `price_final: null` sin romper (degradación elegante) |
| CA-3.4 | Que una variante tiene `stock = 0` | Cuando el cliente ve la ficha | Entonces esa variante aparece marcada como sin stock (`in_stock: false`) y el cliente no puede agregarla al carrito |
| CA-3.5 | Que el producto tiene fotos en MinIO | Cuando el cliente pide la ficha | Entonces las fotos vienen como URLs firmadas o públicas válidas, en orden definido por el administrador |

### HU-4 — Ver la home de la tienda

Como cliente de la tienda, quiero ver en la home los productos destacados, las colecciones y los más vendidos, para descubrir novedades y los mejores productos.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-4.1 | Que existen productos marcados como destacados | Cuando el cliente hace `GET /home` | Entonces la respuesta incluye una sección `featured` con los productos destacados (máx. definido por RN-7) |
| CA-4.2 | Que existen colecciones activas | Cuando el cliente hace `GET /home` | Entonces la respuesta incluye una sección `collections` con nombre, foto y slug de cada colección activa |
| CA-4.3 | Que existen productos con ventas registradas | Cuando el cliente hace `GET /home` | Entonces la respuesta incluye una sección `best_sellers` con los N más vendidos (N definido por RN-7) |
| CA-4.4 | Que alguna sección no tiene datos | Cuando el cliente hace `GET /home` | Entonces esa sección devuelve lista vacía, no error |

### HU-5 — Gestionar productos desde el panel de administración

Como administrador, quiero crear, editar, publicar y archivar productos con sus variantes, fotos y categorías, para mantener el catálogo actualizado.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-5.1 | Que el administrador está autenticado (token válido de E2) | Cuando hace `POST /admin/products` con datos válidos | Entonces el producto se crea con estado `draft`, se devuelve HTTP 201 con el producto completo |
| CA-5.2 | Que el producto existe en estado `draft` | Cuando el administrador hace `PATCH /admin/products/:id/publish` | Entonces el producto pasa a estado `published`, se emite evento `product.updated` y se encola la indexación en Meilisearch |
| CA-5.3 | Que el producto está publicado | Cuando el administrador hace `PATCH /admin/products/:id/archive` | Entonces el producto pasa a estado `archived`, se emite evento `product.updated` y se elimina del índice de búsqueda |
| CA-5.4 | Que se envían datos inválidos (nombre vacío, precio negativo, etc.) | Cuando el administrador llama a cualquier endpoint de gestión | Entonces la API devuelve HTTP 422 con un listado de errores por campo |
| CA-5.5 | Que el administrador no está autenticado o no tiene rol admin | Cuando llama a cualquier endpoint `/admin/` | Entonces la API devuelve HTTP 401 o HTTP 403 según corresponda |
| CA-5.6 | Que el administrador sube fotos de un producto | Cuando hace `POST /admin/products/:id/photos` con un archivo | Entonces la foto se sube a MinIO y se asocia al producto con un orden; la respuesta incluye la URL y el id de la foto |
| CA-5.7 | Que el administrador reordena las fotos | Cuando hace `PATCH /admin/products/:id/photos/order` | Entonces el orden se persiste y la ficha pública refleja el nuevo orden |

### HU-6 — Gestionar variantes desde el panel de administración

Como administrador, quiero agregar y editar variantes (talla, color, SKU) de un producto, para que el cliente pueda elegir la opción que quiere comprar.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-6.1 | Que el producto existe | Cuando el administrador hace `POST /admin/products/:id/variants` con talla, color y SKU | Entonces la variante se crea, se asocia al producto y se devuelve HTTP 201 |
| CA-6.2 | Que el SKU ya existe en otra variante | Cuando el administrador intenta crear la variante | Entonces la API devuelve HTTP 422 con mensaje "SKU duplicado" |
| CA-6.3 | Que la variante existe | Cuando el administrador hace `PATCH /admin/variants/:id` | Entonces los campos actualizados se persisten y se emite `product.updated` |

### HU-7 — Gestionar categorías desde el panel de administración

Como administrador, quiero crear y editar categorías y colecciones, para organizar el catálogo.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-7.1 | Que el administrador hace `POST /admin/categories` con nombre y slug | Cuando los datos son válidos | Entonces la categoría se crea y se devuelve HTTP 201 |
| CA-7.2 | Que el slug ya existe | Cuando el administrador intenta crear la categoría | Entonces la API devuelve HTTP 422 con mensaje "slug duplicado" |
| CA-7.3 | Que el administrador hace `POST /admin/collections` | Cuando los datos son válidos | Entonces la colección se crea con productos asociados opcionales |

### HU-8 — Ajustar el stock con motivo desde el panel de administración

Como administrador, quiero ajustar el stock de una variante indicando un motivo, para mantener el inventario correcto y tener trazabilidad de los cambios.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-8.1 | Que la variante existe y el ajuste tiene motivo (ej. "inventario físico") | Cuando el administrador hace `POST /admin/variants/:id/stock-adjustments` con `delta` y `reason` | Entonces el stock se actualiza, se emite `stock.changed`, se encola re-indexación y si el stock pasa de 0 a >0 también se emite `stock.back_in_stock` |
| CA-8.2 | Que el delta llevaría el stock a un valor negativo | Cuando el administrador intenta el ajuste | Entonces la API devuelve HTTP 422 con mensaje de stock insuficiente |
| CA-8.3 | Que el ajuste no incluye `reason` | Cuando el administrador llama al endpoint | Entonces la API devuelve HTTP 422 con mensaje "El motivo es obligatorio" |

### HU-9 — Reservar, confirmar y liberar stock (servicio interno E6)

Como módulo de Checkout (E6), quiero reservar stock al crear una orden, confirmarlo al pagar y liberarlo al cancelar, para garantizar que no se vende más de lo disponible.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-9.1 | Que la variante tiene 1 unidad disponible y llegan dos reservas simultáneas | Cuando ambas llaman a `POST /internal/stock/reserve` al mismo tiempo | Entonces solo una recibe HTTP 200 con la reserva confirmada; la otra recibe HTTP 409 "stock insuficiente" |
| CA-9.2 | Que la reserva existe y el pago se confirma | Cuando E6 llama a `POST /internal/stock/confirm/:reservationId` | Entonces la reserva se consolida como venta, el stock reservado se descuenta del disponible definitivamente |
| CA-9.3 | Que la reserva existe y la orden se cancela | Cuando E6 llama a `POST /internal/stock/release/:reservationId` | Entonces las unidades reservadas se devuelven al stock disponible y si el stock pasa de 0 a >0 se emite `stock.back_in_stock` |
| CA-9.4 | Que la reserva existe y no se confirma ni libera en el tiempo límite | Cuando vence el TTL de la reserva (RN-5) | Entonces el sistema libera la reserva automáticamente y emite `stock.changed` |

### HU-10 — Mantener el índice de búsqueda actualizado

Como sistema, quiero que los cambios en productos y stock se reflejen en Meilisearch en menos de 1 minuto, para que las búsquedas siempre sean actuales.

| CA | Dado | Cuando | Entonces |
|---|---|---|---|
| CA-10.1 | Que un producto se publica o se edita | Cuando se procesa el evento en la cola | Entonces el documento en Meilisearch se actualiza en menos de 60 segundos |
| CA-10.2 | Que un producto se archiva | Cuando se procesa el evento | Entonces el documento se elimina del índice de Meilisearch |
| CA-10.3 | Que el worker de indexación falla | Cuando se reintenta la tarea | Entonces el job se reintenta con backoff exponencial (máx. 3 intentos) sin duplicar el documento |
| CA-10.4 | Que se ejecuta la semilla | Cuando termina la semilla | Entonces los 60 productos están indexados en Meilisearch y la búsqueda los encuentra |

---

## Reglas de negocio

- **RN-1** — Solo los productos con estado `published` son visibles en los endpoints públicos (`/products`, `/search`, `/categories`, `/home`). Los estados `draft` y `archived` solo los ve el administrador.
- **RN-2** — El catálogo almacena el precio de lista (`price_list`). No calcula descuentos ni precios de oferta. Si E4 API está disponible, el catálogo llama a E4 para obtener `price_final` y lo incluye en la respuesta; si E4 no responde, devuelve `price_final: null` sin error.
- **RN-3** — Cada variante tiene un SKU único en todo el catálogo.
- **RN-4** — El stock disponible de una variante se calcula como: `stock_on_hand - stock_reserved`. El stock nunca puede quedar negativo ni por ajuste ni por reserva.
- **RN-5** — Una reserva de stock tiene un TTL de 15 minutos. Si no se confirma ni se libera en ese tiempo, el sistema la libera automáticamente.
- **RN-6** — Los ajustes de stock del administrador requieren un motivo (`reason`) obligatorio y se registran en un log de auditoría (tabla `StockAdjustment`).
- **RN-7** — La sección `featured` de la home muestra hasta 12 productos; `best_sellers` muestra hasta 8 productos. Estos límites son configurables por variable de entorno (`HOME_FEATURED_MAX`, `HOME_BEST_SELLERS_MAX`) y los valores por defecto son 12 y 8.
- **RN-8** — Los sinónimos de búsqueda se configuran en Meilisearch al iniciar el servicio (semilla de sinónimos). El par inicial incluye `"remera" ↔ "camiseta"`. Otros pares pueden agregarse sin reiniciar la API.
- **RN-9** — La indexación en Meilisearch es asincrónica y se hace por cola BullMQ. Los errores de indexación no impactan la respuesta al cliente.
- **RN-10** — La semilla carga exactamente 60 productos distribuidos en las 4 categorías: Mujer, Hombre, Niños, Accesorios. Cada producto tiene al menos una variante, stock inicial > 0 y al menos una foto libre de derechos.
- **RN-11** — Los datos SEO por producto son: `seo_title` (máx. 70 caracteres), `seo_description` (máx. 160 caracteres) y `seo_image` (URL a MinIO).
- **RN-12** — La concurrencia en reservas se resuelve con una transacción atómica en la base de datos (SELECT FOR UPDATE o equivalent en Prisma). El mecanismo garantiza que dos reservas simultáneas de la última unidad resulten en solo una exitosa.
- **RN-13** — Las fotos se almacenan en MinIO. El catálogo guarda la clave del objeto (`key`) y genera URLs al responder. El bucket de fotos de catálogo se llama `catalog` (configurable por variable de entorno `MINIO_CATALOG_BUCKET`).
- **RN-14** — Los endpoints internos (`/internal/stock/*`) no son accesibles desde la web pública. Se protegen con un secret compartido (`INTERNAL_API_SECRET`) en un header `X-Internal-Token`.
- **RN-15** — El evento `stock.back_in_stock` se emite solo cuando el stock de una variante pasa de exactamente 0 a un valor mayor que 0 (ya sea por ajuste del administrador o por liberación de reserva).

---

## Datos

### Producto (`Product`)

| Campo | Tipo y formato | Obligatorio | Validación |
|---|---|---|---|
| `id` | UUID | sí (auto) | Generado por la base de datos |
| `name` | string, 1–200 chars | sí | No vacío |
| `slug` | string, formato `kebab-case` | sí (auto desde name) | Único en la tabla; solo letras, números y guiones |
| `description` | string, hasta 5000 chars | no | — |
| `price_list` | decimal(12,2), positivo | sí | > 0 |
| `status` | enum: `draft`, `published`, `archived` | sí | Valor del enum |
| `category_id` | UUID FK → Category | sí | Categoría existente |
| `seo_title` | string, máx. 70 chars | no | — |
| `seo_description` | string, máx. 160 chars | no | — |
| `seo_image` | string URL | no | URL válida |
| `featured` | boolean | sí | default false |
| `created_at` | timestamp UTC | sí (auto) | — |
| `updated_at` | timestamp UTC | sí (auto) | — |

### Variante (`Variant`)

| Campo | Tipo y formato | Obligatorio | Validación |
|---|---|---|---|
| `id` | UUID | sí (auto) | — |
| `product_id` | UUID FK → Product | sí | Producto existente |
| `sku` | string, 3–50 chars | sí | Único globalmente |
| `color` | string, 1–50 chars | no | — |
| `size` | string, 1–20 chars | no | — |
| `stock_on_hand` | integer ≥ 0 | sí | ≥ 0 |
| `stock_reserved` | integer ≥ 0 | sí | ≥ 0; ≤ stock_on_hand |
| `created_at` | timestamp UTC | sí (auto) | — |

### Categoría (`Category`)

| Campo | Tipo y formato | Obligatorio | Validación |
|---|---|---|---|
| `id` | UUID | sí (auto) | — |
| `name` | string, 1–100 chars | sí | No vacío |
| `slug` | string, kebab-case | sí | Único; solo letras, números y guiones |
| `description` | string, 500 chars máx. | no | — |
| `image_url` | string URL | no | URL válida |

### Colección (`Collection`)

| Campo | Tipo y formato | Obligatorio | Validación |
|---|---|---|---|
| `id` | UUID | sí (auto) | — |
| `name` | string, 1–100 chars | sí | No vacío |
| `slug` | string, kebab-case | sí | Único |
| `active` | boolean | sí | default true |
| `image_url` | string URL | no | URL válida |

### Foto de producto (`ProductPhoto`)

| Campo | Tipo y formato | Obligatorio | Validación |
|---|---|---|---|
| `id` | UUID | sí (auto) | — |
| `product_id` | UUID FK → Product | sí | — |
| `minio_key` | string | sí | Clave del objeto en MinIO |
| `position` | integer ≥ 0 | sí | Orden de aparición |
| `alt` | string, 200 chars máx. | no | — |

### Ajuste de stock (`StockAdjustment`)

| Campo | Tipo y formato | Obligatorio | Validación |
|---|---|---|---|
| `id` | UUID | sí (auto) | — |
| `variant_id` | UUID FK → Variant | sí | — |
| `delta` | integer ≠ 0 | sí | No puede ser 0 |
| `reason` | string, 1–200 chars | sí | No vacío |
| `created_by` | UUID FK → Account | sí | Admin autenticado |
| `created_at` | timestamp UTC | sí (auto) | — |

### Reserva de stock (`StockReservation`)

| Campo | Tipo y formato | Obligatorio | Validación |
|---|---|---|---|
| `id` | UUID | sí (auto) | — |
| `variant_id` | UUID FK → Variant | sí | — |
| `quantity` | integer ≥ 1 | sí | ≥ 1 |
| `order_id` | UUID (referencia externa) | sí | — |
| `status` | enum: `pending`, `confirmed`, `released`, `expired` | sí | — |
| `expires_at` | timestamp UTC | sí | Calculado: now + 15 min |
| `created_at` | timestamp UTC | sí (auto) | — |

---

## Estados y permisos

### Estados de un producto

```
draft → published → archived
                 ↑
              published  (re-publicar desde archived no está en alcance)
```

| Transición | Quién puede hacerla | Efecto |
|---|---|---|
| `draft → published` | Administrador | Visible en catálogo público; encolada indexación en Meilisearch; emite `product.updated` |
| `published → archived` | Administrador | Invisible en catálogo público; eliminado del índice; emite `product.updated` |

### Estados de una reserva de stock

```
pending → confirmed
        → released
        → expired (por TTL automático)
```

### Permisos por actor

| Endpoint | Cliente | Administrador | Servicio interno (E6) |
|---|---|---|---|
| `GET /products`, `/search`, `/categories`, `/home` | ✅ sin auth | ❌ | ❌ |
| `GET /products/:slug` | ✅ sin auth | ✅ (ve borradores también) | ❌ |
| `POST|PATCH|DELETE /admin/*` | ❌ | ✅ (token E2, rol `admin`) | ❌ |
| `POST /internal/stock/*` | ❌ | ❌ | ✅ (`X-Internal-Token`) |

---

## Casos borde y errores

| Caso | Comportamiento esperado |
|---|---|
| Producto sin variantes | Puede existir en `draft`; no se puede publicar (HTTP 422: "El producto debe tener al menos una variante para publicarse") |
| Producto sin fotos | Puede publicarse; `photos: []` en la respuesta |
| Búsqueda sin resultados | HTTP 200 con `items: []` y facetas vacías |
| `q` con solo espacios o caracteres especiales | HTTP 400 "Búsqueda inválida" |
| Dos peticiones de publicación simultáneas del mismo producto | Idempotente: ambas resultan en `published`; la indexación no se duplica |
| Ajuste de stock que llevaría el inventario a negativo | HTTP 422 "El stock resultante no puede ser negativo" |
| Dos reservas concurrentes de la última unidad | Solo una se acepta (RN-12); la otra recibe HTTP 409 |
| Meilisearch no disponible al indexar | El job de BullMQ falla y se reintenta con backoff; el endpoint de producto no falla |
| MinIO no disponible al subir foto | HTTP 503 "El servicio de almacenamiento no está disponible" |
| E4 API no disponible al pedir precio final | La respuesta incluye `price_final: null`; no se devuelve error (RN-2) |
| Slug de producto duplicado al crear | HTTP 422 "El slug ya existe" (si no se genera automáticamente) |
| Variante con `size` y `color` nulos | Válida; representa una variante de producto sin opciones (ej. accesorio único) |
| Paginación: `limit` mayor al máximo (100) | Se trunca a 100; no se devuelve error |
| Reserva expirada que se intenta confirmar | HTTP 409 "La reserva ya expiró o fue liberada" |

---

## Requisitos no funcionales

| Requisito | Valor |
|---|---|
| Latencia de búsqueda (`/search`) | p95 < 300 ms bajo carga normal |
| Latencia de autocompletado (`/search/autocomplete`) | p95 < 200 ms |
| Latencia de ficha de producto (`/products/:slug`) | p95 < 150 ms |
| Propagación de cambios a Meilisearch | < 60 segundos desde el cambio |
| Disponibilidad del catálogo público ante falla de Meilisearch | El endpoint de ficha (`/products/:slug`) sigue funcionando con datos de la base de datos |
| Accesibilidad | No aplica a esta API (aplica a E3 WEB) |
| Idioma | Respuestas en español (mensajes de error y validación); documentación OpenAPI en español |
| Semilla | Idempotente: correr la semilla dos veces no duplica datos |
| Cobertura de pruebas | Mínimo: test de concurrencia de reservas, test de integración del flujo de publicación, test del worker de indexación |

---

## Alcance

**Incluye:**
- Endpoints públicos: listado de productos por categoría y colección con filtros, orden, paginación y facetas; búsqueda con tolerancia a errores de tipeo, sinónimos, filtros y facetas; autocompletado; ficha de producto (variantes, stock, fotos, SEO); home (destacados, colecciones, más vendidos).
- Endpoints de administración: crear, editar, publicar, archivar productos; crear y editar variantes; gestionar fotos (upload a MinIO); crear y editar categorías y colecciones; ajustes de stock con motivo.
- Servicio interno de stock para E6: reservar, confirmar y liberar unidades.
- Precio: el catálogo devuelve el precio de lista y el precio final de E4 (si está disponible).
- Indexación asincrónica en Meilisearch por cola BullMQ con tolerancia a errores, sinónimos y facetas.
- Datos SEO por producto (`seo_title`, `seo_description`, `seo_image`).
- Eventos de dominio: `product.updated`, `stock.changed`, `stock.back_in_stock`.
- Semilla: 60 productos en 4 categorías (Mujer, Hombre, Niños, Accesorios), con variantes, stock y fotos libres de derechos.
- Contrato OpenAPI completo en `docs/handoff/catalog-api.md`.
- Modelos Prisma en `apps/api/prisma/`.
- Módulo NestJS en `apps/api/src/modules/catalog/`.
- Tipos compartidos en `packages/contracts/src/catalog/`.

**Fuera de alcance:**
- Pantallas del catálogo (E3 WEB).
- Precios de oferta, descuentos o precios calculados (E4 API: este módulo solo guarda el precio de lista).
- Gestión de varios depósitos o almacenes.
- Sistema de reviews o valoraciones de productos.
- Wishlist o lista de favoritos.
- Comparación de productos.

---

## Dependencias

| Ítem | Qué provee | Contrato a respetar |
|---|---|---|
| P-2 — E1 Plataforma base | Monorepo NestJS, Prisma, BullMQ, MinIO, Meilisearch configurados; módulo de autenticación E2 con JWT (cookie `access_token`) | `docs/handoff/plataforma.md` |
| E4 API (futuro) | Precio final calculado por reglas de descuento | El catálogo llama a E4 solo si está disponible; si no, devuelve `price_final: null` |
| E6 API (futuro, Checkout) | Consumidor del servicio interno de reserva de stock | `POST /internal/stock/reserve|confirm|release` |
| E9 API (futuro, Notificaciones) | Consumidor del evento `stock.back_in_stock` | Evento en cola BullMQ |

**Nota sobre TASK-1:** Antes de que el arquitecto y el líder técnico planifiquen sus tareas, hay que integrar la rama `feature/20261201-cdbd` (P-2) al sprint actual. Las tareas de este ítem dependen de esa integración.

---

## Decisiones de la persona

| Fecha | Pregunta | Respuesta |
|---|---|---|
| — | ¿Cuántas fotos máximas puede tener un producto? | Sin respuesta — asumido: sin límite estricto en base de datos; recomendación de UI: máx. 20 fotos (a confirmar) |
| — | ¿El cliente puede filtrar productos por precio mínimo y máximo en la búsqueda y en el listado por categoría? | La orden dice "filtros" sin detallar; se asume que sí incluye rango de precios, talla y color como filtros básicos. Si hay más filtros o alguno no aplica, confirmarlo antes de implementar |
| — | ¿El slug de producto se genera automáticamente desde el nombre o lo ingresa el administrador? | Asumido: se genera automáticamente desde el nombre; el administrador puede sobreescribirlo. A confirmar |
| — | ¿El nombre del bucket de MinIO para fotos de catálogo es `catalog` o debe coincidir con algún nombre ya configurado en E1? | Pendiente de verificar contra `docs/handoff/plataforma.md` cuando esté disponible en el sprint |
