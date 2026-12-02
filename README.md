# Aurora Store

Aurora Store es un monorepo de plataforma local para una tienda en línea y su backoffice. Incluye una API NestJS, dos aplicaciones Next.js, contratos Zod compartidos, Prisma con PostgreSQL y Redis con BullMQ.

La plataforma no contiene funcionalidades de negocio. Los módulos de negocio se agregan siguiendo [`docs/handoff/plataforma.md`](docs/handoff/plataforma.md).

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

`/health` responde `200` con `{"status":"ok","db":"ok","redis":"ok"}` cuando PostgreSQL y Redis están disponibles. Si falta una dependencia, responde `503`.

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
| Ejecutar semillas | `pnpm db:seed` |
| Levantar servicios de apoyo | `docker compose up -d --wait` |
| Detener servicios | `docker compose down` |
| Borrar servicios y datos locales | `docker compose down -v` |

## Estructura

```text
apps/
  api/       API NestJS, Prisma y OpenAPI
  web/       tienda Next.js
  admin/     backoffice Next.js
packages/
  config/    ESLint, Prettier, TypeScript y Tailwind compartidos
  contracts/ contratos Zod compartidos
docs/
  handoff/   acuerdo para sumar módulos
  instalacion/ instalación y problemas comunes
scripts/     verificaciones y generación de OpenAPI
```

## Instalación y operación

La guía completa de Windows, macOS y Linux está en [`docs/instalacion.md`](docs/instalacion.md). Para sumar funcionalidad, usar el handoff de [`docs/handoff/plataforma.md`](docs/handoff/plataforma.md).