# Instalación

Esta guía levanta el proyecto localmente desde un clon limpio. Los valores del ejemplo están solo en `.env.example`; no pongas secretos reales en Git.

Problemas frecuentes: [`problemas-comunes.md`](problemas-comunes.md).  
Operación del catálogo (semilla, Meilisearch, BullMQ, stock): [`../operacion/catalogo.md`](../operacion/catalogo.md).
Operación de precios y campañas (semilla, reloj simulado, cola, caché): [`../operacion/promociones.md`](../operacion/promociones.md).

## 1. Requisitos

| Programa | Versión exacta | Cómo comprobarlo |
| --- | --- | --- |
| Git | 2.x | `git --version` |
| Docker Engine o Docker Desktop | Compatible con Compose v2 | `docker --version` |
| Docker Compose | v2 | `docker compose version` |
| Node.js | 24.0.0 | `node --version` |
| Corepack | Incluido con Node.js 24 | `corepack --version` |
| pnpm | 12.25.1 | `pnpm --version` |

Docker debe estar iniciado antes de crear los contenedores.

### Windows

Instala Docker Desktop con WSL 2 habilitado y Git for Windows. Después:

```powershell
corepack enable
corepack prepare pnpm@12.25.1 --activate
git --version
docker compose version
node --version
pnpm --version
```

### macOS

Instala Docker Desktop y Git (Xcode Command Line Tools sirve). Después ejecuta los mismos comandos que arriba en Terminal.

### Linux

Instala Docker Engine, el plugin Compose v2 y Git con el gestor de paquetes de la distribución. Activa el servicio de Docker:

```sh
sudo systemctl enable --now docker
corepack enable
corepack prepare pnpm@12.25.1 --activate
docker compose version
node --version
pnpm --version
```

Si tu usuario no puede usar Docker sin `sudo`, sigue la configuración oficial de Docker para el grupo `docker`.

## 2. Clonar y configurar

```sh
git clone https://github.com/malbarracin/aurora-store.git
cd aurora-store
```

Linux y macOS:

```sh
cp .env.example .env
```

Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Para desarrollo local no hace falta cambiar el `.env`. Variables importantes:

| Variable | Uso | Cambio local habitual |
| --- | --- | --- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Crea PostgreSQL | Cambiar las tres y `DATABASE_URL` juntas |
| `DATABASE_URL` | Prisma y la API | Debe coincidir con PostgreSQL (`aurora_dev` por defecto) |
| `REDIS_URL` | BullMQ y salud | Normalmente no cambiar |
| `API_PORT` | Puerto HTTP de NestJS | Mantener `4000` |
| `CORS_ORIGINS` | Orígenes permitidos | Agregar cada frontend separado por coma |
| `MEILISEARCH_HOST`, `MEILISEARCH_API_KEY` | Búsqueda del catálogo | Mantener para Compose local |
| `MINIO_*`, `MINIO_CATALOG_BUCKET` | Fotos del catálogo (`catalog`) | Mantener para Compose local |
| `E4_API_URL` | Precio final (opcional) | Vacío → `price_final: null` |
| `INTERNAL_API_SECRET` | Header `X-Internal-Token` (stock interno) | Solo local de ejemplo |
| `JWT_ACCESS_SECRET` | Cookie `access_token` (admin catálogo) | Misma clave que cuentas |
| `HOME_FEATURED_MAX`, `HOME_BEST_SELLERS_MAX` | Límites del home | 12 y 8 por defecto |
| `PROMOTIONS_FREE_SHIPPING_THRESHOLD` | Subtotal en centavos desde el que el envío es gratis | `5000000` ($50 000); `0` = nunca gratis por monto |
| `PROMOTIONS_SHIPPING_AMOUNT` | Costo del envío estándar en centavos | `150000` ($1 500) |
| `PROMOTIONS_CACHE_TTL_PRODUCT` | Segundos que se guarda en Redis el precio de un producto | `60` |
| `PROMOTIONS_CACHE_TTL_CAMPAIGN` | Segundos que se guardan los listados de ofertas y de productos de campaña | `30` |
| `PROMOTIONS_CACHE_TTL_FLASH` | Reservada para ofertas relámpago (hoy sin uso) | `10` |
| `PROMOTIONS_CLOCK_NOW` | Reloj simulado para demo y pruebas (fecha ISO-8601 en UTC) | Dejarla comentada; ver la guía de operación |
| `NEXT_PUBLIC_API_URL` | API para las webs | `http://localhost:4000` |

Las variables `PROMOTIONS_*` tienen valor por defecto: si tu `.env` es anterior y no las tiene, la API arranca
igual. Los montos van siempre en centavos de peso (`150000` = $1 500).

Detalle del catálogo: [`../handoff/catalog-api.md`](../handoff/catalog-api.md).
Detalle de precios y campañas: [`../handoff/promotions-api.md`](../handoff/promotions-api.md).

## 3. Levantar

```sh
docker compose up -d --wait
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm seed:catalog
pnpm seed:promotions
pnpm dev
```

`pnpm seed:catalog` carga 60 productos con variantes, stock y fotos e indexa Meilisearch. Termina con una línea
`{"msg":"catalog.seed done", ... "products":60, ...}`.

`pnpm seed:promotions` carga los datos de demo de precios: un 20 % en la categoría Mujer, la campaña Black Friday
(29/11/2026), el cupón `BFRIDAY30`, una oferta relámpago y las cuotas. Necesita el catálogo ya cargado y termina
con `{"msg":"promotions.seed done", ...}`.

`pnpm db:seed` corre las dos semillas en ese orden. Todas se pueden repetir: dejan siempre los mismos datos.

`pnpm dev` inicia:

- API: http://localhost:4000
- Tienda: http://localhost:3000
- Backoffice: http://localhost:3001

Para detener las aplicaciones, `Ctrl+C`. Para detener los servicios sin borrar datos:

```sh
docker compose down
```

Reinicio desde cero:

```sh
docker compose down -v
rm -f .env
cp .env.example .env
docker compose up -d --wait
pnpm db:migrate
pnpm seed:catalog
pnpm seed:promotions
pnpm dev
```

En Windows PowerShell: `Remove-Item .env -ErrorAction SilentlyContinue` en lugar de `rm -f .env`.

## 4. Verificar

```sh
curl --fail http://localhost:4000/health
curl --fail http://localhost:4000/health/ready
curl --fail http://localhost:4000/docs
curl --fail http://localhost:7700/health
curl --fail http://localhost:9000/minio/health/live
curl --fail http://localhost:8025/api/v1/info
curl -s 'http://localhost:4000/search?q=zapatila%20negra' | jq '.total'
curl -s 'http://localhost:4000/offers?limit=1' | jq '.total'
curl --fail http://localhost:4000/campaigns/upcoming
curl --fail http://localhost:4000/metrics
pnpm test
pnpm build
```

Resultados esperados:

- `/health` y `/health/ready`: `200` con estado `ok` (ready incluye Meilisearch).
- `/docs`: Swagger.
- Meilisearch: `{"status":"available"}`.
- MinIO y Mailpit: `200` / JSON de info.
- `/search?q=zapatila%20negra`: `total` > 0 tras la semilla.
- `/offers?limit=1`: `15` tras la semilla de promociones (los productos de Mujer, con 20 %).
- `/campaigns/upcoming`: `200` con `{"items":[...]}`. La lista está vacía si la fecha de hoy es posterior al
  29/11/2026: la campaña de demo ya pasó (para verla activa, ver
  [`../operacion/promociones.md`](../operacion/promociones.md)).
- `/metrics`: texto con líneas que empiezan con `promotions_`.
- Pruebas verdes y build sin errores.

Los comandos con `| jq` necesitan [jq](https://jqlang.github.io/jq/) instalado (`jq --version`); sin jq, corré
el `curl` solo y mirá el campo en el JSON.

Usuarios de demo: los de la semilla de catálogo son datos de productos (no cuentas de backoffice). Para admin JWT usá el flujo de cuentas cuando esté disponible, o el secret local solo en pruebas controladas (cómo firmar un token local: [`../handoff/promotions-api.md`](../handoff/promotions-api.md#token-de-gestión-para-probar-en-local)).

## 5. Apagar, resetear y desinstalar

| Acción | Comando |
| --- | --- |
| Parar apps | `Ctrl+C` en la terminal de `pnpm dev` |
| Parar Compose (conserva datos) | `docker compose down` |
| Borrar volúmenes locales | `docker compose down -v` |
| Quitar `node_modules` | `rm -rf node_modules apps/*/node_modules packages/*/node_modules` |

No hace falta desinstalar Docker ni Node del sistema para dejar el repo limpio.
