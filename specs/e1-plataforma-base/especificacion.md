---
title: "E1 — Plataforma base: especificación"
status: borrador
based-on: specs/e1-plataforma-base/requerimientos.md
updated: 2026-12-01
---

# E1 — Plataforma base — especificación

Requerimientos: `specs/e1-plataforma-base/requerimientos.md`.

## Estructura

```
aurora-store/
├── apps/
│   ├── api/                        # API NestJS (puerto 4000)
│   │   ├── prisma/
│   │   │   ├── schema.prisma       # Esquema Prisma
│   │   │   ├── migrations/         # Migraciones generadas por Prisma
│   │   │   └── seed.ts             # Script de semillas (vacío; cada módulo agrega las suyas)
│   │   ├── src/
│   │   │   ├── main.ts             # Bootstrap: NestFactory, Helmet, Swagger, pipes globales
│   │   │   ├── app.module.ts       # Módulo raíz: registra módulos de negocio
│   │   │   ├── config/             # ConfigModule (validación con Zod/Joi al arranque)
│   │   │   ├── health/             # HealthModule → GET /health
│   │   │   ├── common/             # Filtros, interceptores, pipes y guards globales
│   │   │   │   ├── filters/        # AllExceptionsFilter (formato de error único)
│   │   │   │   └── interceptors/   # CorrelationIdInterceptor
│   │   │   └── modules/            # ← aquí vive cada módulo de negocio (E2–E19)
│   │   ├── openapi.json            # OpenAPI generado en build/CI
│   │   ├── package.json
│   │   └── tsconfig.json           # Extiende packages/config/tsconfig/nestjs.json
│   ├── web/                        # Tienda Next.js (puerto 3000)
│   │   ├── src/
│   │   │   ├── app/                # App Router (layout.tsx, page.tsx provisoria)
│   │   │   ├── features/           # ← aquí vive cada módulo de la tienda (E2 WEB–E17 WEB)
│   │   │   └── lib/
│   │   │       └── api-client.ts   # Cliente tipado de la API (fetch + tipos de @aurora/contracts)
│   │   ├── package.json
│   │   └── tsconfig.json           # Extiende packages/config/tsconfig/nextjs.json
│   └── admin/                      # Backoffice Next.js (puerto 3001)
│       ├── src/
│       │   ├── app/                # App Router (layout.tsx, page.tsx provisoria)
│       │   ├── features/           # ← aquí vive cada módulo del backoffice
│       │   └── lib/
│       │       └── api-client.ts   # Cliente tipado de la API
│       ├── package.json
│       └── tsconfig.json           # Extiende packages/config/tsconfig/nextjs.json
├── packages/
│   ├── config/                     # Configuración compartida (no tiene lógica de negocio)
│   │   ├── eslint/
│   │   │   └── index.js            # Configuración ESLint base (flat config)
│   │   ├── prettier/
│   │   │   └── index.js            # Configuración Prettier base
│   │   ├── tsconfig/
│   │   │   ├── base.json           # tsconfig base (strict, noUncheckedIndexedAccess, etc.)
│   │   │   ├── nestjs.json         # Extiende base; agrega decorators y emitDecoratorMetadata
│   │   │   └── nextjs.json         # Extiende base; agrega jsx, paths de Next
│   │   └── tailwind/
│   │       └── index.ts            # Preset Tailwind compartido (tokens, fuente, colores)
│   └── contracts/                  # Esquemas Zod compartidos entre API y webs
│       ├── src/
│       │   ├── error.ts            # ErrorSchema: { code, message, details?, correlationId }
│       │   ├── pagination.ts       # PaginationSchema, PaginatedSchema<T>
│       │   ├── money.ts            # MoneySchema: { amount: number (centavos), currency: string }
│       │   └── index.ts            # Re-exporta todo
│       ├── package.json
│       └── tsconfig.json           # Extiende packages/config/tsconfig/base.json
├── docs/
│   ├── adr/                        # Registros de decisiones de arquitectura
│   └── handoff/
│       └── plataforma.md           # Guía para crear un módulo nuevo (entregado por E1)
├── .github/
│   └── workflows/
│       └── ci.yml                  # CI: lint, tipos, pruebas y build en cada PR a main
├── docker-compose.yml              # PostgreSQL, Redis, Meilisearch, MinIO, Mailpit
├── .env.example                    # Todas las variables con valores de ejemplo
├── package.json                    # Raíz del workspace: scripts y devDependencies globales
├── pnpm-workspace.yaml             # Define apps/* y packages/*
└── turbo.json                      # Pipeline de Turborepo
```

**Reglas de dependencia:**

- Las apps (`apps/*`) pueden importar paquetes (`packages/*`).
- Los paquetes no importan apps.
- `packages/contracts` no importa `packages/config` (solo Zod como peer).
- Un módulo de la API (`apps/api/src/modules/<módulo>`) solo importa lo que otro módulo exporta explícitamente desde su `index.ts`; nunca rutas internas.
- `apps/web` y `apps/admin` no importan `apps/api` directamente; toda comunicación es por HTTP.
- `apps/web` y `apps/admin` usan Tailwind directamente (sin `packages/ui`) hasta que E0 lo publique; el preset compartido vive en `packages/config/tailwind`.

---

## Versiones

| Pieza | Versión exacta | Nota |
| --- | --- | --- |
| Node.js | 24.0.0 (LTS) | Especificado en el ítem; NestJS 11 requiere v20+ |
| pnpm | 12.25.1 | Gestor del monorepo |
| Turborepo | 2.11.13 | Orquestador de tareas del monorepo |
| TypeScript | 5.8.3 | Estricto en todos los workspaces; compatible con typescript-eslint 8.74.0 |
| `@nestjs/core` | 11.2.12 | El ítem especifica NestJS 11; NestJS 12 no fue seleccionado |
| `@nestjs/common` | 11.2.12 | |
| `@nestjs/platform-express` | 11.2.12 | |
| `@nestjs/testing` | 11.2.12 | |
| `@nestjs/config` | 4.0.4 | Última versión compatible con NestJS 11 (peerDep `^10 || ^11`) |
| `@nestjs/swagger` | 11.4.8 | Última compatible con NestJS 11 (versión legacy en dist-tags) |
| `@nestjs/throttler` | 6.8.0 | Rate limiting por IP |
| `@nestjs/bullmq` | 11.0.5 | Adaptador NestJS para BullMQ; compatible con NestJS 11 |
| Next.js | 16.4.6 | App Router; turbopack en top level (breaking en v16) |
| React | 19.3.1 | Requerido por Next.js 16 |
| Tailwind CSS | 4.3.5 | Config vive en `packages/config/tailwind` |
| Zod | 4.6.7 | Esquemas compartidos en `packages/contracts` |
| Prisma CLI (`prisma`) | 7.10.1 | Versión estable (8.x está en RC); migrations y seed |
| `@prisma/client` | 7.10.1 | Par exacto de Prisma CLI |
| BullMQ | 6.7.10 | Colas y workers |
| Vitest | 5.1.2 | Pruebas unitarias y de integración |
| Testcontainers | 12.2.2 | Base real en contenedor para pruebas de integración |
| `helmet` | 8.3.0 | Cabeceras de seguridad HTTP |
| `class-validator` | 0.15.1 | Validación de DTOs en NestJS |
| `class-transformer` | 0.5.1 | Transformación de DTOs en NestJS |
| `reflect-metadata` | 0.2.2 | Requerido por decorators de NestJS |
| `rxjs` | 7.8.2 | Requerido por NestJS |
| `nestjs-pino` | 5.3.2 | Logger estructurado JSON (pino) para NestJS |
| `pino-pretty` | — | Logs legibles en local (devDependency de apps/api) |
| ESLint | 10.16.0 | Flat config; configuración base en `packages/config/eslint` |
| Prettier | 3.10.1 | Configuración base en `packages/config/prettier` |

> **Nota Prisma:** Prisma 8 está en RC (release candidate) al momento de escribir esto. Se usa la última versión estable (7.10.1). Cuando Prisma 8 sea GA se migra en un ADR aparte.

---

## Convenciones para los módulos

### Módulo de la API

Un módulo de negocio vive en `apps/api/src/modules/<nombre-en-kebab-case>/` y contiene:

```
modules/catalogo/
├── catalogo.module.ts      # @Module({ imports, controllers, providers })
├── catalogo.controller.ts  # Rutas HTTP; DTOs en la misma carpeta o subcarpeta dto/
├── catalogo.service.ts     # Lógica de negocio
└── index.ts                # Exporta solo lo que otros módulos pueden importar
```

**Registro:** se agrega `CatalogoModule` al array `imports` de `AppModule` en `apps/api/src/app.module.ts`. No hace falta tocar nada más.

### Módulo de la tienda / backoffice

Una feature vive en `apps/web/src/features/<nombre>/` o `apps/admin/src/features/<nombre>/`:

```
features/catalogo/
├── components/     # Componentes React de esta feature
├── actions.ts      # Server Actions (si aplica)
└── page.tsx        # Si la feature tiene una ruta propia se mueve a app/(catalogo)/
```

Las rutas de Next.js (App Router) se crean en `src/app/`. Las features son el lugar de la lógica; las carpetas de `app/` solo enrutan.

### Formato de error

Toda respuesta de error de la API sigue `ErrorSchema` de `@aurora/contracts`:

```json
{
  "code": "NOT_FOUND",
  "message": "El recurso no existe",
  "details": [],
  "correlationId": "uuid-v4"
}
```

- Sin stack trace en la respuesta.
- El `AllExceptionsFilter` (en `apps/api/src/common/filters/`) lo aplica globalmente.
- El código HTTP lo fija el filtro o la excepción de NestJS.

### Paginación

Toda lista paginada sigue `PaginatedSchema<T>` de `@aurora/contracts`:

```json
{
  "data": [...],
  "total": 100,
  "page": 1,
  "pageSize": 20
}
```

Parámetros de query: `?page=1&pageSize=20`.

### Dinero

- Se guarda en centavos enteros (`amount: number`, siempre entero, no float).
- La moneda es un código ISO 4217 (`currency: "ARS"`).
- La presentación usa `Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" })`.
- Ejemplo: `amount: 1299900` → `$ 12.999,00`.
- Schema compartido: `MoneySchema` en `@aurora/contracts`.

### Fechas

- Se guardan y transportan en ISO 8601 UTC (`2026-01-15T14:30:00Z`).
- La zona horaria de presentación es `America/Argentina/Buenos_Aires` (UTC-3, sin horario de verano).
- Nunca se guarda el offset en la base; la conversión es siempre en la capa de presentación.

### Nombres

| Concepto | Convención | Ejemplo |
| --- | --- | --- |
| Tablas Prisma | PascalCase singular | `Product`, `OrderItem` |
| Columnas Prisma | camelCase | `createdAt`, `unitPrice` |
| Rutas HTTP | kebab-case, plural | `/products`, `/order-items` |
| Variables de entorno | SCREAMING_SNAKE_CASE | `DATABASE_URL` |
| Archivos TS | kebab-case | `catalogo.module.ts` |
| Clases | PascalCase | `CatalogoModule` |
| Funciones y vars | camelCase | `findAllProducts` |

### Cómo un módulo suma su migración, semillas y trabajos de cola

**Migración Prisma:** el módulo agrega sus modelos en `apps/api/prisma/schema.prisma` y corre `pnpm db:migrate` para generar la migración. Las migraciones se versionan en `apps/api/prisma/migrations/`.

**Semillas:** el módulo exporta una función `seed<Módulo>(prisma: PrismaClient)` e importa esa función en `apps/api/prisma/seed.ts`. El script de semillas la llama en orden.

**Trabajos de cola:** el módulo define su `Queue` y su `Processor` dentro de su propia carpeta (`modules/<módulo>/jobs/`) y los registra en su `<módulo>.module.ts`. No hay un módulo central de colas; cada módulo gestiona los suyos.

---

## Servicios de apoyo

| Servicio | Imagen y versión | Puerto | Volumen | Salud |
| --- | --- | --- | --- | --- |
| PostgreSQL | `postgres:17.4-alpine` | 5432 | `pg_data:/var/lib/postgresql/data` | `pg_isready -U $POSTGRES_USER -d $POSTGRES_DB` |
| Redis | `redis:8.0-alpine` | 6379 | `redis_data:/data` | `redis-cli ping` |
| Meilisearch | `getmeili/meilisearch:v1.14` | 7700 | `meili_data:/meili_data` | `GET /health` → `{"status":"available"}` |
| MinIO | `minio/minio:RELEASE.2025-04-22T22-12-26Z` | 9000 (API), 9001 (console) | `minio_data:/data` | `mc ready local` |
| Mailpit | `axllent/mailpit:v1.24` | 8025 (UI), 1025 (SMTP) | — | `GET /api/v1/info` |

Todos los contenedores corren sin privilegios (`user: "1000:1000"` o imagen sin root). Las credenciales vienen de `.env`.

---

## Scripts de la raíz

| Script | Qué hace |
| --- | --- |
| `pnpm dev` | Levanta `apps/api`, `apps/web` y `apps/admin` en paralelo con Turborepo (`turbo dev`) |
| `pnpm build` | Compila todos los workspaces en orden de dependencias (`turbo build`) |
| `pnpm test` | Corre Vitest en todos los workspaces (`turbo test`) |
| `pnpm lint` | ESLint en todos los workspaces (`turbo lint`) |
| `pnpm db:migrate` | `prisma migrate dev` en `apps/api` |
| `pnpm db:seed` | `ts-node apps/api/prisma/seed.ts` (o `prisma db seed`) |

---

## CI

Archivo: `.github/workflows/ci.yml`

| Paso | Comando | Cuándo |
| --- | --- | --- |
| Checkout | `actions/checkout@v4` | En cada PR a `main` |
| Setup Node | `actions/setup-node@v4` con `node-version: 24` | |
| Instalar dependencias | `pnpm install --frozen-lockfile` | |
| Lint | `pnpm lint` | |
| Tipos | `pnpm build` (tsc emitido por Turborepo, incluye noEmit) o `turbo typecheck` | |
| Pruebas | `pnpm test` | |
| Build | `pnpm build` | |
| Upload OpenAPI | Guarda `apps/api/openapi.json` como artefacto | |

El token de GitHub Actions tiene permisos mínimos (`contents: read`). Todas las acciones usan versión fija (SHA o tag), sin `pull_request_target` con código externo.

---

## Variables

| Variable | Ejemplo | Quién la usa | ¿Secreta? |
| --- | --- | --- | --- |
| `DATABASE_URL` | `postgresql://aurora:aurora@localhost:5432/aurora_dev` | `apps/api` (Prisma) | Sí |
| `REDIS_URL` | `redis://localhost:6379` | `apps/api` (BullMQ, salud) | No |
| `API_PORT` | `4000` | `apps/api` | No |
| `CORS_ORIGINS` | `http://localhost:3000,http://localhost:3001` | `apps/api` | No |
| `THROTTLE_TTL` | `60` | `apps/api` (segundos de la ventana de rate limit) | No |
| `THROTTLE_LIMIT` | `100` | `apps/api` (máximo de pedidos por ventana) | No |
| `POSTGRES_USER` | `aurora` | `docker-compose.yml` | Sí |
| `POSTGRES_PASSWORD` | `aurora` | `docker-compose.yml` | Sí |
| `POSTGRES_DB` | `aurora_dev` | `docker-compose.yml` | No |
| `MEILISEARCH_HOST` | `http://localhost:7700` | `apps/api` (módulos de búsqueda) | No |
| `MEILISEARCH_API_KEY` | `masterKey` | `apps/api` | Sí |
| `MINIO_ENDPOINT` | `localhost` | `apps/api` (módulos de archivos) | No |
| `MINIO_PORT` | `9000` | `apps/api` | No |
| `MINIO_ACCESS_KEY` | `minioadmin` | `apps/api` | Sí |
| `MINIO_SECRET_KEY` | `minioadmin` | `apps/api` | Sí |
| `MINIO_USE_SSL` | `false` | `apps/api` | No |
| `SMTP_HOST` | `localhost` | `apps/api` (módulos de email) | No |
| `SMTP_PORT` | `1025` | `apps/api` | No |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | `apps/web`, `apps/admin` | No |
| `LOG_LEVEL` | `debug` | `apps/api` | No |
| `LOG_PRETTY` | `true` | `apps/api` (pino-pretty en local; false en CI/contenedor) | No |

La API no arranca si falta una variable marcada como requerida; `ConfigModule` valida al iniciar y lanza un error descriptivo.

---

## Observabilidad

**Logger:** `nestjs-pino` con `pino` como driver. Formato JSON en CI y contenedores; `pino-pretty` en local (`LOG_PRETTY=true`). Cada línea de log incluye: `level`, `msg`, `correlationId`, `time` y contexto del módulo.

**`correlationId`:** el interceptor global `CorrelationIdInterceptor` lee `x-correlation-id` del header entrante o genera un UUID v4. El ID viaja:
- en cada línea de log del pedido
- en la cabecera `x-correlation-id` de la respuesta
- en el campo `correlationId` de las respuestas de error

**Salud:** `GET /health` devuelve el estado de cada dependencia:
```json
{ "status": "ok", "db": "ok", "redis": "ok" }
```
Si una dependencia falla, el campo pasa a `"error"` y el HTTP es 503.

**Logs y datos personales:** los logs no incluyen emails, teléfonos, documentos de identidad ni tokens. Si un módulo necesita loguear datos de usuario, solo registra el ID.

**Seguir un pedido:** buscar por `correlationId` en los logs (`grep` en local, filtro en la herramienta de logs del entorno de producción cuando exista).

---

## Seguridad

| Riesgo | Protección |
| --- | --- |
| Secretos en git | `.env` en `.gitignore`; solo `.env.example` con valores de ejemplo; CI sin secrets hardcodeados |
| Secretos en logs | Logger enmascarado: nunca loguear el objeto `req.headers` completo ni campos como `password`, `token`, `secret` |
| CORS abierto | `CORS_ORIGINS` define la lista blanca; NestJS bloquea cualquier origen no listado |
| Flood de pedidos | `@nestjs/throttler` limita por IP: 100 pedidos / 60 s por defecto (configurable por variable) |
| Cabeceras inseguras | `helmet` aplicado globalmente en `main.ts` |
| Cuerpo demasiado grande | `bodyParser` limitado a 1 MB (`json({ limit: '1mb' })`) |
| Stack trace expuesto | `AllExceptionsFilter` intercepta toda excepción y devuelve solo `code`, `message`, `details` y `correlationId` |
| Imagen con root | Imágenes oficiales; `user:` sin root en docker-compose; API corre con usuario sin privilegios en Dockerfile |
| Dependencias vulnerables | Versiones fijas (sin `^` ni `~`); lockfile versionado; revisar con `pnpm audit` antes de cada release |
| Pipeline inseguro | `permissions: contents: read` en el workflow; acciones con SHA o tag fijo; sin `pull_request_target` |
| Credenciales de servicios | Variables de entorno; docker-compose.yml no tiene valores hardcodeados en claro para producción |

---

## Decisiones

- ADR-0001: Monorepo con pnpm workspaces + Turborepo → `docs/adr/0001-monorepo-pnpm-turborepo.md`
- ADR-0002: ORM — Prisma 7 (estable) sobre Drizzle y TypeORM → `docs/adr/0002-orm-prisma.md`
- ADR-0003: Framework API — NestJS 11 → `docs/adr/0003-framework-nestjs.md`
- ADR-0004: Pruebas de datos — Testcontainers con PostgreSQL real → `docs/adr/0004-pruebas-testcontainers.md`

---

## Verificación

| CA | Comando o prueba |
| --- | --- |
| CA-1.1 | `git clone <repo> && pnpm install` → sale con código 0; `node_modules` presentes en raíz y en cada workspace |
| CA-1.2 | `docker compose up -d && pnpm dev` → tres procesos quedan corriendo; `curl http://localhost:4000/health`, `curl http://localhost:3000`, `curl http://localhost:3001` responden |
| CA-1.3 | `curl http://localhost:4000/health` → HTTP 200, JSON `{"status":"ok","db":"ok","redis":"ok"}` |
| CA-1.4 | `curl http://localhost:3000` → HTTP 200, HTML con la página provisoria de la tienda |
| CA-1.5 | `curl http://localhost:3001` → HTTP 200, HTML con la página provisoria del backoffice |
| CA-2.1 | `docker compose up` → todos los contenedores en estado `healthy` (`docker compose ps`) |
| CA-2.2 | `docker compose down` + `docker compose up` → datos preexistentes preservados |
| CA-2.3 | `curl http://localhost:7700/health` → HTTP 200 |
| CA-2.4 | `curl http://localhost:9000` → HTTP 200 o redirect |
| CA-2.5 | `curl http://localhost:8025` → HTTP 200, UI de Mailpit |
| CA-3.1 | `curl http://localhost:4000/docs` → HTTP 200, HTML de Swagger UI |
| CA-3.2 | `curl http://localhost:4000/docs-json` → JSON con campo `openapi: "3.x.x"`; archivo `apps/api/openapi.json` existe |
| CA-3.3 | `curl http://localhost:4000/ruta-inexistente` → HTTP 404, JSON con `code`, `message`, `correlationId`; sin `stack` |
| CA-3.4 | `for i in $(seq 1 110); do curl -s http://localhost:4000/health -o /dev/null; done` → al menos una respuesta HTTP 429 con formato de error estándar |
| CA-3.5 | `curl -H "Origin: http://evil.com" http://localhost:4000/health` → sin cabecera `Access-Control-Allow-Origin` |
| CA-3.6 | `curl -H "Origin: http://localhost:3000" http://localhost:4000/health` → cabecera `Access-Control-Allow-Origin: http://localhost:3000` |
| CA-4.1 | `pnpm db:migrate` (con PostgreSQL corriendo) → sale con código 0; `prisma migrate status` sin migraciones pendientes |
| CA-4.2 | `pnpm db:seed` → sale con código 0 |
| CA-4.3 | `cd apps/api && pnpm test` → prueba de integración de ejemplo pasa; Testcontainers levanta PostgreSQL |
| CA-5.1 | `pnpm dev` → logs de `apps/api` sin errores de conexión a Redis (`Redis connected` o equivalente) |
| CA-5.2 | Log de `apps/api` muestra el trabajo de ejemplo completado con `correlationId` |
| CA-6.1 | `pnpm lint` (raíz) → ESLint corre en todos los workspaces; código 0 en proyecto limpio |
| CA-6.2 | Introducir `var x = 1` en cualquier archivo → `pnpm lint` falla con código ≠ 0, nombra archivo y línea |
| CA-6.3 | `pnpm build` → Turborepo compila todos los workspaces en orden; código 0 |
| CA-6.4 | Introducir un error de tipos → `pnpm build` falla con código ≠ 0, nombra archivo y línea |
| CA-7.1 | `import { ErrorSchema, PaginationSchema, MoneySchema } from '@aurora/contracts'` en un archivo de cualquier app → `tsc --noEmit` sin errores |
| CA-7.2 | `ErrorSchema.parse({ code: 'NOT_FOUND', message: 'x', correlationId: 'y' })` en test → pasa |
| CA-7.3 | `MoneySchema.parse({ amount: 1299900, currency: 'ARS' })` en test → pasa |
| CA-8.1 | PR con código correcto → workflow de CI verde en GitHub Actions |
| CA-8.2 | PR con error de lint → workflow falla en paso de lint |
| CA-8.3 | PR con prueba fallida → workflow falla en paso de pruebas |
| CA-9.1 | `cp .env.example .env && pnpm dev` → arranca sin errores |
| CA-9.2 | `grep -E "(password|secret|token)" .env.example` → solo valores de ejemplo, ninguno real |
| CA-9.3 | Eliminar `DATABASE_URL` del `.env` → `pnpm dev` (apps/api) falla con mensaje que nombra la variable |
| CA-10.1 | `cat docs/handoff/plataforma.md` → contiene secciones: módulo de API, registro, tablas Prisma, contratos, feature web, feature admin |
| CA-10.2 | Seguir los pasos del handoff en clon limpio → módulo de ejemplo aparece en `/docs` de la API sin errores |
