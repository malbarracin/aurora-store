# Instalación y problemas comunes

Esta guía levanta el proyecto localmente desde un clon limpio. Los valores del ejemplo están publicados solo en `.env.example`; no pongas secretos reales en Git.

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

Si tu usuario no puede usar Docker sin `sudo`, sigue la configuración oficial de Docker para el grupo `docker`. No agregues reglas de puerto ni servicios a este repositorio para evitarlo.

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

Para desarrollo local no hace falta cambiar `.env.example`. Las variables importantes son:

| Variable | Uso | Cambio local habitual |
| --- | --- | --- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Crea PostgreSQL | Cambiar las tres y `DATABASE_URL` juntas |
| `DATABASE_URL` | Conecta Prisma y la API | Debe coincidir con PostgreSQL |
| `REDIS_URL` | BullMQ y salud | Normalmente no cambiar |
| `API_PORT` | Puerto HTTP de NestJS | Mantener `4000` salvo que libere otro puerto |
| `CORS_ORIGINS` | Orígenes permitidos | Agregar cada frontend separado por coma |
| `MEILISEARCH_HOST`, `MEILISEARCH_API_KEY` | Meilisearch | Mantener para Compose local |
| `MINIO_*` | Object storage | Mantener para Compose local |
| `NEXT_PUBLIC_API_URL` | API consumida por las webs | Mantener `http://localhost:4000` |

## 3. Levantar

```sh
docker compose up -d --wait
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

`pnpm dev` inicia:

- API: http://localhost:4000
- Tienda: http://localhost:3000
- Backoffice: http://localhost:3001

Para detener las aplicaciones, pulsa `Ctrl+C`. Para detener los servicios sin borrar datos:

```sh
docker compose down
```

Para reiniciar desde cero:

```sh
docker compose down -v
rm -f .env
cp .env.example .env
docker compose up -d --wait
pnpm db:migrate
pnpm db:seed
pnpm dev
```

En Windows PowerShell, reemplaza `rm -f .env` por `Remove-Item .env -ErrorAction SilentlyContinue`.

## 4. Verificar

```sh
curl --fail http://localhost:4000/health
curl --fail http://localhost:4000/docs
curl --fail http://localhost:7700/health
curl --fail http://localhost:9000/minio/health/live
curl --fail http://localhost:8025/api/v1/info
pnpm test
pnpm build
```

Resultados esperados:

- `/health`: `200` con estado `ok`.
- `/docs`: página Swagger.
- Meilisearch: objeto con estado `available`.
- MinIO: `200`.
- Mailpit: información JSON del servicio.
- Las pruebas generan salida verde y la compilación termina sin errores.

## 5. Problemas comunes

| Síntoma | Cómo darse cuenta | Cómo resolverlo |
| --- | --- | --- |
| Puerto ocupado | `docker compose up` indica bind de `5432`, `6379`, `3000` o `3001` | Detén el proceso que usa el puerto o usa otro proyecto en Compose con un override temporal; no cambies puertos compartidos en el `.env` sin actualizar Compose |
| Docker no arranca | `docker info` falla | Inicia Docker Desktop o el servicio Docker y repite |
| Compose dice que falta una variable | El mensaje nombra `POSTGRES_USER`, `REDIS_URL`, etc. | Ejecuta `cp .env.example .env` o `Copy-Item .env.example .env` |
| pnpm pide una versión distinta | `pnpm --version` no devuelve `12.25.1` | Ejecuta `corepack enable` y `corepack prepare pnpm@12.25.1 --activate` |
| Prisma no genera o migra | El mensaje menciona `DATABASE_URL` o PostgreSQL | Confirma `docker compose ps`, que los contenedores estén sanos y que `.env` coincida |
| Health falla | `/health` devuelve `503` | Comprueba `docker compose ps` y los logs con `docker compose logs postgres redis` |
| La API inicia pero `/docs` falla | El proceso mostró un error de configuración | Revisa `API_PORT`, `CORS_ORIGINS`, `DATABASE_URL` y `REDIS_URL` |
| `pnpm install --frozen-lockfile` rechaza el lockfile | pnpm informa `MINIMUM_RELEASE_AGE_VIOLATION` | No instales paquetes recién publicados; usa las versiones fijadas y reconstruye el entorno limpio |
| Este equipo ya usa 3000 o 3001 | `curl http://localhost:3000` devuelve otro proyecto | Comprueba el contenido con `curl -I http://127.0.0.1:3000`; para probar Aurora usa un contenedor o detén el proceso ajeno |
