# Instalación y problemas comunes

Esta guía levanta el proyecto en tu computadora desde un clon limpio y termina con un inicio de sesión funcionando. Los valores del ejemplo están publicados solo en `.env.example`; no pongas secretos reales en Git.

## 1. Requisitos

| Programa | Versión exacta | Cómo comprobarlo |
| --- | --- | --- |
| Git | 2.x | `git --version` |
| Docker Engine o Docker Desktop | Compatible con Compose v2 | `docker --version` |
| Docker Compose | v2 | `docker compose version` |
| Node.js | 24.0.0 | `node --version` |
| pnpm | 12.25.1 | `pnpm --version` |
| curl | 7.79 o posterior | `curl --version` |

pnpm se instala con npm, que viene con Node.js:

```sh
npm install --global pnpm@12.25.1
```

No uses Corepack para esto: el que trae Node.js 24.0.0 no puede iniciar pnpm 12 y falla con `Cannot find module ... pnpm.cjs`.

Docker debe estar iniciado antes de crear los contenedores.

### Windows

Instala Docker Desktop con WSL 2 habilitado y Git for Windows. Después, en PowerShell:

```powershell
npm install --global pnpm@12.25.1
git --version
docker compose version
node --version
pnpm --version
```

Git for Windows trae Git Bash. Los ejemplos con `curl` de esta guía (sección 5) están escritos para Git Bash; en PowerShell las comillas de los cuerpos JSON funcionan distinto.

### macOS

Instala Docker Desktop y Git (Xcode Command Line Tools sirve). Después ejecuta los mismos comandos que arriba en Terminal.

### Linux

Instala Docker Engine, el plugin Compose v2 y Git con el gestor de paquetes de la distribución. Activa el servicio de Docker:

```sh
sudo systemctl enable --now docker
npm install --global pnpm@12.25.1
docker compose version
node --version
pnpm --version
```

Si `npm install --global` responde `EACCES`, Node.js está instalado para todo el sistema: repetí ese comando con `sudo`.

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

Para desarrollo local no hace falta cambiar nada: con la copia tal cual, el proyecto levanta y se puede registrar una cuenta e iniciar sesión. Lo único que necesita valores propios es el inicio de sesión con Google (sección 6).

Si ya tenías un `.env` de antes, comparalo con `.env.example`: la API no arranca si le falta una variable, y el mensaje de error la nombra.

### Variables de la plataforma

| Variable | Uso | Cambio local habitual |
| --- | --- | --- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Crea PostgreSQL | Cambiar las tres y `DATABASE_URL` juntas |
| `DATABASE_URL` | Conecta Prisma y la API | Debe coincidir con PostgreSQL |
| `REDIS_URL` | Colas BullMQ, salud, bloqueo de cuentas y sesiones de invitado | Normalmente no cambiar |
| `API_PORT` | Puerto HTTP de NestJS | Mantener `4000` salvo que libere otro puerto |
| `CORS_ORIGINS` | Orígenes permitidos, separados por coma; también son los únicos desde los que un navegador puede iniciar sesión | Agregar cada frontend |
| `THROTTLE_TTL`, `THROTTLE_LIMIT` | Límite general de pedidos por IP: ventana en segundos y máximo por ventana | Normalmente no cambiar |
| `LOG_LEVEL`, `LOG_PRETTY` | Nivel de los logs y si salen legibles (`true`) o en JSON (`false`) | `LOG_PRETTY=false` para filtrar logs |
| `MEILISEARCH_HOST`, `MEILISEARCH_API_KEY` | Meilisearch | Mantener para Compose local |
| `MINIO_*` | Object storage | Mantener para Compose local |
| `SMTP_HOST`, `SMTP_PORT` | Servidor de correo; en local es Mailpit | Mantener para Compose local |
| `NEXT_PUBLIC_API_URL` | API consumida por las webs | Mantener `http://localhost:4000` |

### Variables de cuentas y acceso

Todas son obligatorias: si falta una o tiene un valor inválido, la API no arranca.

| Variable | Uso | Valor de ejemplo | Cambio local habitual |
| --- | --- | --- | --- |
| `JWT_SECRET` | Clave con la que se firman los tokens de sesión. Mínimo 32 caracteres | Texto de ejemplo | En local sirve el ejemplo. En cualquier otro entorno, una clave propia y secreta |
| `JWT_ACCESS_TTL_SECONDS` y `JWT_ACCESS_TTL` | Cuánto dura el token de acceso, en segundos | `900` (15 minutos) | No cambiar. Las dos tienen que tener el mismo valor |
| `JWT_REFRESH_TTL_DAYS` y `JWT_REFRESH_TTL` | Cuánto dura la sesión sin volver a iniciarla, en días | `30` | No cambiar. Las dos tienen que tener el mismo valor |
| `OTP_VERIFY_TTL_HOURS` | Horas de vigencia del enlace de verificación de email | `24` | No cambiar |
| `OTP_RESET_TTL_HOURS` | Horas de vigencia del enlace para recuperar la contraseña | `1` | No cambiar |
| `LOGIN_FAIL_MAX_ATTEMPTS` y `LOGIN_FAIL_MAX` | Intento fallido en el que se bloquea la cuenta | `6` | No cambiar. Las dos tienen que tener el mismo valor |
| `LOGIN_FAIL_WINDOW_SECONDS` | Segundos que dura el bloqueo | `900` (15 minutos) | No cambiar |
| `THROTTLE_REGISTER_LIMIT` | Registros permitidos por IP en cada ventana de `THROTTLE_TTL` segundos | `10` | No cambiar |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Credenciales del inicio de sesión con Google | Valores de ejemplo que no funcionan contra Google | Cargar las propias solo si vas a probar el login con Google (sección 6) |
| `GOOGLE_CALLBACK_URL` | Dirección de la API a la que vuelve Google | `http://localhost:4000/auth/google/callback` | Tiene que ser la misma que se carga en Google |
| `FRONTEND_URL` | Adónde se manda a la persona después del login con Google | `http://localhost:3000` | No cambiar |
| `COOKIE_DOMAIN` | Dominio de las cookies de sesión. Vacío usa el dominio de la API | Vacío | Dejar vacío en local |

Si dos variables que tienen que coincidir quedan distintas, la API no arranca y responde `Invalid environment: ...: Must match the corresponding existing setting`.

## 3. Levantar

```sh
docker compose up -d --wait
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

- `docker compose up -d --wait` termina cuando PostgreSQL, Redis, Meilisearch, MinIO y Mailpit están sanos.
- `pnpm db:migrate` crea las tablas, incluidas las de cuentas (`Account`, `RefreshToken`, `OneTimeToken`, `Address` y `Preference`). La primera vez lista las migraciones aplicadas (`The following migration(s) have been applied`); las siguientes responde `Already in sync`.
- `pnpm dev` queda corriendo. La API está lista cuando aparece `Nest application successfully started`.

`pnpm dev` inicia:

- API: http://localhost:4000
- Tienda: http://localhost:3000
- Backoffice: http://localhost:3001

Para detener las aplicaciones, pulsa `Ctrl+C`. Para detener los servicios sin borrar datos:

```sh
docker compose down
```

Para reiniciar desde cero (borra la base, las colas y los correos):

```sh
docker compose down -v
rm -f .env
cp .env.example .env
docker compose up -d --wait
pnpm db:migrate
pnpm db:seed
pnpm dev
```

En Windows PowerShell, reemplaza `rm -f .env` por `Remove-Item .env -ErrorAction SilentlyContinue` y `cp` por `Copy-Item`.

## 4. Verificar

Con `pnpm dev` corriendo, desde otra terminal:

```sh
curl --fail http://localhost:4000/health
curl --fail http://localhost:4000/docs
curl --fail http://localhost:7700/health
curl --fail http://localhost:9000/minio/health/live
curl --fail http://localhost:8025/api/v1/info
```

Resultados esperados:

- `/health`: `{"status":"ok","db":"ok","redis":"ok"}`.
- `/docs`: página Swagger. Las rutas de cuentas están bajo la etiqueta `accounts`.
- Meilisearch: objeto con estado `available`.
- MinIO: `200` sin contenido.
- Mailpit: información JSON del servicio.

Para correr las pruebas y compilar:

```sh
pnpm test
pnpm build
```

Las pruebas generan salida verde y la compilación termina sin errores. Las pruebas de la API necesitan Docker iniciado: crean sus propios contenedores de PostgreSQL y Redis y los borran al terminar, sin tocar los datos locales.

## 5. Crear una cuenta e iniciar sesión

Este recorrido comprueba el módulo de cuentas de punta a punta. Corré los comandos desde la raíz del repositorio, en una terminal `sh` o `bash` (en Windows, Git Bash), con `pnpm dev` corriendo en otra.

**Paso 1 — Registrar la cuenta**

```sh
curl -X POST http://localhost:4000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"firstName":"Ana","lastName":"López","email":"ana@ejemplo.com","password":"Aurora-Tienda-2026!","acceptTerms":true}'
```

Responde:

```json
{"message":"Verificá tu email para activar la cuenta"}
```

**Paso 2 — Conseguir el token de verificación**

El correo con el enlace lo va a mandar el módulo de notificaciones, que todavía no existe. Mientras tanto el token se lee de la cola donde quedó esperando:

```sh
docker compose exec redis sh -c 'for k in $(redis-cli --scan --pattern bull:accounts:[0-9]*); do redis-cli --raw hget $k data; done'
```

Responde un renglón por trabajo. Copiá el valor de `token` del que dice `account.email_verification_requested`:

```json
{"event":"account.email_verification_requested","accountId":"cmx6584nz0000pjrv22z8l19g","email":"ana@ejemplo.com","token":"2e32c9ca-8325-4aa8-b1fe-8448ee510feb","correlationId":"dcbdf25b-0671-4624-b050-9590b10a6815"}
{"event":"account.registered","accountId":"cmx6584nz0000pjrv22z8l19g","correlationId":"dcbdf25b-0671-4624-b050-9590b10a6815"}
```

**Paso 3 — Verificar el email**

Reemplazá `TOKEN` por el valor copiado:

```sh
curl -X POST http://localhost:4000/auth/verify-email \
  -H "Content-Type: application/json" \
  -d '{"token":"TOKEN"}'
```

Responde:

```json
{"message":"Email verificado"}
```

**Paso 4 — Iniciar sesión**

```sh
curl -X POST http://localhost:4000/auth/login \
  -H "Content-Type: application/json" \
  -c cookies.txt \
  -d '{"email":"ana@ejemplo.com","password":"Aurora-Tienda-2026!"}'
```

Responde el perfil y guarda las cookies de sesión en `cookies.txt`:

```json
{"id":"cmx6584nz0000pjrv22z8l19g","firstName":"Ana","lastName":"López","email":"ana@ejemplo.com","isEmailVerified":true,"createdAt":"2026-12-02T13:10:01.631Z"}
```

**Paso 5 — Usar la sesión**

```sh
curl http://localhost:4000/me -b cookies.txt
```

Responde el mismo perfil. Sin `-b cookies.txt` responde `401` con `"code":"UNAUTHORIZED"`.

`cookies.txt` guarda una sesión: borralo al terminar y no lo subas al repositorio.

El resto de las rutas, con un ejemplo de cada una, está en [`docs/handoff/accounts-api.md`](handoff/accounts-api.md). Cómo ver correos y logs, y cómo desbloquear una cuenta, en [`docs/operacion/cuentas.md`](operacion/cuentas.md).

## 6. Inicio de sesión con Google (opcional)

Solo hace falta si vas a probar el login con Google. Sin este paso todo lo demás funciona.

1. Entrá a https://console.cloud.google.com/ con una cuenta de Google y creá un proyecto (o elegí uno).
2. En **APIs y servicios → Pantalla de consentimiento de OAuth**, configurá la aplicación como **Externa** y agregá tu propia cuenta de Google como usuario de prueba.
3. En **APIs y servicios → Credenciales → Crear credenciales → ID de cliente de OAuth**, elegí el tipo **Aplicación web**.
4. En **URIs de redireccionamiento autorizados** agregá exactamente `http://localhost:4000/auth/google/callback`.
5. Copiá el ID de cliente y el secreto que muestra Google a tu `.env`, en `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. No los pongas en `.env.example` ni en ningún archivo versionado.
6. Reiniciá `pnpm dev` y abrí http://localhost:4000/auth/google en el navegador. Después de elegir la cuenta, Google vuelve a la API y la API te manda a la tienda (`FRONTEND_URL`) con la sesión iniciada.

Si la tienda se abre con `?error=oauth_failed`, las credenciales o la dirección de vuelta no coinciden con las cargadas en Google.

Los nombres de los menús son los de la consola de Google en castellano y pueden cambiar; este paso no se pudo probar de punta a punta porque necesita una cuenta de Google propia.

## 7. Problemas comunes

| Síntoma | Cómo darse cuenta | Cómo resolverlo |
| --- | --- | --- |
| Puerto ocupado | `docker compose up` indica bind de `5432`, `6379`, `3000` o `3001` | Detén el proceso que usa el puerto o usa otro proyecto en Compose con un override temporal; no cambies puertos compartidos en el `.env` sin actualizar Compose |
| Docker no arranca | `docker info` falla | Inicia Docker Desktop o el servicio Docker y repite |
| Compose dice que falta una variable | El mensaje nombra `POSTGRES_USER`, `REDIS_URL`, etc. | Ejecuta `cp .env.example .env` o `Copy-Item .env.example .env` |
| pnpm pide una versión distinta | `pnpm --version` no devuelve `12.25.1` | Ejecuta `npm install --global pnpm@12.25.1` |
| pnpm falla con `Cannot find module ... pnpm.cjs` | pnpm se activó con Corepack | Ejecuta `corepack disable` y `npm install --global pnpm@12.25.1` |
| Prisma no genera o migra | El mensaje menciona `DATABASE_URL` o PostgreSQL | Confirma `docker compose ps`, que los contenedores estén sanos y que `.env` coincida |
| Health falla | `/health` devuelve `503` | Comprueba `docker compose ps` y los logs con `docker compose logs postgres redis` |
| La API no arranca y dice `Invalid environment` | El mensaje nombra variables como `JWT_SECRET` o `GOOGLE_CLIENT_ID` | Tu `.env` es anterior al módulo de cuentas o le falta una variable: copiá las que faltan desde `.env.example` |
| La API inicia pero `/docs` falla | El proceso mostró un error de configuración | Revisa `API_PORT`, `CORS_ORIGINS`, `DATABASE_URL` y `REDIS_URL` |
| La API falla con `Cannot find module '@aurora/contracts/...'` | Se levantó solo la API, sin compilar los contratos | Levantá con `pnpm dev` desde la raíz, que compila los contratos antes |
| El paso 2 de la sección 5 no muestra nada | La cola está vacía | Repetí el registro con otro email o pedí otro enlace con `POST /auth/verify-email/resend` |
| El login responde `EMAIL_NOT_VERIFIED`, `ACCOUNT_LOCKED` o `TOKEN_EXPIRED` | El `code` de la respuesta | Ver los problemas comunes de [`docs/operacion/cuentas.md`](operacion/cuentas.md) |
| `pnpm install --frozen-lockfile` rechaza el lockfile | pnpm informa `MINIMUM_RELEASE_AGE_VIOLATION` | No instales paquetes recién publicados; usa las versiones fijadas y reconstruye el entorno limpio |
| Este equipo ya usa 3000 o 3001 | `curl http://localhost:3000` devuelve otro proyecto | Comprueba el contenido con `curl -I http://127.0.0.1:3000`; para probar Aurora usa un contenedor o detén el proceso ajeno |
