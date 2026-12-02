---
title: "E1 — Plataforma base: requerimientos"
status: borrador
source: https://app.notion.com/p/42775bb08ca78178ab5dc11e0aead4a5
updated: 2026-12-01T19:16:01.992Z
---

# E1 — Plataforma base — requerimientos

## Objetivo

Dejar el monorepo andando: la API base, la tienda y el backoffice vacíos que arrancan, base de datos con migraciones, servicios de apoyo en Docker, pruebas de integración de ejemplo y CI. Cuando este ítem termina, cualquier equipo puede crear su módulo en la API y su carpeta en la tienda sin discutir cómo se configura nada.

## Quiénes lo usan

| Quién | Qué tiene que poder hacer |
| --- | --- |
| Equipo que construye módulos de la API (E2–E10, E16, E19) | Crear `apps/api/src/modules/<módulo>` y registrarlo en el módulo raíz sin configurar nada desde cero |
| Equipo que construye módulos de la tienda (E2 WEB–E10 WEB, E17 WEB) | Crear `apps/web/src/features/<módulo>` y `apps/admin/src/features/<módulo>` sin configurar nada desde cero |
| Equipo de runtime y datos de demo (E11) | Partir de `docker-compose.yml` y los scripts para armar el entorno completo |
| Equipo de QA, seguridad y rendimiento (E12–E14) | Levantar el sistema con un comando y correr las suites de pruebas |
| CI (GitHub Actions) | Instalar dependencias, correr lint, tipos, pruebas y build en cada pull request sin configuración adicional |
| Quien instala el proyecto por primera vez | Clonar, copiar `.env.example`, correr `pnpm install` y `pnpm dev`, y tener todo andando |

## Historias

### HU-1 — Levantar todo con un comando

Como cualquier miembro del equipo, quiero clonar el repositorio, copiar `.env.example` a `.env`, correr `pnpm install` y `pnpm dev`, y tener la API, la tienda y el backoffice andando, para empezar a trabajar en mi módulo sin discutir la configuración.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-1.1 | `pnpm install` (desde la raíz, en un clon limpio) | Sale sin errores; `node_modules` creados en raíz y en cada workspace |
| CA-1.2 | `pnpm dev` (con los servicios de Docker levantados) | La API arranca en `http://localhost:4000`, la tienda en `http://localhost:3000` y el backoffice en `http://localhost:3001`; los tres procesos quedan corriendo |
| CA-1.3 | `GET http://localhost:4000/health` | JSON `{ "status": "ok", "db": "ok", "redis": "ok" }` (u objeto equivalente con el estado de cada dependencia), HTTP 200 |
| CA-1.4 | `GET http://localhost:3000` | Devuelve HTML con la página provisoria de la tienda, HTTP 200 |
| CA-1.5 | `GET http://localhost:3001` | Devuelve HTML con la página provisoria del backoffice, HTTP 200 |

### HU-2 — Servicios de apoyo con Docker Compose

Como cualquier miembro del equipo, quiero levantar todos los servicios de apoyo con un solo comando, para trabajar en local sin instalar nada más.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-2.1 | `docker compose up` (desde la raíz) | PostgreSQL, Redis, Meilisearch, MinIO y Mailpit levantan y quedan healthy |
| CA-2.2 | `docker compose up` (segunda vez) | Levanta sin recrear volúmenes ni perder datos existentes |
| CA-2.3 | `GET http://localhost:7700/health` | Meilisearch responde HTTP 200 |
| CA-2.4 | `GET http://localhost:9000` (MinIO) | MinIO responde (HTTP 200 o redirect) |
| CA-2.5 | `GET http://localhost:8025` (Mailpit) | Mailpit responde con la UI HTTP 200 |

### HU-3 — API con OpenAPI y formato de error único

Como equipo que construye módulos, quiero que la API base tenga OpenAPI generado, formato de error único, logs con `correlationId`, límite de pedidos por IP y CORS configurado, para enchufar mi módulo sin reinventar esa infraestructura.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-3.1 | `GET http://localhost:4000/docs` | Devuelve la UI de Swagger, HTTP 200 |
| CA-3.2 | `GET http://localhost:4000/docs-json` o endpoint equivalente que genera `apps/api/openapi.json` | JSON OpenAPI válido (campo `openapi: "3.x.x"`); el archivo `apps/api/openapi.json` existe en disco |
| CA-3.3 | `GET http://localhost:4000/ruta-que-no-existe` | JSON `{ "code": "...", "message": "...", "correlationId": "..." }`, HTTP 404; sin stack trace |
| CA-3.4 | Más de 100 pedidos en 60 s desde la misma IP a cualquier ruta | HTTP 429 con el mismo formato de error estándar |
| CA-3.5 | Pedido con cabecera `Origin` de un dominio no permitido | HTTP 4xx o sin cabecera `Access-Control-Allow-Origin` |
| CA-3.6 | Pedido con cabecera `Origin` de `http://localhost:3000` | Cabecera `Access-Control-Allow-Origin: http://localhost:3000` presente |

### HU-4 — Base de datos con Prisma y migraciones

Como equipo de API, quiero un esquema Prisma inicial y una primera migración corrida, para agregar mis tablas encima sin configurar la conexión desde cero.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-4.1 | `pnpm db:migrate` (con PostgreSQL corriendo) | Prisma corre las migraciones sin errores; la base queda en la última versión |
| CA-4.2 | `pnpm db:seed` | Sale sin errores (el script está vacío pero es ejecutable) |
| CA-4.3 | `pnpm test` (en `apps/api`) | La prueba de integración de ejemplo corre contra PostgreSQL en contenedor (Testcontainers) y pasa |

### HU-5 — Colas con BullMQ y Redis

Como equipo de API, quiero tener BullMQ configurado con un trabajo de ejemplo, para agregar mis trabajos en segundo plano sin configurar la conexión a Redis desde cero.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-5.1 | `pnpm dev` (API) | No hay errores de conexión a Redis en los logs de arranque |
| CA-5.2 | El trabajo de ejemplo se despacha al arrancar o por una ruta de prueba | El log registra el trabajo completado con `correlationId` |

### HU-6 — Configuración compartida en `packages/config`

Como cualquier equipo, quiero que ESLint, Prettier, tsconfig y la configuración de Tailwind estén en `packages/config` y todos los workspaces los usen, para no copiar configuración entre apps.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-6.1 | `pnpm lint` (desde la raíz) | Corre ESLint en todas las apps y packages; sale con código 0 en un proyecto limpio |
| CA-6.2 | Introducir un error de lint en cualquier archivo de cualquier app | `pnpm lint` falla con código distinto de 0 y nombra el archivo y la línea |
| CA-6.3 | `pnpm build` (desde la raíz) | Turborepo compila todas las apps y packages en orden; sale con código 0 |
| CA-6.4 | Introducir un error de tipos en cualquier archivo | `pnpm build` (o `tsc --noEmit`) falla con código distinto de 0 y nombra el archivo y la línea |

### HU-7 — Esquemas Zod compartidos en `packages/contracts`

Como cualquier equipo, quiero tener los esquemas Zod de error estándar, paginación y dinero en `packages/contracts`, para usarlos en la API y en las webs sin redefinirlos.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-7.1 | `import { ErrorSchema, PaginationSchema, MoneySchema } from '@aurora/contracts'` en cualquier app | Compila sin errores; los tipos son los correctos |
| CA-7.2 | `ErrorSchema.parse({ code: 'NOT_FOUND', message: 'x', correlationId: 'y' })` | Pasa la validación de Zod |
| CA-7.3 | `MoneySchema.parse({ amount: 1299900, currency: 'ARS' })` | Pasa la validación de Zod |

### HU-8 — CI en GitHub Actions

Como equipo, quiero que cada pull request contra `main` corra lint, tipos, pruebas y build automáticamente, y falle si algo falla, para detectar problemas antes de mergear.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-8.1 | Pull request con código correcto | El workflow termina verde (lint ✓, tipos ✓, pruebas ✓, build ✓) |
| CA-8.2 | Pull request con un error de lint | El workflow falla en el paso de lint y lo reporta |
| CA-8.3 | Pull request con una prueba fallida | El workflow falla en el paso de pruebas y lo reporta |

### HU-9 — Variables de entorno documentadas

Como quien instala el proyecto por primera vez, quiero un `.env.example` con todas las variables y valores de ejemplo, para saber exactamente qué configurar.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-9.1 | Copiar `.env.example` a `.env` sin cambiar nada y correr `pnpm dev` | La API, la tienda y el backoffice arrancan con los valores de ejemplo |
| CA-9.2 | Revisar `.env.example` | No hay ningún secreto real (contraseñas de producción, tokens de servicios reales); solo valores de ejemplo |
| CA-9.3 | Arrancar la API sin una variable requerida (eliminar del `.env`) | La API no arranca y el log explica qué variable falta |

### HU-10 — Handoff para crear un módulo nuevo

Como equipo que empieza un módulo nuevo, quiero leer `docs/handoff/plataforma.md` y saber exactamente cómo crear mi módulo en la API y en la tienda, para no tener que preguntar.

| CA | Se corre / se abre | Tiene que responder |
| --- | --- | --- |
| CA-10.1 | Leer `docs/handoff/plataforma.md` | El documento explica: cómo crear un módulo en `apps/api/src/modules/<módulo>`, cómo registrarlo, cómo agregar tablas Prisma, cómo agregar esquemas en `packages/contracts`, cómo agregar una feature en `apps/web/src/features/<módulo>` y `apps/admin` |
| CA-10.2 | Seguir los pasos del handoff en un clon limpio | El módulo de ejemplo arranca y aparece en la OpenAPI sin errores |

## Inventario técnico (con las palabras del ítem)

- **Stack y versiones:**
  - Node.js 24 LTS
  - pnpm (workspaces)
  - Turborepo
  - TypeScript (estricto en todo)
  - NestJS 11 (`apps/api`)
  - Next.js 16 (`apps/web`, `apps/admin`)
  - React 19
  - Tailwind CSS 4
  - Zod (`packages/contracts`)
  - Prisma (ORM)
  - PostgreSQL 17
  - Redis
  - BullMQ
  - Meilisearch
  - MinIO
  - Mailpit
  - Vitest (pruebas)
  - Testcontainers (pruebas de integración)
  - GitHub Actions (CI)

- **Carpetas:**
  - `apps/api/` — API NestJS
  - `apps/api/prisma/` — esquema y migraciones
  - `apps/api/src/modules/` — módulos de la API (cada módulo en su subcarpeta)
  - `apps/api/openapi.json` — OpenAPI generado
  - `apps/web/` — tienda Next.js
  - `apps/web/src/features/` — módulos de la tienda
  - `apps/admin/` — backoffice Next.js
  - `packages/config/` — ESLint, Prettier, tsconfig y Tailwind compartidos
  - `packages/contracts/` — esquemas Zod compartidos
  - `docs/handoff/plataforma.md` — handoff de la plataforma
  - `.env.example` — variables con valores de ejemplo

- **Puertos en local:**
  - `3000` — tienda (`apps/web`)
  - `3001` — backoffice (`apps/admin`)
  - `4000` — API (`apps/api`)
  - `5432` — PostgreSQL
  - `6379` — Redis
  - `7700` — Meilisearch
  - `9000` / `9001` — MinIO
  - `8025` — Mailpit

- **Servicios de apoyo (docker-compose.yml):**
  - PostgreSQL 17
  - Redis
  - Meilisearch
  - MinIO
  - Mailpit

- **Scripts (desde la raíz con pnpm/Turborepo):**
  - `pnpm dev` — levanta API, tienda y backoffice
  - `pnpm test` — corre todas las pruebas
  - `pnpm lint` — corre ESLint en todo el monorepo
  - `pnpm build` — compila todo en orden
  - `pnpm db:migrate` — corre las migraciones de Prisma
  - `pnpm db:seed` — corre el script de semillas

- **Variables (en `.env.example`):**
  - `DATABASE_URL` — cadena de conexión a PostgreSQL
  - `REDIS_URL` — cadena de conexión a Redis
  - `API_PORT` — puerto de la API (default: 4000)
  - `CORS_ORIGINS` — orígenes permitidos (default: `http://localhost:3000,http://localhost:3001`)
  - Variables de MinIO, Meilisearch y Mailpit (host, puerto, usuario, contraseña de ejemplo)

- **Pipeline (GitHub Actions):**
  - Se dispara en cada pull request contra `main`
  - Pasos: instalar dependencias, lint, comprobación de tipos, pruebas, build
  - Falla si cualquier paso falla

## Reglas transversales

- **RN-1:** Cada módulo de la API vive en `apps/api/src/modules/<módulo>` y se registra en el módulo raíz. No importa archivos internos de otro módulo; solo lo que ese módulo exporta.
- **RN-2:** Toda respuesta de error tiene la forma `{ code, message, details?, correlationId }`. Sin stack trace en la respuesta.
- **RN-3:** Ningún secreto en git. Todo por variables de entorno. `.env.example` con valores de ejemplo, nunca credenciales reales.
- **RN-4:** Las pruebas de integración de la API usan una base de datos real en contenedor (Testcontainers), no mocks de la base.
- **RN-5:** Versiones exactas: sin `^` ni `~` en `package.json`; imágenes Docker con versión; lockfile versionado.
- **RN-6:** La configuración de ESLint, Prettier, tsconfig y Tailwind vive solo en `packages/config`; ninguna app la copia.
- **RN-7:** El dinero se guarda en centavos enteros (ARS); el formato de presentación es `es-AR` (`$ 12.999,00`).
- **RN-8:** La tienda y el backoffice están en castellano rioplatense.
- **RN-9:** Las fechas usan zona horaria `America/Argentina/Buenos_Aires`.
- **RN-10:** Cada módulo de la tienda vive en `apps/web/src/features/<módulo>`; cada módulo del backoffice en `apps/admin/src/features/<módulo>` (o estructura equivalente en `apps/admin`).

## Alcance

**Incluye:**
- Monorepo con pnpm workspaces y Turborepo
- `packages/config` con ESLint, Prettier, tsconfig y Tailwind compartidos
- `packages/contracts` con esquemas Zod: error estándar, paginación, dinero
- `apps/api` (NestJS 11): arranque, configuración por variables, `/health`, OpenAPI en `/docs` y en `apps/api/openapi.json`, formato de error único, logs con `correlationId`, límite de pedidos por IP, CORS
- PostgreSQL 17 con Prisma: primera migración y script de semillas vacío
- BullMQ y Redis: configurados con un trabajo de ejemplo
- `apps/web` y `apps/admin` (Next.js 16): arrancan con página provisoria y cliente tipado de la API
- `docker-compose.yml` con PostgreSQL, Redis, Meilisearch, MinIO y Mailpit
- Scripts: `pnpm dev`, `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm db:migrate`, `pnpm db:seed`
- CI en GitHub Actions: lint, tipos, pruebas y build en cada pull request
- `.env.example` con todas las variables y valores de ejemplo
- `docs/handoff/plataforma.md` con cómo crear un módulo nuevo

**Fuera de alcance:**
- Funcionalidades de negocio (las agrega cada módulo)
- Despliegue en la nube (la versión 0.1.0 corre en local con Docker)
- Tablas y rutas de negocio (las agrega cada módulo)
- `packages/ui` (sistema de diseño; lo entrega E0)
- `packages/emails` (plantillas de email; lo entrega E9)

## Riesgos y supuestos

**Riesgos:**
- Next.js 16 y Tailwind CSS 4 son versiones recientes que pueden tener cambios que rompen. Se mitiga fijando versiones exactas y probando desde un clon limpio antes de entregar.
- Testcontainers puede ser lento en la primera ejecución (descarga de imagen). Se acepta como costo de arranque.

**Supuestos:**
- Las máquinas del equipo tienen Docker Desktop (o Docker Engine) y Node.js 24 LTS instalados.
- El repositorio `aurora-store` ya existe en GitHub y se trabaja contra `main`.
- `packages/ui` no está disponible al arrancar E1; `apps/web` y `apps/admin` usan Tailwind directamente hasta que E0 lo publique.

## Quién depende de este ítem

Todos los demás hitos del proyecto dependen de E1. Los primeros en necesitarlo:

| Hito | Qué necesita de E1 |
| --- | --- |
| E2 API — Cuentas y acceso | Monorepo andando, API base, Prisma, BullMQ, CI |
| E3 API — Catálogo y búsqueda | Monorepo andando, API base, Prisma, Meilisearch, CI |
| E2 WEB — Cuentas y acceso | Monorepo andando, `apps/web` arrancando, cliente tipado de la API, CI |
| E0 — Sistema de diseño | `packages/config` (Tailwind, ESLint, tsconfig) |
| E11 — Runtime local | `docker-compose.yml`, scripts, toda la estructura |

## Decisiones de la persona

| Fecha | Pregunta | Respuesta |
| --- | --- | --- |
| — | — | Ninguna; todos los datos necesarios estaban en la especificación del hito y en el roadmap. |
