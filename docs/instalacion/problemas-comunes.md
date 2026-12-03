# Problemas comunes

Cómo darse cuenta y cómo resolverlo en instalación y operación local.

## Plataforma

| Síntoma | Cómo darse cuenta | Cómo resolverlo |
| --- | --- | --- |
| Puerto ocupado | `docker compose up` indica bind de `5432`, `6379`, `3000` o `3001` | Detén el proceso que usa el puerto; no cambies puertos compartidos en el `.env` sin actualizar Compose |
| Docker no arranca | `docker info` falla | Inicia Docker Desktop o el servicio Docker y repite |
| Compose dice que falta una variable | El mensaje nombra `POSTGRES_USER`, `REDIS_URL`, etc. | `cp .env.example .env` o `Copy-Item .env.example .env` |
| pnpm pide otra versión | `pnpm --version` ≠ `12.25.1` | `corepack enable` y `corepack prepare pnpm@12.25.1 --activate` |
| Prisma no migra | Menciona `DATABASE_URL` o PostgreSQL | `docker compose ps`, contenedores sanos, `.env` alineado con `POSTGRES_*` |
| Health falla | `/health` → `503` | `docker compose logs postgres redis` |
| Ready falla por Meilisearch | `/health/ready` con `checks.meilisearch: error` | `docker compose logs meilisearch`; revisá `MEILISEARCH_HOST` y `MEILISEARCH_API_KEY` |
| `/docs` no carga | Error de configuración al arrancar la API | Revisá `API_PORT`, `CORS_ORIGINS`, `DATABASE_URL`, `REDIS_URL` |
| `pnpm install --frozen-lockfile` rechaza el lockfile | `MINIMUM_RELEASE_AGE_VIOLATION` | Usá las versiones fijadas; no instales paquetes recién publicados |
| Puertos 3000/3001 de otro proyecto | `curl http://localhost:3000` muestra otra app | Detené el proceso ajeno o usá otro entorno |

## Catálogo (E3)

| Síntoma | Cómo darse cuenta | Cómo resolverlo |
| --- | --- | --- |
| Semilla falla | Error MinIO / Meilisearch / Redis al correr `pnpm seed:catalog` | `docker compose up -d --wait`; migraciones aplicadas; luego reintentá |
| Búsqueda vacía | `GET /search?q=zapatilla` → `total: 0` con productos en DB | Verificá índice: ver [`../operacion/catalogo.md`](../operacion/catalogo.md); re-sembrar |
| Tipografía no matchea | `q=zapatila negra` no trae zapatillas | Confirmá documents en Meilisearch y que la API apunta al host correcto |
| Cola BullMQ estancada | Jobs en `bull:catalog:wait` o `failed` | API/`pnpm dev` debe estar corriendo el worker; revisá logs `IndexingProcessor` |
| Reservas no expiran | Filas `pending` con `expires_at` pasado | Scheduler cada 60 s; reiniciá la API; consultá SQL en la guía de operación |
| `409` al reservar | Stock insuficiente | Mirár `stock_on_hand - stock_reserved` en `Variant` |
| `401`/`403` en `/admin/*` | Sin cookie o sin rol admin | Cookie `access_token` con JWT firmado con `JWT_ACCESS_SECRET` y rol `admin` |
| OpenAPI de `/search` sin parameters | Tras dejar `pnpm --filter @aurora/api dev` y correr verify | Cerrá el proceso dev antes de `pnpm verify`; regenerá OpenAPI según scripts del repo |
| Fotos no suben | Error 422 en multipart | Archivo jpeg/png/webp ≤ 5 MB; magic bytes reales (no solo Content-Type) |

## Precios y campañas (E4)

| Síntoma | Cómo darse cuenta | Cómo resolverlo |
| --- | --- | --- |
| Semilla de promociones falla | `pnpm seed:promotions` termina con `falta la categoría "mujer". Corré primero la semilla del catálogo.` | `pnpm seed:catalog` y después `pnpm seed:promotions` (o `pnpm db:seed`, que corre las dos) |
| No hay campañas activas | `GET /campaigns/active` → `{"items":[]}` | La campaña de demo es del 29/11/2026; levantá la API con `PROMOTIONS_CLOCK_NOW=2026-11-29T03:00:00Z` y esperá un minuto: [`../operacion/promociones.md`](../operacion/promociones.md) |
| El reloj simulado no cambia el precio | Con `PROMOTIONS_CLOCK_NOW`, `/offers` muestra 30 % pero `POST /pricing/products` no | Es el comportamiento actual: `/pricing/*` usa la fecha real. Para ver el precio en otra fecha, `GET /admin/pricing/preview?at=...` |
| El cupón de demo no aplica | `POST /coupons/validate` con `BFRIDAY30` → `"reason":"NOT_FOUND"` | Solo vale durante la campaña; probalo con el reloj simulado |
| `429` al validar cupones | Respuesta `TOO_MANY_REQUESTS` con `Retry-After: 60` | Hay un límite de 20 pruebas de cupón cada 60 s por IP; esperá un minuto |
| `/admin/*` responde `500` | `{"code":"INTERNAL_SERVER_ERROR"}` con una cookie válida y la API en `pnpm dev` | Detené `pnpm dev` y levantá la API compilada: `pnpm --filter @aurora/api build`, `cd apps/api`, `node dist/main.js` |
| `401` en `/admin/*` | `{"code":"UNAUTHORIZED","message":"No autenticado"}` o `"Token inválido"` | Falta la cookie `access_token`, el token venció (dura una hora) o se firmó con otro valor que `JWT_ACCESS_SECRET` |
| `401` en el descuento de stock relámpago | `"message":"Invalid internal token"` | El header `X-Internal-Token` tiene que ser igual a `INTERNAL_API_SECRET` del `.env` |
| La campaña no pasa a `active` | El log no muestra `promotions.campaign-transitions completed` cada minuto | La API tiene que estar corriendo y Redis sano; `docker compose exec redis redis-cli KEYS 'bull:promotions:repeat*'` |
| Precio viejo después de tocar la base a mano | El precio no coincide con el descuento cargado | La caché vence sola en 60 s; o `docker compose exec redis redis-cli DEL pricing:offers:_` |
| `price_final` del catálogo sigue en `null` | `GET /products` no trae precio final aunque haya descuentos | Todavía no está conectado con el motor de precios; pedí el precio con `POST /pricing/products` |
| El CSV de descuentos se rechaza | `400 BAD_REQUEST` al subirlo | Encabezado exacto `type,value,scope,scope_id,starts_at,ends_at,campaign_id,non_combinable`, extensión `.csv`, hasta 1000 filas y 1 MB |
