# Handoff — E2 API: Cuentas y acceso

Este documento fija los contratos que el módulo de cuentas deja para el resto de la API y para el frontend. Cualquier módulo que necesite autenticar rutas o leer el cliente actual trabaja contra lo que aquí se describe.

## Estado de la implementación de perfil

Están implementadas las rutas autenticadas `GET /me`, `PATCH /me`, `POST /me/password`, `POST /me/email` y `DELETE /me`. El perfil y las modificaciones usan los esquemas compartidos de cuentas; los campos sensibles nunca se devuelven.

Toda operación sobre `/me` comprueba `isActive` antes de leer o modificar datos: una cuenta anonimizada responde `401 UNAUTHORIZED` aunque el `access_token` todavía no haya vencido, tanto en la repetición de `DELETE /me` como en `PATCH /me` posterior al borrado. Los logs de cambio de contraseña y borrado incluyen `correlationId`, igual que el resto del módulo.

El cambio de contraseña mantiene la sesión identificada por `sessionId` y revoca las demás sesiones de renovación. El cambio de email crea un `EMAIL_CHANGE` con vigencia `OTP_VERIFY_TTL_HOURS` (la misma que la verificación de registro) y el token se confirma con `POST /auth/verify-email`. El borrado se ejecuta en transacción: anonimiza los datos personales, desactiva la cuenta, elimina sus direcciones y preferencias, revoca todas las sesiones e invalida los tokens de un solo uso pendientes (verificación, cambio de email y recuperación). Además, `POST /auth/verify-email` responde `400 TOKEN_INVALID` si la cuenta del token no está activa, así un enlace emitido antes del borrado no puede reescribir el email de una cuenta anonimizada.

`POST /me/password` y `DELETE /me` responden `200` con `{ "message": "..." }`, igual que el resto de las rutas de cuentas (`Contraseña actualizada` y `Cuenta anonimizada`).

### Enlaces pendientes y sesiones al cambiar credenciales

La contraseña y el email son credenciales: cuando cambia una, los enlaces de recuperación (`PASSWORD_RESET`) y de cambio de email (`EMAIL_CHANGE`) que estaban pendientes dejan de servir y responden `400 TOKEN_EXPIRED`. Se invalidan en la misma transacción que el cambio.

| Operación | Enlaces pendientes | Sesiones |
|---|---|---|
| `POST /me/password` | Invalida `PASSWORD_RESET` y `EMAIL_CHANGE` | Revoca todas menos la actual |
| `POST /auth/reset-password` | Invalida `PASSWORD_RESET` y `EMAIL_CHANGE` | Revoca todas |
| `POST /auth/verify-email` con un `EMAIL_CHANGE` | Invalida `PASSWORD_RESET` y los otros `EMAIL_CHANGE` | Revoca todas |
| `DELETE /me` | Invalida todos | Revoca todas |

Para el frontend: después de confirmar un cambio de email, la renovación de sesión responde `401 TOKEN_EXPIRED` y hay que volver a iniciar sesión con el email nuevo. El `access_token` ya emitido sigue sirviendo hasta que vence (hasta 15 minutos).

### Límite de pedidos

`POST /me/password` y `POST /me/email` aceptan 5 pedidos por minuto por cliente; el sexto responde `429 TOO_MANY_REQUESTS`. Es el mismo límite que login y recuperación de contraseña.

### Borrado de cuenta

Además de los datos personales, `DELETE /me` anula `googleId`: si la persona vuelve a entrar con Google se crea una cuenta nueva. Las direcciones y preferencias de la cuenta se eliminan físicamente en la misma transacción.

El modelo de pedidos todavía no existe en esta base, por lo que la desvinculación de pedidos no está implementada ni puede verificarse aquí. El módulo de pedidos deberá integrar esa operación sin borrar los pedidos al anonimizar la cuenta y guardar una copia inmutable de la dirección de envío en `shippingAddress`, sin depender de una dirección de la cuenta.

## Estado de la implementación de cuentas

Están implementados registro, verificación, login, renovación, cierre de sesión, direcciones y preferencias del cliente. La documentación OpenAPI se genera en `/docs` al iniciar la API.

La sesión también implementa `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout` y `POST /auth/logout-all`. El login valida argon2id, aplica el bloqueo Redis `login:fail:<email>` durante 900 segundos y bloquea al sexto intento fallido. Los refresh tokens se guardan en PostgreSQL como SHA-256; la rotación invalida el token recibido y la reutilización invalida las renovaciones activas de la cuenta.
También están implementados `POST /auth/register`, `POST /auth/verify-email`, `POST /auth/verify-email/resend`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/logout-all`, OAuth con Google y recuperación de contraseña.

El JWT incluye `sessionId`, que identifica el token de renovación asociado y permite revocar la sesión actual aunque la cookie de renovación solo se envíe a `/auth/refresh`. La rotación conserva las filas revocadas para detectar reutilización y, si ocurre, revoca los tokens de toda la cuenta. `guestId` se almacena en Redis durante 90 días sin renovar el TTL en cada petición. La API habilita credenciales CORS para los orígenes configurados y `POST /auth/login` rechaza solicitudes de navegador cuyo `Origin` no esté permitido con `403 ORIGIN_NOT_ALLOWED`. La publicación de `account.logged_in` ocurre después de crear el token en PostgreSQL; un fallo de Redis en esa ventana requiere reconciliación y el inicio de sesión responde con error.

El registro normaliza el email, guarda la contraseña con argon2id y rechaza contraseñas comunes mediante zxcvbn. El token de verificación es un UUID v4: PostgreSQL conserva únicamente su SHA-256 y el trabajo BullMQ contiene el token en claro para el servicio de notificaciones. El consumo del token y la verificación de la cuenta se confirman juntos en una transacción. Su vigencia se configura con `OTP_VERIFY_TTL_HOURS` (24 horas en el ejemplo). Reenvío permite cinco solicitudes por IP en 60 segundos; registro usa `THROTTLE_REGISTER_LIMIT` y `THROTTLE_TTL`.

Los trabajos `account.registered` y `account.email_verification_requested` se publican en `accounts`, con `correlationId`; el segundo incluye `accountId`, `email` y `token`. Redis contiene temporalmente ese token, por lo que sus permisos y retención deben limitarse. La escritura en PostgreSQL y la publicación en Redis no forman una transacción distribuida: si Redis falla tras crear la cuenta, el registro responde con error y se puede solicitar un nuevo enlace con el reenvío. El evento de registro puede requerir reconciliación operativa en ese caso.

Los logs de registro, verificación y reenvío incluyen `accountId` y `correlationId`, sin el token ni el email. Si falla la publicación en Redis, se registra el identificador, la correlación, los eventos afectados y el tipo de error, y se devuelve un error al cliente. El mensaje original de la excepción se omite porque podría contener datos sensibles. La plataforma aún no expone `/metrics`; queda pendiente instrumentar `accounts_registered_total` cuando se incorpore ese endpoint.

Las pruebas de registro y verificación usan contenedores PostgreSQL y Redis reales: `pnpm --filter @aurora/api exec vitest run src/modules/accounts/auth/__tests__ --pool=threads`. La utilidad `isWeakPassword` queda disponible en `auth/password.ts` para recuperación y cambio de contraseña. Se agregaron los esquemas compartidos `VerifyEmailSchema`, `ResendVerificationSchema` y `AccountMessageSchema`, y la dependencia de contratos al paquete de API.

Para pedir otro enlace: `curl -X POST http://localhost:4000/auth/verify-email/resend -H "Content-Type: application/json" -d '{"email":"ana@ejemplo.com"}'`. Mientras no exista el consumidor de notificaciones, el token se consulta en el trabajo BullMQ y Mailpit no envía el correo.

## Rutas disponibles

Están implementadas las rutas de autenticación, perfil, direcciones (`/me/addresses`) y preferencias (`/me/preferences`) enumeradas a continuación.

El filtro compartido `apps/api/src/common/filters/all-exceptions.filter.ts` ahora conserva `code`, `message` y `details` de un `HttpException` cuyo cuerpo incluye un `code` de tipo string; los demás módulos pueden declarar así sus errores de dominio. El resto del tratamiento de errores no cambia: los errores 5xx mantienen el mensaje genérico.

El registro crea también la preferencia de newsletter y un token con vigencia `OTP_VERIFY_TTL_HOURS`. El reenvío para una cuenta inexistente devuelve el mismo mensaje genérico que para una cuenta pendiente. El token solo se guarda como SHA-256; su consumo y la verificación de la cuenta ocurren en una transacción.

Los trabajos de la cola `accounts` incluyen `event` y `correlationId` además de los campos indicados abajo. El registro confirma PostgreSQL antes de publicar en Redis: si falla la publicación, la cuenta puede quedar creada sin ambos eventos. Hay que reconciliar `account.registered`; el reenvío permite solicitar otro token. El token en el trabajo es sensible y debe protegerse y eliminarse según la política del consumidor.

Para probar estas rutas: `pnpm --filter @aurora/api test` ejecuta la integración con PostgreSQL en Testcontainers; requiere Docker. Las llamadas de ejemplo están más abajo. El envío de correo depende del módulo de notificaciones y todavía no está conectado.

### Autenticación

| Método | Ruta | Autenticación | Descripción |
| --- | --- | --- | --- |
| POST | `/auth/register` | No | Crea cuenta nueva |
| POST | `/auth/verify-email` | No (token) | Verifica email con token de un solo uso |
| POST | `/auth/verify-email/resend` | No | Reenvía el email de verificación |
| POST | `/auth/login` | No | Login con email/contraseña |
| POST | `/auth/refresh` | No (cookie) | Rota el refresh_token y emite nuevas cookies |
| POST | `/auth/logout` | Sí | Invalida el refresh_token actual |
| POST | `/auth/logout-all` | Sí | Invalida todos los refresh_token del cliente |
| GET | `/auth/google` | No | Inicia flujo OAuth Google |
| GET | `/auth/google/callback` | No | Callback OAuth Google |
| POST | `/auth/forgot-password` | No | Solicita recuperación de contraseña |
| POST | `/auth/reset-password` | No (token) | Establece nueva contraseña |

### Perfil y cuenta

| Método | Ruta | Autenticación | Descripción |
| --- | --- | --- | --- |
| GET | `/me` | Sí | Perfil del cliente autenticado |
| PATCH | `/me` | Sí | Actualiza nombre, apellido, DNI, teléfono, fecha de nacimiento |
| POST | `/me/password` | Sí | Cambia la contraseña (invalida las otras sesiones) |
| POST | `/me/email` | Sí | Solicita cambio de email |
| DELETE | `/me` | Sí | Anonimiza y desactiva la cuenta |
| GET | `/me/addresses` | Sí | Lista direcciones del cliente |
| POST | `/me/addresses` | Sí | Agrega dirección |
| PATCH | `/me/addresses/:id` | Sí | Actualiza dirección propia |
| DELETE | `/me/addresses/:id` | Sí | Borra dirección propia |
| GET | `/me/preferences` | Sí | Lee preferencias (newsletter, talle habitual) |
| PATCH | `/me/preferences` | Sí | Actualiza preferencias |

Las altas y cambios de dirección principal serializan las operaciones por cuenta en PostgreSQL, para mantener una sola dirección principal también ante solicitudes simultáneas. La consulta y modificación comprueban la propiedad de cada dirección; una dirección inexistente o ajena devuelve `404 NOT_FOUND`. Las preferencias aceptan los talles XS a XXL, calzado 36 a 46 y `null`.

## Sesión — cómo funciona

La API emite dos cookies en cada login exitoso:

| Cookie | TTL | Path |
| --- | --- | --- |
| `access_token` | 15 min | `/` |
| `refresh_token` | 30 días | `/auth/refresh` |

Ambas son `httpOnly`, `Secure`, `SameSite=Lax`. El cliente nunca accede al valor desde JavaScript.

El frontend debe hacer todas las llamadas con `credentials: 'include'` para que las cookies se adjunten automáticamente.

Cuando el `access_token` expira, el cliente llama a `POST /auth/refresh` para obtener un nuevo par de cookies sin que el usuario tenga que volver a loguearse.

Al cerrar sesión se revoca el token de renovación y se borran las cookies. Un `access_token` emitido previamente sigue siendo válido hasta su vencimiento, de hasta 15 minutos, porque el guard valida el JWT sin consultar la revocación de la sesión.

## Lo que exporta este módulo para otros módulos de la API

```ts
// import desde apps/api/src/modules/accounts
import { SessionGuard, CurrentClient, GuestIdParam } from '../accounts';
```

### `SessionGuard`

Guard de NestJS que valida el `access_token` de la cookie. Devuelve 401 si no hay cookie o si el token es inválido o está vencido.

```ts
@UseGuards(SessionGuard)
@Get('mis-pedidos')
getMisPedidos(@CurrentClient() client: ClientPayload) {
  // client.id, client.email, client.isEmailVerified
}
```

### `@CurrentClient()`

Decorador de parámetro que extrae el payload del JWT validado. Solo funciona dentro de una ruta protegida por `SessionGuard`.

```ts
interface ClientPayload {
  id: string;
  email: string;
  isEmailVerified: boolean;
  sessionId: string;
}
```

E6 API (checkout) usa `isEmailVerified` para bloquear compras de cuentas sin email confirmado.

### `GuestIdParam`

Decorador de parámetro que lee el `guestId` de la petición. El middleware crea uno cuando falta la cookie o no identifica una sesión activa y lo deja disponible en la misma petición, además de enviarlo en la respuesta. Devuelve `string | undefined` si se usa fuera de una ruta cubierta por el middleware.

```ts
@Get('carrito')
getCarrito(@GuestIdParam() guestId: string | undefined) {
  // usar guestId si no hay cliente autenticado
}
```

## Eventos emitidos

Todos los eventos van a la cola BullMQ `accounts`. E9 API escucha esta cola para enviar los emails transaccionales.

| Evento | Payload | Quién lo consume |
| --- | --- | --- |
| `account.registered` | `{ accountId }` | E9 API (email de bienvenida) |
| `account.email_verification_requested` | `{ accountId, email, token }` | E9 API (email con link de verificación) |
| `account.password_reset_requested` | `{ accountId, email, token }` | E9 API (email con link de recuperación) |
| `account.logged_in` | `{ accountId, guestId? }` | E5 API (unir carrito del invitado con el de la cuenta) |

El campo `token` en los eventos de email contiene el token en claro para que E9 API lo incluya en el link. E9 API es responsable de construir la URL completa del link.

## Contratos Zod en `packages/contracts`

```ts
import {
  RegisterSchema,
  LoginSchema,
  ProfileSchema,
  AddressSchema,
  PreferencesSchema,
  AccountErrorCodes,
} from '@aurora/contracts/accounts';
```

## Códigos de error estables

| Código | HTTP | Cuándo |
| --- | --- | --- |
| `EMAIL_TAKEN` | 409 | El email ya pertenece a otra cuenta |
| `INVALID_CREDENTIALS` | 401 | Email o contraseña incorrectos; también cuenta sin contraseña (OAuth) |
| `ACCOUNT_LOCKED` | 429 | Cuenta bloqueada por intentos fallidos (15 min) |
| `TOKEN_EXPIRED` | 400 / 401 | Token de verificación/recuperación vencido o ya usado; también refresh_token vencido |
| `TOKEN_INVALID` | 400 | Token no existe |
| `EMAIL_NOT_VERIFIED` | 403 | Intento de login con email no verificado |
| `EMAIL_ALREADY_VERIFIED` | 400 | Reenvío de verificación cuando el email ya está verificado |
| `WEAK_PASSWORD` | 422 | Contraseña menor a 8 caracteres o en lista de contraseñas filtradas |
| `TERMS_REQUIRED` | 422 | Registro sin `acceptTerms: true` |
| `VALIDATION_ERROR` | 422 | Campo con formato inválido; `details` incluye la lista de campos |
| `UNAUTHORIZED` | 401 | Ruta protegida sin sesión válida |
| `TOO_MANY_REQUESTS` | 429 | Demasiadas peticiones desde la misma IP en las rutas implementadas |
| `RATE_LIMIT_EXCEEDED` | 429 | Más de cinco solicitudes de recuperación por IP en 60 segundos |
| `OAUTH_STATE_INVALID` | 400 | Estado OAuth ausente o inválido |

Todos los errores usan el formato estándar de la plataforma:
```json
{
  "code": "EMAIL_TAKEN",
  "message": "El email ya está registrado",
  "correlationId": "uuid",
  "details": {}
}
```

## Cómo probar el módulo en local

OAuth requiere `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` y `FRONTEND_URL`. El inicio establece una cookie temporal de estado y el callback rechaza estados ausentes o inválidos; los errores del proveedor redirigen a la tienda con `?error=oauth_failed`. El correo recibido de Google debe estar verificado. Al vincular una cuenta previamente no verificada, se elimina su contraseña y se invalidan sus enlaces y sesiones anteriores en una transacción.

La recuperación publica `account.password_reset_requested` con el token en claro y `correlationId` en la cola `accounts`; PostgreSQL guarda solo su SHA-256. Su vigencia es `OTP_RESET_TTL_HOURS`. El consumo y la revocación de todos los refresh tokens se realizan en una transacción. La publicación en Redis no es atómica con PostgreSQL: ante una falla puede solicitarse otro enlace.

```sh
curl -X POST http://localhost:4000/auth/forgot-password -H "Content-Type: application/json" -d '{"email":"ana@ejemplo.com"}'
curl -X POST http://localhost:4000/auth/reset-password -H "Content-Type: application/json" -d '{"token":"TOKEN","newPassword":"Una-clave-nueva-segura-123"}'
```

### Requisitos previos

```sh
cp .env.example .env
# Completar JWT_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET en .env
docker compose up -d --wait
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm dev
```

### Registro → verificación → login

```sh
# 1. Registrar cuenta
curl -X POST http://localhost:4000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"firstName":"Ana","lastName":"López","email":"ana@ejemplo.com","password":"Aurora2024!","acceptTerms":true}'

# 2. Obtener el token del trabajo account.email_verification_requested en BullMQ.
# Mailpit recibirá el mensaje cuando exista el consumidor de notificaciones.

# 3. Verificar email (reemplazar TOKEN)
curl -X POST http://localhost:4000/auth/verify-email \
  -H "Content-Type: application/json" \
  -d '{"token":"TOKEN"}'

# 4. Login
curl -X POST http://localhost:4000/auth/login \
  -H "Content-Type: application/json" \
  -c cookies.txt \
  -d '{"email":"ana@ejemplo.com","password":"Aurora2024!"}'

# 5. Ver perfil (usa las cookies del paso anterior)
curl http://localhost:4000/me -b cookies.txt
```

### Renovar sesión

```sh
curl -X POST http://localhost:4000/auth/refresh -b cookies.txt -c cookies.txt
```

### Cerrar sesión

```sh
curl -X POST http://localhost:4000/auth/logout -b cookies.txt
```

## Logs y observabilidad

Los logs del módulo de cuentas son estructurados (JSON) con Pino. Campos relevantes:

- `correlationId`: identificador del pedido, coincide con el header `x-correlation-id` de la respuesta.
- `accountId`: presente en operaciones autenticadas.
- `event`: nombre del evento registrado.

El email **nunca aparece en claro** en los logs: se enmascara como `u***@dominio.tld`.

Para ver los logs en local:
```sh
docker compose logs --tail=100 api
```

## Notas para módulos consumidores

- E5 API (carrito): escuchar el evento `account.logged_in` con `guestId` para unir el carrito del invitado.
- E6 API (checkout): verificar `client.isEmailVerified` antes de permitir la confirmación de compra.
- E7, E8, E9 API: usar `SessionGuard` y `@CurrentClient()` sin re-implementar lógica de autenticación.
- E10 API (backoffice): extiende la misma base de sesión para usuarios internos; los detalles están en la especificación de E10.
- E2 WEB: el criterio de verificación por email se comprueba contra el link de verificación documentado aquí; Mailpit solo está disponible en local para E9 API y E11.
