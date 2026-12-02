# Aurora Store

Aurora Store es un monorepo de plataforma local para una tienda en línea y su backoffice. Incluye una API NestJS, dos aplicaciones Next.js, contratos compartidos, Prisma con PostgreSQL, Redis con BullMQ, Meilisearch y MinIO.

La plataforma base se documenta en [`docs/handoff/plataforma.md`](docs/handoff/plataforma.md). El catálogo y la búsqueda (E3 API) están en [`docs/handoff/catalog-api.md`](docs/handoff/catalog-api.md).

## Requisitos

| Programa | Versión exacta | Comprobación |
| --- | --- | --- |
| Git | 2.x | `git --version` |
| Docker con Compose | Docker 27 o posterior; Compose v2 | `docker --version` y `docker compose version` |
| Node.js | 24.0.0 | `node --version` |
| pnpm | 12.25.1 | `pnpm --version` |

`pnpm` puede activar la versión fijada en `package.json` con Corepack:

```sh
corepack enable
corepack prepare pnpm@12.25.1 --activate
```

## Arranque rápido

Ejecutar desde la raíz del repositorio.

### Linux o macOS

```sh
git clone https://github.com/malbarracin/aurora-store.git
cd aurora-store
cp .env.example .env
docker compose up -d --wait
corepack enable
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

### Windows PowerShell

```powershell
git clone https://github.com/malbarracin/aurora-store.git
Set-Location aurora-store
Copy-Item .env.example .env
docker compose up -d --wait
corepack enable
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

El único flujo requerido en una instalación nueva es: `.env` → Docker Compose → dependencias → migraciones → desarrollo.

## URLs

| Pieza | URL |
| --- | --- |
| Tienda | http://localhost:3000 |
| Backoffice | http://localhost:3001 |
| API | http://localhost:4000 |
| Salud | http://localhost:4000/health |
| OpenAPI interactiva | http://localhost:4000/docs |
| OpenAPI JSON versionado | [`apps/api/openapi.json`](apps/api/openapi.json) |
| PostgreSQL | `localhost:5432` |
| Redis | `localhost:6379` |
| Meilisearch | http://localhost:7700 |
| Consola de MinIO | http://localhost:9001 |
| API S3 de MinIO | http://localhost:9000 |
| Mailpit | http://localhost:8025 |

### Verificación

```sh
curl --fail http://localhost:4000/health
curl --fail http://localhost:4000/docs
curl --fail http://localhost:7700/health
curl --fail http://localhost:9000/minio/health/live
curl --fail http://localhost:8025/api/v1/info
```

`/health` responde `200` cuando PostgreSQL y Redis están disponibles. `/health/ready` agrega Meilisearch (`checks.db`, `checks.redis`, `checks.meilisearch`). Si falta una dependencia, responde `503`.

## Catálogo (E3 API)

Tras migrar, cargá los 60 productos de demo e indexá Meilisearch:

```sh
pnpm seed:catalog
```

También sirve `pnpm db:seed`. Requisitos: Postgres, Redis, Meilisearch y MinIO arriba (`docker compose up -d --wait`).

Probar búsqueda (con tipografía tolerante) y readiness:

```sh
curl -s http://localhost:4000/health/ready | jq .
curl -s 'http://localhost:4000/search?q=zapatila%20negra' | jq '{ total, names: [.items[].name] }'
curl -s -H "Authorization: Bearer masterKey" \
  'http://localhost:7700/indexes/products/stats' | jq '{ numberOfDocuments, isIndexing }'
```

Esperado: `ready` con los tres checks en `ok`; la búsqueda devuelve zapatillas negras pese a `zapatila`; el índice `products` tiene 60 documentos tras la semilla.

Operación diaria (reindexar, cola BullMQ, reservas de stock): [`docs/operacion/catalogo.md`](docs/operacion/catalogo.md).  
Contrato y rutas: [`docs/handoff/catalog-api.md`](docs/handoff/catalog-api.md).

## Comandos útiles

| Acción | Comando |
| --- | --- |
| Instalar dependencias | `pnpm install --frozen-lockfile` |
| Levantar aplicaciones y API | `pnpm dev` |
| Ejecutar pruebas | `pnpm test` |
| Ejecutar lint | `pnpm lint` |
| Ejecutar comprobación de tipos | `pnpm typecheck` |
| Compilar | `pnpm build` |
| Verificar lint, tipos y pruebas | `pnpm verify` |
| Aplicar migraciones | `pnpm db:migrate` |
| Semilla de catálogo | `pnpm seed:catalog` |
| Semillas (Prisma) | `pnpm db:seed` |
| Levantar servicios de apoyo | `docker compose up -d --wait` |
| Detener servicios | `docker compose down` |
| Borrar servicios y datos locales | `docker compose down -v` |

## Estructura

```text
apps/
  api/       API NestJS, Prisma, OpenAPI y módulo catalog
  web/       tienda Next.js
  admin/     backoffice Next.js
packages/
  config/    ESLint, Prettier, TypeScript y Tailwind compartidos
  contracts/ contratos compartidos (incl. catalog)
docs/
  handoff/      acuerdos de plataforma y catálogo
  instalacion/  instalación y problemas comunes
  operacion/    operación local (catálogo, colas, Meilisearch)
scripts/     verificaciones y generación de OpenAPI
```

## Instalación y operación

- Instalación (Windows, macOS, Linux): [`docs/instalacion/`](docs/instalacion/README.md)
- Problemas comunes: [`docs/instalacion/problemas-comunes.md`](docs/instalacion/problemas-comunes.md)
- Operación del catálogo: [`docs/operacion/catalogo.md`](docs/operacion/catalogo.md)
- Handoff plataforma: [`docs/handoff/plataforma.md`](docs/handoff/plataforma.md)
- Handoff catálogo: [`docs/handoff/catalog-api.md`](docs/handoff/catalog-api.md)