# Operación local — Precios y campañas (E4 API)

Tareas de todos los días para operar el motor de precios en desarrollo: semilla, campaña de demo con reloj simulado, cupones, ofertas relámpago, cola BullMQ, caché, logs y métricas. Contrato, rutas y ejemplos: [`docs/handoff/promotions-api.md`](../handoff/promotions-api.md).

Requisitos previos: `.env` desde `.env.example`, `docker compose up -d --wait`, migraciones (`pnpm db:migrate`), semilla de catálogo (`pnpm seed:catalog`) y API en marcha (`pnpm dev` o `pnpm --filter @aurora/api dev`).

Todos los montos van en centavos de peso (`150000` = $1 500) y los porcentajes en puntos básicos (`3000` = 30 %).

## 1. Semilla de promociones

```sh
pnpm seed:promotions
```

Equivalente: `pnpm db:seed` (corre primero la semilla de catálogo y después esta).

Respuesta esperada: termina sin error y la última línea es

```
{"msg":"promotions.seed done","runId":"...","campaignId":"...","discountBf30Id":"...","flashOfferId":"...","couponId":"...","flashProductId":"...","mujerCategoryId":"..."}
```

Qué deja cargado:

| Dato | Detalle |
| --- | --- |
| Descuento de categoría | 20 % en Mujer, vigente siempre |
| Campaña `black-friday` | Del 29/11/2026 00:00 al 30/11/2026 00:00 de Argentina (`03:00:00Z`); 30 % en Mujer; no acumulable con cupones |
| Oferta relámpago | `zapatilla-running-negra`, 40 %, 50 unidades, las primeras 3 horas de la campaña |
| Cupón `BFRIDAY30` | 30 %, mínimo $5 000, 1000 usos, 1 por cliente, vigente solo durante la campaña |
| Cuotas | 3, 6 y 12 sin interés |

Se puede repetir las veces que haga falta. Repetirla **reinicia la demo**: la campaña vuelve a `upcoming` y la oferta relámpago a 50 unidades sin vender. Usala solo en un entorno de desarrollo cuyos datos de demostración se puedan reiniciar.

Comprobación rápida:

```sh
curl -s 'http://localhost:4000/offers?limit=1' | jq '.total'
# → 15 (los productos de Mujer con 20 %)
```

Si falla con `falta la categoría "mujer". Corré primero la semilla del catálogo.`, corré `pnpm seed:catalog` y repetí.

## 2. Ver el Black Friday activo (reloj simulado)

La campaña de demo tiene fecha fija. Para verla activa en cualquier momento, detené la API (`Ctrl+C`) y levantala con el reloj congelado en el inicio de la campaña.

Linux, macOS o Git Bash:

```sh
PROMOTIONS_CLOCK_NOW=2026-11-29T03:00:00Z pnpm dev
```

Windows PowerShell:

```powershell
$env:PROMOTIONS_CLOCK_NOW = '2026-11-29T03:00:00Z'; pnpm dev
```

Esperá hasta un minuto: el trabajo `promotions.campaign-transitions` corre cada 60 s. En el log de la API aparece:

```
"context":"CampaignTransitionProcessor","msg":"promotions.campaign-transitions completed", ... "campaigns_started":1
"context":"EventsProcessor","msg":"domain event emitted","event":"campaign.started", ... "slug":"black-friday"
```

Después:

```sh
curl -s http://localhost:4000/campaigns/active | jq '.items[] | { slug, status }'
# → { "slug": "black-friday", "status": "active" }

curl -s 'http://localhost:4000/offers?limit=2' | jq '[.items[] | { slug, discount_pct, flash }]'
# → zapatilla-running-negra con 40 y flash.units_left = 50; después un producto con 30

curl -s -X POST http://localhost:4000/coupons/validate \
  -H 'Content-Type: application/json' \
  -d '{ "code": "BFRIDAY30", "subtotal": 700000 }'
# → {"valid":true,"discount_type":"percentage","discount_value":3000,"discount_amount":210000}
```

El reloj simulado vale para los listados de campañas y ofertas, la validación de cupones y el trabajo de transiciones. **No** cambia `POST /pricing/products` ni `POST /pricing/cart`, que calculan siempre con la fecha real; para ver el precio de un producto en otra fecha usá la vista previa (sección 4).

Para terminar la demo: detené la API, quitá la variable (PowerShell: `Remove-Item Env:PROMOTIONS_CLOCK_NOW`; en bash no hace falta, solo valía para ese comando) y corré `pnpm seed:promotions` para dejar la campaña como estaba.

## 3. Probar un cupón

```sh
curl -s -X POST http://localhost:4000/coupons/validate \
  -H 'Content-Type: application/json' \
  -d '{ "code": "BFRIDAY30", "subtotal": 200000 }'
```

| Respuesta | Qué significa |
| --- | --- |
| `{"valid":true, ...,"discount_amount":...}` | Aplica; `discount_amount` es lo que descuenta |
| `{"valid":false,"reason":"BELOW_MINIMUM","missing_amount":300000}` | No llega al mínimo; faltan $3 000 |
| `{"valid":false,"reason":"NOT_FOUND"}` | No existe, está dado de baja, todavía no empezó o ya venció (a propósito no se distingue) |
| `429` con `Retry-After: 60` | Más de 20 pruebas de cupón en 60 s desde la misma IP; esperá un minuto |

Con el reloj real, `BFRIDAY30` responde `NOT_FOUND` fuera del 29/11/2026: es lo esperado. Para probarlo, usá el reloj simulado de la sección 2.

Estado de los cupones en la base:

```sh
docker compose exec postgres psql -U aurora -d aurora_dev -c "
SELECT code, active, uses_count, max_uses, starts_at, expires_at
FROM \"Coupon\"
ORDER BY code;
"
```

## 4. Gestión: token local y vista previa de un precio

Las rutas `/admin/*` piden la cookie `access_token` con rol `admin` o `marketing`. Hoy **no funcionan con `pnpm dev`** (responden `500`; el motivo está en el handoff, en «Qué falta o queda para después»). Para usarlas en local levantá la API compilada, con `pnpm dev` detenido:

```sh
pnpm --filter @aurora/api build
cd apps/api
node dist/main.js
```

La última línea del arranque es `"msg":"Nest application successfully started"`. En otra terminal, desde la raíz del repositorio, firmá un token de una hora con el secreto de ejemplo (tiene que ser el valor de `JWT_ACCESS_SECRET` del `.env`).

Linux, macOS o Git Bash:

```sh
TOKEN=$(node -e 'const { JwtService } = require(require.resolve(`@nestjs/jwt`, { paths: [`apps/api`] })); console.log(new JwtService({ secret: `changeme-jwt-access-secret` }).sign({ sub: `00000000-0000-4000-8000-0000000000ad`, role: `admin` }, { expiresIn: `1h` }))')
```

Windows PowerShell:

```powershell
$TOKEN = node -e 'const { JwtService } = require(require.resolve(`@nestjs/jwt`, { paths: [`apps/api`] })); console.log(new JwtService({ secret: `changeme-jwt-access-secret` }).sign({ sub: `00000000-0000-4000-8000-0000000000ad`, role: `admin` }, { expiresIn: `1h` }))'
```

Vista previa: qué precio tendría un producto en una fecha, con lo que ya está programado. Primero buscá el `id` de un producto:

```sh
curl -s 'http://localhost:4000/products?category=mujer&limit=1' | jq -r '.items[0].id'
```

```sh
curl -s "http://localhost:4000/admin/pricing/preview?product_id=<uuid-producto>&at=2026-11-29T03:00:00Z" \
  -b "access_token=$TOKEN" | jq '{ price_list, price_final, discount_pct, breakdown }'
```

Esperado para un producto de Mujer en esa fecha: `discount_pct: 30` y en `breakdown` el descuento de campaña aplicado y el de categoría con `"applied": false, "reason": "superado por campaña"`. Con otra fecha (por ejemplo `at=2026-12-15T03:00:00Z`) queda el 20 % de categoría.

`401` = falta la cookie o el token venció; `403` = el rol no es `admin` ni `marketing`; `400 INVALID_DATE` = `at` no es una fecha ISO-8601.

Alta y edición de descuentos, campañas, cupones y ofertas relámpago, y la carga masiva por CSV: ejemplos completos en el [handoff](../handoff/promotions-api.md#ejemplos-de-llamadas).

## 5. Ofertas relámpago: stock y agotado

Estado en la base:

```sh
docker compose exec postgres psql -U aurora -d aurora_dev -c "
SELECT id, product_id, stock, stock_sold, (stock - stock_sold) AS quedan, status, starts_at, ends_at
FROM \"FlashOffer\"
ORDER BY starts_at DESC;
"
```

Descontar una unidad a mano (lo que hace el checkout al confirmar un pago; el header es `INTERNAL_API_SECRET` del `.env`):

```sh
curl -s -X POST http://localhost:4000/internal/promotions/flash-stock/decrement \
  -H 'Content-Type: application/json' \
  -H 'X-Internal-Token: changeme-internal-secret' \
  -d '{ "flash_offer_id": "<uuid-oferta>", "quantity": 1, "order_id": "11111111-1111-4111-8111-111111111111" }'
# → {"stock_remaining":49}
```

Cuando `stock_remaining` llega a `0` la oferta pasa a `sold_out` y el log muestra `"event":"flash_offer.sold_out"`. El descuento relámpago deja de aplicarse; el motor vuelve a calcular el precio con los demás descuentos vigentes. Un pedido más responde `409 FLASH_OFFER_SOLD_OUT`. Sin el header (o con otro valor): `401`.

Para volver a tener las 50 unidades de la demo: `pnpm seed:promotions`.

## 6. Ver la cola BullMQ (`promotions`)

Los trabajos corren dentro del proceso de la API; no hay un contenedor aparte.

| Trabajo | Qué hace |
| --- | --- |
| `promotions.campaign-transitions` | Cada 60 s: activa y cierra campañas y ofertas relámpago según sus fechas |
| `promotions.event` | Emite `campaign.started`, `campaign.ended`, `flash_offer.sold_out` y `price.dropped` |
| `promotions.csv-import` | Crea los descuentos de una carga masiva |
| `promotions.catalog-event` | Registra un cambio de precio de lista que llega del catálogo y borra su caché |

Contadores:

```sh
docker compose exec redis redis-cli LLEN bull:promotions:wait
docker compose exec redis redis-cli LLEN bull:promotions:active
docker compose exec redis redis-cli ZCARD bull:promotions:completed
docker compose exec redis redis-cli ZCARD bull:promotions:failed
```

Con todo en orden, `wait` y `failed` están en `0` y `completed` crece de a uno por minuto.

Trabajos fallidos (ids) y la tarea programada:

```sh
docker compose exec redis redis-cli ZRANGE bull:promotions:failed 0 -1
docker compose exec redis redis-cli KEYS 'bull:promotions:repeat*'
# → incluye bull:promotions:repeat:promotions-campaign-transitions
```

Si la tarea programada no aparece, la API no está corriendo o no llegó a Redis: reiniciala.

## 7. Caché de precios en Redis

| Clave | Qué guarda | Vence |
| --- | --- | --- |
| `pricing:product:<product_id>:<variant_id o _>` | Precio calculado de un producto | `PROMOTIONS_CACHE_TTL_PRODUCT` (60 s) |
| `pricing:offers:<slug de categoría o _>` | Listado de `/offers` | `PROMOTIONS_CACHE_TTL_CAMPAIGN` (30 s) |
| `pricing:campaign:<slug>:<status>:products` | Productos de una campaña | `PROMOTIONS_CACHE_TTL_CAMPAIGN` (30 s) |

Ver qué hay guardado:

```sh
docker compose exec redis redis-cli --scan --pattern 'pricing:*'
```

Si un precio quedó viejo después de tocar la base a mano, esperá a que venza (como mucho un minuto) o borrá una clave puntual:

```sh
docker compose exec redis redis-cli DEL pricing:offers:_
```

Si Redis está caído, los precios se siguen calculando (más lento) y el log muestra avisos `warn` de la caché.

## 8. Logs y métricas

Logs: salen por la terminal de la API, una línea JSON por evento. Con `LOG_PRETTY=true` (el valor del `.env` de ejemplo) se ven en formato legible. Para seguir un pedido, buscá su `correlationId` (viene en cada respuesta de error). Contextos útiles: `PricingService`, `CouponService`, `CampaignTransitionProcessor`, `EventsProcessor`, `CsvImportService`. El detalle de cada cálculo de precio sale en nivel `debug` (`LOG_LEVEL=debug`).

Métricas (formato Prometheus):

```sh
curl -s http://localhost:4000/metrics
```

| Métrica | Qué mirar |
| --- | --- |
| `promotions_pricing_duration_ms` | Tiempo de `POST /pricing/products` y `/pricing/cart` (etiqueta `endpoint`) |
| `promotions_cache_hits_total` / `promotions_cache_misses_total` | Aciertos y fallos de la caché (etiqueta `key_type`) |
| `promotions_coupon_validations_total` | Validaciones de cupón por resultado (etiqueta `valid`) |
| `promotions_flash_stock_remaining` | Unidades que quedan por oferta relámpago (etiqueta `flash_offer_id`) |

Los contadores arrancan en cero cada vez que se reinicia la API y aparecen recién después del primer pedido de cada tipo.

Auditoría de gestión (quién creó, editó o borró qué):

```sh
docker compose exec postgres psql -U aurora -d aurora_dev -c "
SELECT action, entity_type, entity_id, performed_by, performed_at
FROM \"PromotionAuditLog\"
ORDER BY performed_at DESC
LIMIT 20;
"
```

## 9. Pruebas del módulo

```sh
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/promotions
```

Necesita Docker iniciado (las pruebas de integración levantan su propio PostgreSQL). No usa ni modifica la base de desarrollo.

## Problemas frecuentes

Ver también [`docs/instalacion/problemas-comunes.md`](../instalacion/problemas-comunes.md).

| Síntoma | Qué mirar |
| --- | --- |
| `/campaigns/active` vacío | La campaña de demo es del 29/11/2026: usá el reloj simulado (sección 2) y esperá un minuto |
| `/pricing/products` no muestra el 30 % con el reloj simulado | Es lo esperado: esas rutas usan la fecha real; usá `/offers` o la vista previa |
| `/admin/*` responde `500` | La API corre con `pnpm dev`; levantá la compilada (sección 4) |
| `BFRIDAY30` responde `NOT_FOUND` | Fuera de la fecha de la campaña no está vigente |
| `429` al probar cupones | Límite de 20 cada 60 s por IP; esperá un minuto |
| La campaña no cambia de estado | La API no está corriendo o falta la tarea programada (sección 6) |
| `pnpm seed:promotions` falla | Falta la semilla de catálogo o las migraciones |
