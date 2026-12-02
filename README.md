# Aurora Store

Aurora Store es un monorepo para una tienda en línea y su backoffice, que se levanta completo en local. Incluye una API NestJS, dos aplicaciones Next.js, contratos Zod compartidos, Prisma con PostgreSQL y Redis con BullMQ.

Lo que ya está construido:

| Pieza | Qué hace | Acuerdo para quien la usa |
| --- | --- | --- |
| Plataforma base | API, tienda y backoffice vacíos, servicios de apoyo, contratos compartidos y verificación | [`docs/handoff/plataforma.md`](docs/handoff/plataforma.md) |
| Cuentas y acceso (API) | Registro, verificación de email, inicio de sesión (con contraseña o con Google), recuperación de contraseña, perfil, direcciones, preferencias y sesión de invitado | [`docs/handoff/accounts-api.md`](docs/handoff/accounts-api.md) |

Todavía no hay pantallas de negocio: la tienda y el backoffice muestran la página base. Los módulos nuevos se agregan siguiendo [`docs/handoff/plataforma.md`](docs/handoff/plataforma.md).

## Requisitos

| Programa | Versión exacta | Comprobación |
| --- | --- | --- |
| Git | 2.x | `git --version` |
| Docker con Compose | Docker 27 o posterior; Compose v2 | `docker --version` y `docker compose version` |
| Node.js | 24.0.0 | `node --version` |
| pnpm | 12.25.1 | `pnpm --version` |

pnpm se instala con npm, que viene con Node.js:

```sh
npm install --global pnpm@12.25.1
```

## Arranque rápido

Ejecutar desde la raíz del repositorio.

### Linux o macOS

```sh
git clone https://github.com/malbarracin/aurora-store.git
cd aurora-store
cp .env.example .env
docker compose up -d --wait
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
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

El único flujo requerido en una instalación nueva es: `.env` → Docker Compose → dependencias → migraciones → desarrollo. `.env.example` trae valores que funcionan en local sin cambiar nada.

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
| Mailpit (correos de prueba) | http://localhost:8025 |

### Verificación

```sh
curl --fail http://localhost:4000/health
curl --fail http://localhost:4000/docs
curl --fail http://localhost:7700/health
curl --fail http://localhost:9000/minio/health/live
curl --fail http://localhost:8025/api/v1/info
```

`/health` responde `200` con `{"status":"ok","db":"ok","redis":"ok"}` cuando PostgreSQL y Redis están disponibles. Si falta una dependencia, responde `503`.

## Cuentas y acceso

La API de cuentas funciona apenas termina el arranque rápido. Para comprobarla, registrá una cuenta (en Windows, desde Git Bash):

```sh
curl -X POST http://localhost:4000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"firstName":"Ana","lastName":"López","email":"ana@ejemplo.com","password":"Aurora-Tienda-2026!","acceptTerms":true}'
```

Responde `{"message":"Verificá tu email para activar la cuenta"}`. El recorrido completo, registro → verificación del email → inicio de sesión, está paso a paso en la [sección 5 de la guía de instalación](docs/instalacion.md#5-crear-una-cuenta-e-iniciar-sesión).

### Variables de entorno de cuentas

Están en `.env.example` con valores de ejemplo, y son obligatorias: si falta una, la API no arranca y el mensaje la nombra. Si tu `.env` es anterior a este módulo, copiá las que falten.

| Variable | Para qué | Qué hacer en local |
| --- | --- | --- |
| `JWT_SECRET` | Firma los tokens de sesión (32 caracteres o más) | Sirve el ejemplo; en otro entorno, una clave propia y secreta |
| `JWT_ACCESS_TTL_SECONDS`, `JWT_ACCESS_TTL` | Duración del token de acceso (900 segundos) | No cambiar; las dos iguales |
| `JWT_REFRESH_TTL_DAYS`, `JWT_REFRESH_TTL` | Duración de la sesión (30 días) | No cambiar; las dos iguales |
| `OTP_VERIFY_TTL_HOURS`, `OTP_RESET_TTL_HOURS` | Vigencia de los enlaces de verificación (24 h) y de recuperación (1 h) | No cambiar |
| `LOGIN_FAIL_MAX_ATTEMPTS`, `LOGIN_FAIL_MAX`, `LOGIN_FAIL_WINDOW_SECONDS` | Bloqueo por intentos fallidos: al sexto, por 900 segundos | No cambiar; las dos primeras iguales |
| `THROTTLE_REGISTER_LIMIT` | Registros permitidos por IP por minuto | No cambiar |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` | Inicio de sesión con Google | Credenciales propias solo para probar ese login |
| `FRONTEND_URL` | Adónde vuelve la persona después del login con Google | No cambiar |
| `COOKIE_DOMAIN` | Dominio de las cookies de sesión | Dejar vacío |

La explicación de cada una está en la [guía de instalación](docs/instalacion.md#variables-de-cuentas-y-acceso).

### Credenciales de Google para desarrollo

El login con Google es lo único que necesita valores propios. Se crean en https://console.cloud.google.com/ como un **ID de cliente de OAuth** de tipo **Aplicación web**, con `http://localhost:4000/auth/google/callback` como URI de redireccionamiento autorizado, y se copian a `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` del `.env` (nunca a un archivo versionado). El paso a paso está en la [sección 6 de la guía de instalación](docs/instalacion.md#6-inicio-de-sesión-con-google-opcional).

### Pruebas de integración

Corren contra PostgreSQL y Redis reales, en contenedores que las propias pruebas crean y borran. Solo necesitan Docker iniciado; no usan ni modifican los datos del `docker compose`.

```sh
pnpm --filter @aurora/api test
```

Solo las del módulo de cuentas:

```sh
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/accounts
```

### Límites conocidos

- Los correos todavía no se envían: los mandará el módulo de notificaciones. Mientras tanto, el token de cada enlace se lee de la cola, como muestra la guía de instalación.
- En desarrollo, el inicio de sesión hecho desde una página web responde `500`; con `curl` funciona. El detalle está en «Qué falta o queda para después» del [handoff de cuentas](docs/handoff/accounts-api.md#qué-falta-o-queda-para-después).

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
    src/modules/accounts/  cuentas y acceso
  web/       tienda Next.js
  admin/     backoffice Next.js
packages/
  config/    ESLint, Prettier, TypeScript y Tailwind compartidos
  contracts/ contratos Zod compartidos (cuentas en src/accounts/)
docs/
  instalacion.md  instalación paso a paso y problemas comunes
  operacion/      tareas de todos los días
  handoff/        acuerdos de cada módulo
  adr/            decisiones de arquitectura
  seguridad/      revisiones de seguridad
  calidad/        informes de calidad de código
scripts/     verificaciones y generación de OpenAPI
```

## Documentación

| Necesito… | Documento |
| --- | --- |
| Instalar y levantar el proyecto en Windows, macOS o Linux | [`docs/instalacion.md`](docs/instalacion.md) |
| Ver correos y logs, desbloquear una cuenta | [`docs/operacion/cuentas.md`](docs/operacion/cuentas.md) |
| Usar la sesión, las rutas o los eventos de cuentas desde otro módulo | [`docs/handoff/accounts-api.md`](docs/handoff/accounts-api.md) |
| Sumar un módulo nuevo | [`docs/handoff/plataforma.md`](docs/handoff/plataforma.md) |
