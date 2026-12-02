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
