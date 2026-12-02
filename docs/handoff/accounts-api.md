# Handoff — E2 API: Cuentas y acceso

Este documento es el acuerdo entre el módulo de cuentas y el resto del proyecto: qué rutas publica, qué cookies emite, qué exporta para otros módulos de la API, qué eventos manda a la cola y cómo se prueba. Quien necesite autenticar una ruta, leer el cliente actual o reaccionar a un registro o un login trabaja contra lo que está escrito acá.

- Código: `apps/api/src/modules/accounts/`
- Contratos compartidos (Zod): `packages/contracts/src/accounts/`
- OpenAPI: http://localhost:4000/docs con la API levantada, y versionada en [`apps/api/openapi.json`](../../apps/api/openapi.json)
- Instalación paso a paso: [`docs/instalacion.md`](../instalacion.md)
- Tareas de todos los días (ver correos, logs, desbloquear una cuenta): [`docs/operacion/cuentas.md`](../operacion/cuentas.md)

## Qué expone

### Rutas de autenticación

| Método | Ruta | Sesión | Para qué | Respuesta correcta |
| --- | --- | --- | --- | --- |
| POST | `/auth/register` | No | Crea la cuenta y pide la verificación del email | `201` `{ message }` |
| POST | `/auth/verify-email` | No (token) | Confirma el email del registro o un cambio de email | `200` `{ message }` |
| POST | `/auth/verify-email/resend` | No | Pide otro enlace de verificación | `200` `{ message }` |
| POST | `/auth/login` | No | Inicia sesión y emite las cookies | `200` perfil |
| POST | `/auth/refresh` | Cookie `refresh_token` | Rota el token de renovación y emite cookies nuevas | `200` `{ message }` |
| POST | `/auth/logout` | Sí | Cierra la sesión actual | `200` `{ message }` |
| POST | `/auth/logout-all` | Sí | Cierra todas las sesiones de la cuenta | `200` `{ message }` |
| GET | `/auth/google` | No | Redirige a Google para iniciar sesión | `302` |
| GET | `/auth/google/callback` | No | Vuelta de Google: emite las cookies y redirige a la tienda | `302` |
| POST | `/auth/forgot-password` | No | Pide el enlace de recuperación | `200` `{ message }` |
| POST | `/auth/reset-password` | No (token) | Define la contraseña nueva | `200` `{ message }` |

### Rutas de la cuenta (todas piden sesión)

| Método | Ruta | Para qué | Respuesta correcta |
| --- | --- | --- | --- |
| GET | `/me` | Perfil del cliente | `200` perfil |
| PATCH | `/me` | Cambia nombre, apellido, DNI, teléfono o fecha de nacimiento | `200` perfil |
| POST | `/me/password` | Cambia la contraseña y cierra las otras sesiones | `200` `{ message }` |
| POST | `/me/email` | Pide el cambio de email (se confirma con `/auth/verify-email`) | `200` `{ message }` |
| DELETE | `/me` | Anonimiza y desactiva la cuenta | `200` `{ message }` |
| GET | `/me/addresses` | Lista las direcciones | `200` lista |
| POST | `/me/addresses` | Agrega una dirección | `201` dirección |
| PATCH | `/me/addresses/:id` | Cambia una dirección propia | `200` dirección |
| DELETE | `/me/addresses/:id` | Borra una dirección propia | `200` `{ message }` |
| GET | `/me/preferences` | Lee las preferencias | `200` preferencias |
| PATCH | `/me/preferences` | Cambia las preferencias | `200` preferencias |

### Datos de cada pedido

Los esquemas están en `packages/contracts/src/accounts/index.ts` y son la fuente de verdad. Resumen:

| Ruta | Cuerpo |
| --- | --- |
| `POST /auth/register` | `firstName`, `lastName` (1 a 60 caracteres), `email`, `password` (8 o más), `acceptTerms: true`, `newsletter` (opcional, `false` por defecto) |
| `POST /auth/verify-email` | `token` |
| `POST /auth/verify-email/resend` | `email` |
| `POST /auth/login` | `email`, `password` |
| `POST /auth/forgot-password` | `email` |
| `POST /auth/reset-password` | `token`, `newPassword` (8 o más) |
| `PATCH /me` | Todos opcionales: `firstName`, `lastName`, `dni` (7 u 8 dígitos), `phone` (formato internacional, por ejemplo `+5491155550000`), `birthDate` (`AAAA-MM-DD`, entre 13 y 99 años) |
| `POST /me/password` | `currentPassword`, `newPassword` (8 o más) |
| `POST /me/email` | `newEmail` |
| `POST /me/addresses` | `street`, `number`, `city`, `province`, `postalCode` (4 dígitos); opcionales: `label`, `floor`, `apartment`, `country` (2 letras mayúsculas, `AR` por defecto), `isDefault` (`false` por defecto) |
| `PATCH /me/addresses/:id` | Los mismos campos, todos opcionales |
| `PATCH /me/preferences` | Opcionales: `newsletter` (booleano), `defaultSize` (`XS` a `XXL`, `36` a `46` o `null`) |

El email se guarda en minúsculas y sin espacios alrededor. Una contraseña de menos de 8 caracteres o que figura en la lista de contraseñas comunes se rechaza con `WEAK_PASSWORD`.

Respuestas:

- **Perfil** (`/auth/login`, `GET /me`, `PATCH /me`): `id`, `firstName`, `lastName`, `email`, `isEmailVerified`, `createdAt`, y `dni`, `phone`, `birthDate` solo si están cargados. Nunca se devuelve la contraseña ni ningún otro dato sensible.
- **Dirección**: los campos del alta más `id`, `createdAt` y `updatedAt`.
- **Preferencias**: `{ "newsletter": false, "defaultSize": null }`.
- **Mensaje**: `{ "message": "..." }`.

### Reglas que conviene conocer

- **Verificación antes del login.** Una cuenta con el email sin verificar no puede iniciar sesión: responde `403 EMAIL_NOT_VERIFIED`.
- **Bloqueo por intentos.** Cinco contraseñas incorrectas seguidas responden `401 INVALID_CREDENTIALS`; desde el sexto intento la cuenta responde `429 ACCOUNT_LOCKED` durante 15 minutos, aunque la contraseña sea la correcta. El contador vive en Redis en la clave `login:fail:<email>` y se borra solo al vencer, o cuando el login sale bien.
- **Enlaces de un solo uso.** El de verificación dura `OTP_VERIFY_TTL_HOURS` (24 horas) y el de recuperación `OTP_RESET_TTL_HOURS` (1 hora). Usado o vencido responde `400 TOKEN_EXPIRED`; uno que no existe, `400 TOKEN_INVALID`. En la base solo se guarda el SHA-256 del token.
- **Respuestas que no delatan cuentas.** `/auth/forgot-password` y `/auth/verify-email/resend` responden el mismo mensaje exista o no la cuenta.
- **Rotación de la renovación.** Cada `/auth/refresh` invalida el token recibido y entrega uno nuevo. Si llega un token ya rotado (posible robo de sesión), se cierran todas las sesiones de la cuenta. Un token ausente, vencido o reutilizado responde `401 TOKEN_EXPIRED` y borra las cookies.
- **Cambiar una credencial invalida lo pendiente:**

  | Operación | Enlaces pendientes | Sesiones |
  | --- | --- | --- |
  | `POST /me/password` | Invalida recuperación y cambio de email | Cierra todas menos la actual |
  | `POST /auth/reset-password` | Invalida recuperación y cambio de email | Cierra todas |
  | `POST /auth/verify-email` con un cambio de email | Invalida recuperación y los otros cambios de email | Cierra todas |
  | `DELETE /me` | Invalida todos | Cierra todas |

- **Cierre de sesión y token de acceso.** Cerrar una sesión revoca la renovación y borra las cookies, pero un `access_token` ya emitido sigue sirviendo hasta que vence (15 minutos como máximo), porque el guard valida la firma sin consultar la base. Por eso, después de confirmar un cambio de email, el frontend tiene que pedir un login nuevo cuando `/auth/refresh` responda `401`.
- **Cuenta borrada.** `DELETE /me` anonimiza los datos personales, desactiva la cuenta, borra sus direcciones y preferencias y desvincula Google (si la persona vuelve a entrar con Google se crea una cuenta nueva). Toda ruta de `/me` responde `401 UNAUTHORIZED` para una cuenta desactivada aunque su `access_token` no haya vencido.
- **Dirección principal.** Hay una sola por cuenta: marcar otra como `isDefault: true` desmarca la anterior, también ante pedidos simultáneos. Una dirección inexistente o de otra cuenta responde `404 NOT_FOUND`.
- **Login con Google.** El email que informa Google tiene que estar verificado. Si ya existe una cuenta con ese email, se vincula; si esa cuenta todavía no había verificado el email, además se le quita la contraseña y se invalidan sus enlaces y sesiones anteriores. Un error en la vuelta de Google redirige a `FRONTEND_URL?error=oauth_failed`.
- **Origen del login.** `POST /auth/login` solo acepta pedidos de navegador cuyo encabezado `Origin` esté en `CORS_ORIGINS`. Ver «Qué falta o queda para después»: hoy este control tiene un defecto en desarrollo.

### Límites de pedidos

| Ruta | Límite por IP | Al superarlo |
| --- | --- | --- |
| Todas | `THROTTLE_LIMIT` por `THROTTLE_TTL` segundos (100 por minuto) | `429 TOO_MANY_REQUESTS` |
| `POST /auth/register` | `THROTTLE_REGISTER_LIMIT` por `THROTTLE_TTL` segundos (10 por minuto) | `429 TOO_MANY_REQUESTS` |
| `POST /auth/verify-email/resend`, `POST /me/password`, `POST /me/email` | 5 por minuto | `429 TOO_MANY_REQUESTS` |
| `POST /auth/forgot-password` | 5 por minuto | `429 RATE_LIMIT_EXCEEDED` |

## Sesión y cookies

| Cookie | Qué lleva | Duración | Path |
| --- | --- | --- | --- |
| `access_token` | JWT firmado (HS256) con los datos del cliente | 15 minutos | `/` |
| `refresh_token` | Token opaco de renovación | 30 días | `/auth/refresh` |
| `guestId` | Identificador de invitado (UUID v4) | 90 días | `/` |
| `google_oauth_state` | Estado temporal del login con Google | 10 minutos | `/auth/google/callback` |

Todas son `httpOnly`, `Secure` y `SameSite=Lax`: el código JavaScript de la página no puede leerlas. Si `COOKIE_DOMAIN` tiene un valor, se emiten para ese dominio; vacío, para el dominio de la API.

**Frontend:** cada pedido a la API va con `credentials: 'include'` para que el navegador mande las cookies. No se usa el encabezado `Authorization`.

```ts
await fetch(`${process.env.NEXT_PUBLIC_API_URL}/me`, { credentials: 'include' });
```

Cuando una ruta responde `401`, el frontend llama a `POST /auth/refresh` y repite el pedido; si la renovación también responde `401`, hay que volver a iniciar sesión.

En local, Chrome, Edge y Firefox aceptan cookies `Secure` en `http://localhost`. `curl` (7.79 o posterior) también.

### Contenido del JWT

```json
{ "sub": "<id de la cuenta>", "email": "ana@ejemplo.com", "isEmailVerified": true, "sessionId": "<uuid>", "iat": 0, "exp": 0 }
```

`sessionId` identifica la sesión de renovación asociada: permite cerrar solo la sesión actual.

### Sesión de invitado

Un middleware cubre todas las rutas de la API: si el pedido no trae una cookie `guestId` válida y vigente, crea un identificador, lo guarda en Redis (`guest:<id>`, 90 días, sin renovar el plazo en cada pedido) y lo manda en la respuesta. El identificador ya está disponible en ese mismo pedido.

## Qué exporta para otros módulos de la API

```ts
import { AccountsModule, SessionGuard, CurrentClient, GuestIdParam } from '../accounts';
import type { ClientPayload } from '../accounts';
```

El módulo que use `SessionGuard` tiene que importar `AccountsModule` en su `imports`.

### `SessionGuard`

Valida el `access_token` de la cookie. Sin cookie, o con un token inválido o vencido, responde `401 UNAUTHORIZED`.

```ts
@Controller('orders')
@UseGuards(SessionGuard)
export class OrdersController {
  @Get()
  list(@CurrentClient() client: ClientPayload) {
    return this.orders.listFor(client.id);
  }
}
```

El guard no consulta la base: si una operación no puede ejecutarse con una cuenta desactivada, el módulo tiene que comprobar `isActive` por su cuenta, como hacen las rutas de `/me`.

### `@CurrentClient()`

Entrega los datos del cliente tomados del JWT. Solo funciona en una ruta protegida por `SessionGuard`.

```ts
interface ClientPayload {
  id: string;              // id de la cuenta
  email: string;
  isEmailVerified: boolean;
  sessionId: string;
}
```

Los datos son los del momento en que se emitió el token: pueden tener hasta 15 minutos de atraso.

### `@GuestIdParam()`

Entrega el identificador de invitado del pedido (`string`). Funciona en cualquier ruta, con o sin sesión.

```ts
@Get('cart')
getCart(@GuestIdParam() guestId: string | undefined) {
  // usar guestId cuando no hay cliente autenticado
}
```

### Contratos Zod

```ts
import { RegisterSchema, LoginSchema, ProfileSchema, AddressSchema, PreferencesSchema, AccountErrorCodes } from '@aurora/contracts/accounts';
import type { ProfileDto, AddressDto } from '@aurora/contracts/accounts';
```

También están `VerifyEmailSchema`, `ResendVerificationSchema`, `ForgotPasswordSchema`, `ResetPasswordSchema`, `UpdateProfileSchema`, `ChangePasswordSchema`, `ChangeEmailSchema`, `CreateAddressSchema`, `UpdateAddressSchema`, `UpdatePreferencesSchema`, `AccountMessageSchema`, `SessionClientSchema` y `GuestIdSchema`, cada uno con su tipo.

### Errores de dominio en el filtro compartido

El filtro `apps/api/src/common/filters/all-exceptions.filter.ts` conserva `code`, `message` y `details` de un `HttpException` cuyo cuerpo trae un `code` de texto. Cualquier módulo puede declarar así sus errores:

```ts
throw new HttpException({ code: 'EMAIL_TAKEN', message: 'El email ya está registrado' }, 409);
```

Los errores 5xx siguen saliendo con el mensaje genérico.

## Códigos de error

Todos los errores tienen la misma forma. `details` solo aparece en `VALIDATION_ERROR` y es una lista con un elemento por campo. `correlationId` coincide con el encabezado `x-correlation-id` de la respuesta y con el de los logs.

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Datos inválidos",
  "details": [{ "field": "email", "message": "Invalid email address" }],
  "correlationId": "55d0c82b-629f-4f84-8799-7598d1f093e9"
}
```

| Código | HTTP | Cuándo |
| --- | --- | --- |
| `EMAIL_TAKEN` | 409 | El email ya pertenece a otra cuenta (registro, cambio de email o su confirmación) |
| `INVALID_CREDENTIALS` | 401 | Email o contraseña incorrectos; cuenta sin contraseña (creada con Google) o desactivada; contraseña actual incorrecta en `/me/password` |
| `ACCOUNT_LOCKED` | 429 | Sexto intento fallido de login y los siguientes, por 15 minutos |
| `EMAIL_NOT_VERIFIED` | 403 | Login con el email sin verificar |
| `EMAIL_ALREADY_VERIFIED` | 400 | Reenvío de verificación para un email ya verificado |
| `TOKEN_INVALID` | 400 | El token de verificación o recuperación no existe, o la cuenta fue desactivada |
| `TOKEN_EXPIRED` | 400 | Token de verificación o recuperación vencido o ya usado |
| `TOKEN_EXPIRED` | 401 | `/auth/refresh` sin token, o con uno vencido, revocado o reutilizado |
| `WEAK_PASSWORD` | 422 | Contraseña de menos de 8 caracteres o demasiado común |
| `TERMS_REQUIRED` | 422 | Registro sin `acceptTerms: true` |
| `VALIDATION_ERROR` | 422 | Algún campo con formato inválido |
| `UNAUTHORIZED` | 401 | Ruta protegida sin sesión válida, o cuenta desactivada |
| `NOT_FOUND` | 404 | La dirección no existe o es de otra cuenta |
| `ORIGIN_NOT_ALLOWED` | 403 | Login desde un origen que no está en `CORS_ORIGINS` |
| `OAUTH_STATE_INVALID` | 400 | Vuelta de Google sin el estado esperado |
| `RATE_LIMIT_EXCEEDED` | 429 | Más de 5 pedidos de recuperación por minuto |
| `TOO_MANY_REQUESTS` | 429 | Se superó otro límite de pedidos |

`AccountErrorCodes` (en `@aurora/contracts/accounts`) reúne los códigos propios del módulo. `ORIGIN_NOT_ALLOWED`, `OAUTH_STATE_INVALID` y `TOO_MANY_REQUESTS` no están en esa constante.

## Eventos

Todos van a la cola BullMQ `accounts` (Redis), con 3 intentos y espera exponencial desde 1 segundo. El nombre del trabajo es el nombre del evento, y el contenido repite ese nombre en `event` y lleva `correlationId`.

| Evento | Cuándo | Contenido | Quién lo consume |
| --- | --- | --- | --- |
| `account.registered` | Cuenta nueva, por registro o por Google | `{ event, accountId, correlationId }` | E9 API: email de bienvenida |
| `account.email_verification_requested` | Registro, reenvío y pedido de cambio de email | `{ event, accountId, email, token, correlationId }` | E9 API: email con el enlace de verificación |
| `account.password_reset_requested` | Pedido de recuperación de una cuenta activa | `{ event, accountId, email, token, correlationId }` | E9 API: email con el enlace de recuperación |
| `account.logged_in` | Login correcto, con contraseña o con Google | `{ event, accountId, guestId?, correlationId }` | E5 API: unir el carrito del invitado con el de la cuenta |

Ejemplo real de un trabajo:

```json
{"event":"account.email_verification_requested","accountId":"cmx6584nz0000pjrv22z8l19g","email":"ana@ejemplo.com","token":"2e32c9ca-8325-4aa8-b1fe-8448ee510feb","correlationId":"dcbdf25b-0671-4624-b050-9590b10a6815"}
```

Para quien consume:

- `token` va en claro para que E9 API arme el enlace; la URL completa la define E9 API. El token se manda a `POST /auth/verify-email` o a `POST /auth/reset-password` según el evento.
- En un cambio de email, `email` es la dirección **nueva**, que es adonde hay que escribir.
- El token es un dato sensible: no hay que registrarlo en logs, y el consumidor tiene que borrar los trabajos ya procesados.
- La base y la cola no se confirman juntas. Si Redis falla después de guardar la cuenta, el registro responde con error y la cuenta queda creada sin sus eventos: la persona puede pedir otro enlace con el reenvío, pero `account.registered` no se vuelve a publicar solo.

## Cómo se prueba

### Pruebas automáticas

Necesitan Docker iniciado: levantan PostgreSQL y Redis reales en contenedores descartables, no usan los del `docker compose`.

```sh
pnpm --filter @aurora/api test
```

Solo el módulo de cuentas:

```sh
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/accounts
```

`pnpm verify` corre lint, tipos y todas las pruebas del proyecto.

### A mano, con la API levantada

Primero levantá el proyecto como indica [`docs/instalacion.md`](../instalacion.md). Los ejemplos son para una terminal `sh` o `bash`; en Windows usá Git Bash, que viene con Git for Windows.

Mientras no exista el módulo de notificaciones (E9 API), nadie manda los correos: el token de cada enlace se lee de la cola con este comando, que muestra el contenido de todos los trabajos pendientes.

```sh
docker compose exec redis sh -c 'for k in $(redis-cli --scan --pattern bull:accounts:[0-9]*); do redis-cli --raw hget $k data; done'
```

**Registro → verificación → login**

```sh
# 1. Registrar. Responde 201 {"message":"Verificá tu email para activar la cuenta"}
curl -X POST http://localhost:4000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"firstName":"Ana","lastName":"López","email":"ana@ejemplo.com","password":"Aurora-Tienda-2026!","acceptTerms":true}'

# 2. Leer el token: es el campo "token" del trabajo account.email_verification_requested
docker compose exec redis sh -c 'for k in $(redis-cli --scan --pattern bull:accounts:[0-9]*); do redis-cli --raw hget $k data; done'

# 3. Verificar el email (reemplazar TOKEN). Responde 200 {"message":"Email verificado"}
curl -X POST http://localhost:4000/auth/verify-email \
  -H "Content-Type: application/json" \
  -d '{"token":"TOKEN"}'

# 4. Iniciar sesión. Responde 200 con el perfil y guarda las cookies en cookies.txt
curl -X POST http://localhost:4000/auth/login \
  -H "Content-Type: application/json" \
  -c cookies.txt \
  -d '{"email":"ana@ejemplo.com","password":"Aurora-Tienda-2026!"}'

# 5. Ver el perfil con esas cookies. Responde 200 con el perfil
curl http://localhost:4000/me -b cookies.txt
```

Repetir el paso 3 con el mismo token responde `400 TOKEN_EXPIRED`.

**Sesión**

```sh
# Pedir otro enlace de verificación (solo para una cuenta sin verificar)
curl -X POST http://localhost:4000/auth/verify-email/resend \
  -H "Content-Type: application/json" -d '{"email":"ana@ejemplo.com"}'

# Renovar la sesión. Responde 200 {"message":"Sesión renovada"} y actualiza cookies.txt
curl -X POST http://localhost:4000/auth/refresh -b cookies.txt -c cookies.txt

# Cerrar la sesión actual. Responde 200 {"message":"Sesión cerrada"}
curl -X POST http://localhost:4000/auth/logout -b cookies.txt -c cookies.txt

# Cerrar todas las sesiones. Responde 200 {"message":"Todas las sesiones cerradas"}
curl -X POST http://localhost:4000/auth/logout-all -b cookies.txt -c cookies.txt
```

**Recuperar la contraseña**

```sh
# Responde 200 {"message":"Si la dirección es válida, recibirás un email"}
curl -X POST http://localhost:4000/auth/forgot-password \
  -H "Content-Type: application/json" -d '{"email":"ana@ejemplo.com"}'

# El token está en el trabajo account.password_reset_requested. Responde 200 {"message":"Contraseña actualizada"}
curl -X POST http://localhost:4000/auth/reset-password \
  -H "Content-Type: application/json" \
  -d '{"token":"TOKEN","newPassword":"Clave-Recuperada-2027!"}'
```

**Login con Google**

Se prueba en el navegador, con credenciales propias de Google en `.env` (ver [`docs/instalacion.md`](../instalacion.md)): abrir http://localhost:4000/auth/google. Sin navegador se puede comprobar la redirección:

```sh
# Responde 302 con Location: https://accounts.google.com/o/oauth2/v2/auth?...
curl -s -o /dev/null -D - http://localhost:4000/auth/google
```

**Perfil** (con sesión iniciada)

```sh
curl -X PATCH http://localhost:4000/me -b cookies.txt \
  -H "Content-Type: application/json" \
  -d '{"phone":"+5491155550000","dni":"30123456","birthDate":"1990-05-17"}'

# Responde 200 {"message":"Contraseña actualizada"}; las otras sesiones quedan cerradas
curl -X POST http://localhost:4000/me/password -b cookies.txt \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"Aurora-Tienda-2026!","newPassword":"Otra-Clave-Larga-2027!"}'

# Responde 200 {"message":"Verificá el nuevo email para confirmar el cambio"}
# El cambio se confirma mandando a /auth/verify-email el token del trabajo account.email_verification_requested
curl -X POST http://localhost:4000/me/email -b cookies.txt \
  -H "Content-Type: application/json" -d '{"newEmail":"ana.nueva@ejemplo.com"}'

# Responde 200 {"message":"Cuenta anonimizada"}. No se puede deshacer
curl -X DELETE http://localhost:4000/me -b cookies.txt
```

**Direcciones y preferencias** (con sesión iniciada)

```sh
# Responde 201 con la dirección; el "id" de la respuesta se usa en los dos pedidos siguientes
curl -X POST http://localhost:4000/me/addresses -b cookies.txt \
  -H "Content-Type: application/json" \
  -d '{"label":"Casa","street":"Av. Corrientes","number":"1234","city":"Buenos Aires","province":"CABA","postalCode":"1043","isDefault":true}'

curl http://localhost:4000/me/addresses -b cookies.txt

curl -X PATCH http://localhost:4000/me/addresses/ID -b cookies.txt \
  -H "Content-Type: application/json" -d '{"floor":"3","apartment":"B"}'

# Responde 200 {"message":"Dirección eliminada"}
curl -X DELETE http://localhost:4000/me/addresses/ID -b cookies.txt

# Responde 200 {"newsletter":false,"defaultSize":null}
curl http://localhost:4000/me/preferences -b cookies.txt

# Responde 200 {"newsletter":true,"defaultSize":"M"}
curl -X PATCH http://localhost:4000/me/preferences -b cookies.txt \
  -H "Content-Type: application/json" -d '{"newsletter":true,"defaultSize":"M"}'
```

## Variables nuevas

Todas son obligatorias: si falta una, la API no arranca y el mensaje la nombra. Los valores de ejemplo están en `.env.example` y la explicación de cada una en [`docs/instalacion.md`](../instalacion.md).

| Variable | Para qué |
| --- | --- |
| `JWT_SECRET` | Clave con la que se firma el `access_token` (32 caracteres o más) |
| `JWT_ACCESS_TTL_SECONDS`, `JWT_ACCESS_TTL` | Duración del `access_token` en segundos; las dos con el mismo valor |
| `JWT_REFRESH_TTL_DAYS`, `JWT_REFRESH_TTL` | Duración del `refresh_token` en días; las dos con el mismo valor |
| `OTP_VERIFY_TTL_HOURS` | Horas de vigencia del enlace de verificación y del de cambio de email |
| `OTP_RESET_TTL_HOURS` | Horas de vigencia del enlace de recuperación |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` | Credenciales y dirección de vuelta del login con Google |
| `FRONTEND_URL` | Adónde se redirige después del login con Google |
| `LOGIN_FAIL_MAX_ATTEMPTS`, `LOGIN_FAIL_MAX` | Intento fallido en el que se bloquea la cuenta; las dos con el mismo valor |
| `LOGIN_FAIL_WINDOW_SECONDS` | Segundos que dura el bloqueo |
| `THROTTLE_REGISTER_LIMIT` | Registros permitidos por IP en cada ventana de `THROTTLE_TTL` segundos |
| `COOKIE_DOMAIN` | Dominio de las cookies; vacío usa el de la API |

## Dónde están los criterios de la fuente

| Criterio | Dónde se comprueba |
| --- | --- |
| Todas las rutas están en la OpenAPI con pedido, respuesta y errores | `apps/api/openapi.json` y http://localhost:4000/docs |
| Registro → verificación → login contra PostgreSQL real | `auth/__tests__/register.spec.ts`, `verify-email.spec.ts`, `login.spec.ts`, `session-flow.spec.ts` y `accounts.integration.test.ts` |
| Seis intentos fallidos devuelven `ACCOUNT_LOCKED` por 15 minutos | `auth/__tests__/login.spec.ts` |
| Los enlaces de verificación y recuperación no sirven dos veces ni vencidos | `auth/__tests__/verify-email.spec.ts`, `forgot-password.spec.ts`, `password-reset-token.test.ts` |
| Cambiar la contraseña invalida las renovaciones de las otras sesiones | `me/__tests__/` |
| Renovación con rotación y detección de reutilización | `auth/__tests__/refresh.spec.ts` |
| Sesión de invitado por cookie | `auth/__tests__/guest.spec.ts` |
| Login con Google | `auth/__tests__/oauth.spec.ts` |
| Direcciones y preferencias | `addresses/__tests__/addresses.spec.ts`, `preferences/__tests__/preferences.spec.ts` |
| Límites de pedidos | `auth/__tests__/rate-limit.spec.ts`, `forgot-password-rate.spec.ts` |

Las rutas de esta tabla son relativas a `apps/api/src/modules/accounts/`. Las decisiones de diseño están en `docs/adr/0005` a `0007` y la revisión de seguridad en `docs/seguridad/accounts.md`.

## Qué falta o queda para después

- **Defecto conocido: login desde el navegador en desarrollo.** Con la API levantada con `pnpm dev`, `POST /auth/login` responde `500 INTERNAL_SERVER_ERROR` a todo pedido que traiga el encabezado `Origin`, esté o no permitido; es decir, a todo login hecho desde una página web. Sin `Origin` (por ejemplo con `curl`) funciona bien. Se reproduce con:

  ```sh
  curl -X POST http://localhost:4000/auth/login -H "Origin: http://localhost:3000" \
    -H "Content-Type: application/json" -d '{"email":"ana@ejemplo.com","password":"x"}'
  ```

  El control de origen está en `apps/api/src/modules/accounts/auth/guards/origin.guard.ts`. Hay que corregirlo antes de que E2 WEB conecte la pantalla de login.
- **Envío de correos.** Este módulo solo publica los eventos; los correos los manda E9 API. Hasta entonces Mailpit no recibe nada y los tokens se leen de la cola.
- **Pedidos al borrar la cuenta.** El modelo de pedidos todavía no existe. Cuando exista, anonimizar una cuenta no tiene que borrar sus pedidos, y cada pedido tiene que guardar una copia propia de la dirección de envío (`shippingAddress`), porque las direcciones de la cuenta se borran.
- **Reconciliación de eventos.** Si Redis falla entre guardar en la base y publicar, el evento se pierde (ver «Eventos»). No hay un proceso que lo vuelva a publicar.
- **Métricas.** La plataforma todavía no expone `/metrics`; queda pendiente contar las cuentas registradas (`accounts_registered_total`).
- **Fuera de este módulo:** las pantallas (E2 WEB), el login con Apple o Facebook y los usuarios internos del backoffice (E10 API, sobre esta misma base de sesión).

### Notas para los módulos que siguen

- **E5 API (carrito):** escuchar `account.logged_in` y usar `guestId` para unir el carrito del invitado; leer el invitado con `@GuestIdParam()`.
- **E6 API (checkout):** comprobar `client.isEmailVerified` antes de confirmar una compra.
- **E7, E8 y E9 API:** usar `SessionGuard` y `@CurrentClient()`; no volver a implementar la autenticación.
- **E9 API (notificaciones):** consumir la cola `accounts` y armar los enlaces con el `token` de cada evento.
- **E10 API (backoffice):** extiende esta base de sesión para los usuarios internos.
- **E2 WEB:** todos los pedidos con `credentials: 'include'`; renovar con `/auth/refresh` ante un `401`.
