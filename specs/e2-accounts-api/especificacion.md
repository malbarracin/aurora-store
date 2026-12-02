# E2 API — Cuentas y acceso — Especificación técnica

Requerimientos: `requerimientos.md`.

---

## Alcance

**Incluye:**
- Módulo NestJS `AccountsModule` en `apps/api/src/modules/accounts/`.
- Rutas de autenticación: registro, verificación de email, login, logout, logout-all, refresh, OAuth Google, forgot-password, reset-password.
- Rutas de perfil: GET/PATCH /me, POST /me/password, POST /me/email, DELETE /me.
- Rutas de direcciones: CRUD en /me/addresses.
- Rutas de preferencias: GET/PATCH /me/preferences.
- Sesión de invitado por cookie (`guestId` en Redis).
- Contrato exportado: `SessionGuard`, `@CurrentClient()`, `GuestIdParam`.
- Esquemas Zod en `packages/contracts/src/accounts/`.
- Migraciones Prisma para las cuatro entidades nuevas.
- Eventos BullMQ: `account.registered`, `account.email_verification_requested`, `account.password_reset_requested`, `account.logged_in`.
- Handoff en `docs/handoff/accounts-api.md`.

**No incluye:**
- Pantallas e interacción de usuario (E2 WEB).
- Login con Apple o Facebook.
- Usuarios internos del backoffice (E10 API).
- Envío de emails (E9 API escucha los eventos).
- Unión del carrito del invitado con el de la cuenta (E5 API).

---

## Contratos

### Autenticación — rutas públicas

| Método | Ruta | Pedido | Respuesta | Errores | Permiso |
| --- | --- | --- | --- | --- | --- |
| POST | `/auth/register` | `RegisterDto` | 201 `{ message: string }` | 409 `EMAIL_TAKEN`, 422 `WEAK_PASSWORD`, 422 `TERMS_REQUIRED`, 422 `VALIDATION_ERROR` | Pública |
| POST | `/auth/verify-email` | `{ token: string }` | 200 `{ message: string }` | 400 `TOKEN_EXPIRED`, 400 `TOKEN_INVALID` | Pública |
| POST | `/auth/verify-email/resend` | `{ email: string }` | 200 `{ message: string }` | 400 `EMAIL_ALREADY_VERIFIED` | Pública |
| POST | `/auth/login` | `LoginDto` | 200 `ProfileDto` + cookies | 401 `INVALID_CREDENTIALS`, 403 `EMAIL_NOT_VERIFIED`, 429 `ACCOUNT_LOCKED` | Pública |
| POST | `/auth/refresh` | — (cookie `refresh_token`) | 200 `{ ok: true }` + cookies rotadas | 401 `TOKEN_EXPIRED` | Pública (cookie) |
| POST | `/auth/logout` | — | 200 | 401 `UNAUTHORIZED` | Autenticado |
| POST | `/auth/logout-all` | — | 200 | 401 `UNAUTHORIZED` | Autenticado |
| GET | `/auth/google` | — | 302 → Google | — | Pública |
| GET | `/auth/google/callback` | Código OAuth (`code`, `state`) | 302 → tienda o error | 302 con `?error=` | Pública |
| POST | `/auth/forgot-password` | `{ email: string }` | 200 `{ message: string }` | 429 `RATE_LIMIT_EXCEEDED` | Pública |
| POST | `/auth/reset-password` | `ResetPasswordDto` | 200 `{ message: string }` | 400 `TOKEN_EXPIRED`, 422 `WEAK_PASSWORD` | Pública |

### Perfil

| Método | Ruta | Pedido | Respuesta | Errores | Permiso |
| --- | --- | --- | --- | --- | --- |
| GET | `/me` | — | 200 `ProfileDto` | 401 `UNAUTHORIZED` | Autenticado |
| PATCH | `/me` | `UpdateProfileDto` | 200 `ProfileDto` | 401 `UNAUTHORIZED`, 422 `VALIDATION_ERROR` | Autenticado |
| POST | `/me/password` | `ChangePasswordDto` | 200 | 401 `INVALID_CREDENTIALS`, 401 `UNAUTHORIZED`, 422 `WEAK_PASSWORD` | Autenticado |
| POST | `/me/email` | `{ newEmail: string }` | 200 `{ message: string }` | 401 `UNAUTHORIZED`, 409 `EMAIL_TAKEN` | Autenticado |
| DELETE | `/me` | — | 200 | 401 `UNAUTHORIZED` | Autenticado |

### Direcciones

| Método | Ruta | Pedido | Respuesta | Errores | Permiso |
| --- | --- | --- | --- | --- | --- |
| GET | `/me/addresses` | — | 200 `AddressDto[]` | 401 `UNAUTHORIZED` | Autenticado |
| POST | `/me/addresses` | `CreateAddressDto` | 201 `AddressDto` | 401 `UNAUTHORIZED`, 422 `VALIDATION_ERROR` | Autenticado |
| PATCH | `/me/addresses/:id` | `UpdateAddressDto` | 200 `AddressDto` | 401 `UNAUTHORIZED`, 404 (no existe o no es del cliente) | Autenticado + propietario |
| DELETE | `/me/addresses/:id` | — | 200 | 401 `UNAUTHORIZED`, 404 (no existe o no es del cliente) | Autenticado + propietario |

### Preferencias

| Método | Ruta | Pedido | Respuesta | Errores | Permiso |
| --- | --- | --- | --- | --- | --- |
| GET | `/me/preferences` | — | 200 `PreferencesDto` | 401 `UNAUTHORIZED` | Autenticado |
| PATCH | `/me/preferences` | `UpdatePreferencesDto` | 200 `PreferencesDto` | 401 `UNAUTHORIZED` | Autenticado |

### Esquemas de los DTOs principales

```ts
// packages/contracts/src/accounts/index.ts

RegisterDto {
  firstName: string        // 1–60 chars
  lastName: string         // 1–60 chars
  email: string            // email válido, normalizado a minúsculas
  password: string         // mín 8 chars, no en lista filtrada
  acceptTerms: true        // literal true
  newsletter?: boolean     // defecto false
}

LoginDto {
  email: string
  password: string
}

ProfileDto {
  id: string
  firstName: string
  lastName: string
  email: string
  isEmailVerified: boolean
  dni?: string
  phone?: string
  birthDate?: string       // YYYY-MM-DD
  createdAt: string        // ISO 8601
}

UpdateProfileDto {         // todos opcionales
  firstName?: string
  lastName?: string
  dni?: string
  phone?: string
  birthDate?: string
}

ChangePasswordDto {
  currentPassword: string
  newPassword: string
}

ResetPasswordDto {
  token: string
  newPassword: string
}

AddressDto {
  id: string
  label?: string
  street: string
  number: string
  floor?: string
  apartment?: string
  city: string
  province: string
  postalCode: string       // 4 dígitos
  country: string          // ISO 3166-1 alpha-2, defecto "AR"
  isDefault: boolean
  createdAt: string
  updatedAt: string
}

CreateAddressDto {         // igual a AddressDto sin id/timestamps
  label?: string
  street: string
  number: string
  floor?: string
  apartment?: string
  city: string
  province: string
  postalCode: string
  country?: string
  isDefault?: boolean
}

UpdateAddressDto {         // todos opcionales
  label?: string
  street?: string
  number?: string
  floor?: string
  apartment?: string
  city?: string
  province?: string
  postalCode?: string
  country?: string
  isDefault?: boolean
}

PreferencesDto {
  newsletter: boolean
  defaultSize: string | null
}

UpdatePreferencesDto {
  newsletter?: boolean
  defaultSize?: string | null   // XS | S | M | L | XL | XXL | 36–46 | null
}
```

### Cookies emitidas

| Cookie | Valor | `maxAge` | Atributos | `Path` |
| --- | --- | --- | --- | --- |
| `access_token` | JWT firmado (HS256) | 15 min | `httpOnly`, `Secure`, `SameSite=Lax` | `/` |
| `refresh_token` | UUID v4 aleatorio | 30 días | `httpOnly`, `Secure`, `SameSite=Lax` | `/auth/refresh` |
| `guestId` | UUID v4 | 90 días | `httpOnly`, `Secure`, `SameSite=Lax` | `/` |

### Payload del JWT de acceso

```json
{
  "sub": "<account.id>",
  "email": "<account.email>",
  "isEmailVerified": true,
  "iat": 1234567890,
  "exp": 1234568790
}
```

### Eventos emitidos (BullMQ, cola `accounts`)

```ts
{ event: 'account.registered',                  accountId: string }
{ event: 'account.email_verification_requested', accountId: string, email: string, token: string }
{ event: 'account.password_reset_requested',     accountId: string, email: string, token: string }
{ event: 'account.logged_in',                    accountId: string, guestId?: string }
```

---

## Datos

### Entidades Prisma

```prisma
model Account {
  id               String    @id @default(cuid())
  firstName        String    @db.VarChar(60)
  lastName         String    @db.VarChar(60)
  email            String    @unique
  passwordHash     String?
  isEmailVerified  Boolean   @default(false)
  googleId         String?   @unique
  acceptedTermsAt  DateTime
  dni              String?   @db.VarChar(8)
  phone            String?   @db.VarChar(20)
  birthDate        DateTime?
  isActive         Boolean   @default(true)
  createdAt        DateTime  @default(now())
  updatedAt        DateTime  @updatedAt

  refreshTokens    RefreshToken[]
  oneTimeTokens    OneTimeToken[]
  addresses        Address[]
  preference       Preference?
}

model RefreshToken {
  id         String    @id @default(cuid())
  accountId  String
  tokenHash  String    @unique
  expiresAt  DateTime
  revokedAt  DateTime?
  userAgent  String?
  createdAt  DateTime  @default(now())

  account    Account   @relation(fields: [accountId], references: [id], onDelete: Cascade)

  @@index([accountId])
  @@index([tokenHash])
}

model OneTimeToken {
  id         String    @id @default(cuid())
  accountId  String
  tokenHash  String    @unique
  type       OneTimeTokenType
  newEmail   String?
  expiresAt  DateTime
  usedAt     DateTime?
  createdAt  DateTime  @default(now())

  account    Account   @relation(fields: [accountId], references: [id], onDelete: Cascade)

  @@index([accountId])
  @@index([tokenHash])
}

enum OneTimeTokenType {
  EMAIL_VERIFICATION
  PASSWORD_RESET
  EMAIL_CHANGE
}

model Address {
  id         String   @id @default(cuid())
  accountId  String
  label      String?  @db.VarChar(60)
  street     String   @db.VarChar(120)
  number     String   @db.VarChar(10)
  floor      String?  @db.VarChar(10)
  apartment  String?  @db.VarChar(10)
  city       String   @db.VarChar(60)
  province   String   @db.VarChar(60)
  postalCode String   @db.VarChar(4)
  country    String   @default("AR") @db.VarChar(2)
  isDefault  Boolean  @default(false)
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt

  account    Account  @relation(fields: [accountId], references: [id], onDelete: Cascade)

  @@index([accountId])
}

model Preference {
  accountId    String   @id
  newsletter   Boolean  @default(false)
  defaultSize  String?  @db.VarChar(10)

  account      Account  @relation(fields: [accountId], references: [id], onDelete: Cascade)
}
```

### Migración

```sh
pnpm db:migrate --name accounts
```

El SQL generado debe incluir: tablas `Account`, `RefreshToken`, `OneTimeToken`, `Address`, `Preference`, enum `OneTimeTokenType`, y los índices listados en el schema.

### Variables de entorno nuevas

| Variable | Descripción | Ejemplo |
| --- | --- | --- |
| `JWT_SECRET` | Secreto para firmar el access_token (HS256) | `una-clave-de-al-menos-32-caracteres` |
| `JWT_ACCESS_TTL_SECONDS` | Duración del access_token en segundos | `900` (15 min) |
| `JWT_REFRESH_TTL_DAYS` | Duración del refresh_token en días | `30` |
| `OTP_VERIFY_TTL_HOURS` | Vigencia del token de verificación de email | `24` |
| `OTP_RESET_TTL_HOURS` | Vigencia del token de recuperación | `1` |
| `GOOGLE_CLIENT_ID` | OAuth2 client_id de Google | `123…apps.googleusercontent.com` |
| `GOOGLE_CLIENT_SECRET` | OAuth2 client_secret de Google | `GOCSPX-…` |
| `GOOGLE_CALLBACK_URL` | URL de callback OAuth | `http://localhost:4000/auth/google/callback` |
| `FRONTEND_URL` | URL de la tienda (redirección post-OAuth) | `http://localhost:3000` |
| `LOGIN_FAIL_WINDOW_SECONDS` | Ventana de intentos fallidos | `900` (15 min) |
| `LOGIN_FAIL_MAX` | Intentos fallidos antes del bloqueo | `5` |
| `THROTTLE_REGISTER_LIMIT` | Registros por IP en la ventana TTL | `10` |
| `COOKIE_DOMAIN` | Dominio para las cookies (vacío = dominio actual) | `` |

---

## Estructura de archivos

```
apps/api/src/modules/accounts/
  accounts.module.ts          — registra controladores, servicios, BullMQ, Passport
  auth/
    auth.controller.ts        — rutas /auth/*
    auth.service.ts           — lógica de registro, login, logout, OAuth, tokens
    strategies/
      jwt.strategy.ts         — extrae access_token de cookie, valida JWT
      google.strategy.ts      — passport-google-oauth20
    guards/
      session.guard.ts        — JwtAuthGuard exportado (re-exportado en index)
      optional-session.guard.ts — no falla si no hay token (para rutas mixtas)
  me/
    me.controller.ts          — rutas /me/*
    me.service.ts             — lógica de perfil, cambio de contraseña/email, borrado
  addresses/
    addresses.controller.ts
    addresses.service.ts
  preferences/
    preferences.controller.ts
    preferences.service.ts
  guest/
    guest.middleware.ts       — crea/lee cookie guestId en Redis
  decorators/
    current-client.decorator.ts — @CurrentClient()
    guest-id.decorator.ts       — GuestIdParam
  dto/
    register.dto.ts
    login.dto.ts
    update-profile.dto.ts
    change-password.dto.ts
    reset-password.dto.ts
    create-address.dto.ts
    update-address.dto.ts
    update-preferences.dto.ts
  events/
    accounts.events.ts        — constantes de nombres de evento + tipos de payload
  index.ts                    — re-exporta SessionGuard, CurrentClient, GuestIdParam

packages/contracts/src/accounts/
  index.ts                    — esquemas Zod: RegisterSchema, LoginSchema, ProfileSchema,
                                AddressSchema, PreferencesSchema, AccountErrorCodes
```

---

## Decisiones

- **ADR-0005:** Tokens de sesión en cookies `httpOnly` — ver `docs/adr/0005-auth-tokens-httponly-cookies.md`
- **ADR-0006:** Rotación del `refresh_token` con detección de reutilización — ver `docs/adr/0006-refresh-token-rotation-reuse-detection.md`
- **ADR-0007:** Tokens de un solo uso almacenados como hash SHA-256 — ver `docs/adr/0007-otp-hash-storage.md`

### Bloqueo de cuenta por intentos fallidos

El contador de intentos fallidos se guarda en Redis con clave `login:fail:<email_normalizado>` y TTL de 15 minutos. Se elige Redis en lugar de una columna en `Account` porque el TTL se gestiona solo, no requiere migración, y no introduce escrituras en la tabla caliente de cuentas en cada intento fallido.

La clave expira automáticamente al cabo de 15 minutos: ese es el mecanismo de desbloqueo (RN-4). No hay columna `lockedUntil` en `Account`.

### Verificación de contraseñas débiles

Se usa la lista integrada con el paquete `@zxcvbn-ts/core` o una lista estática (mín. top-10000 de Have I Been Pwned). La comparación es case-insensitive. Esta validación ocurre en el servicio, no solo en el DTO, para que aplique también a `reset-password` y `change-password`.

### Argon2id

Paquete `argon2` (node-argon2). Parámetros: `type: argon2id`, `memoryCost: 65536` (64 MB), `timeCost: 3`, `parallelism: 4`. El tiempo de hash debe mantenerse por debajo de 300 ms en el entorno de producción previsto; ajustar `memoryCost` si excede.

### OAuth Google

Se usa `passport-google-oauth20` con `@nestjs/passport`. El callback crea la cuenta si no existe (email verificado automáticamente) o inicia sesión si ya existe. El `state` generado con `crypto.randomBytes(16)` se valida en el callback para prevenir CSRF.

### Rate limiting diferenciado

La plataforma ya tiene un `ThrottlerGuard` global (100 req / 60 s por IP). Las rutas de autenticación tienen límites propios más restrictivos usando el decorador `@Throttle()` de `@nestjs/throttler`:

| Ruta | Límite | Ventana |
| --- | --- | --- |
| `POST /auth/register` | `THROTTLE_REGISTER_LIMIT` (defecto 10) | `THROTTLE_TTL` (defecto 60 s) |
| `POST /auth/forgot-password` | 5 | 60 s |
| `POST /auth/verify-email/resend` | 5 | 60 s |

El bloqueo de cuenta (intentos fallidos de login) es independiente: se implementa en el servicio con Redis, no con el throttler global.

---

## Observabilidad

**Logs** (Pino, JSON estructurado; nunca contraseñas, hashes, ni tokens en claro):

| Evento | Nivel | Campos adicionales |
| --- | --- | --- |
| Registro exitoso | `info` | `accountId`, `correlationId` |
| Verificación de email | `info` | `accountId`, `correlationId` |
| Login exitoso | `info` | `accountId`, `correlationId` |
| Intento fallido de login | `warn` | `email` (enmascarado: `u***@domain.tld`), `correlationId`, `attemptCount` |
| Cuenta bloqueada | `warn` | `email` (enmascarado), `correlationId` |
| Reutilización de refresh_token (posible robo) | `error` | `accountId`, `correlationId` |
| Borrado de cuenta | `info` | `accountId`, `correlationId` |
| Error de validación OAuth | `warn` | `correlationId`, `oauthError` |

El email se enmascara en logs: `user@domain.com` → `u***@domain.com`.

**Métricas** (incrementales, expuestas en `/metrics`):

- `accounts_registered_total`
- `accounts_login_success_total`
- `accounts_login_fail_total`
- `accounts_locked_total`
- `accounts_token_reuse_total`

**Salud:** el módulo no agrega endpoints nuevos a `/health`; PostgreSQL y Redis ya están cubiertos por el módulo de salud de E1.

---

## Seguridad

| Amenaza | Protección |
| --- | --- |
| Robo del access_token por XSS | Cookie `httpOnly`; JS no puede leerlo |
| CSRF en rutas que usan cookie | `SameSite=Lax` limita peticiones cross-site; métodos POST no se envían automáticamente en navegadores modernos |
| Fuerza bruta en login | Bloqueo por 15 min tras 5 intentos fallidos (Redis); ThrottlerGuard global |
| Enumeración de emails (login, forgot-password, resend) | Mismo mensaje y tiempo de respuesta independientemente de si el email existe |
| Exfiltración de hashes | `passwordHash` y `tokenHash` nunca aparecen en respuestas ni en logs |
| Reutilización de refresh_token robado | Detección de reutilización invalida todos los tokens de la cuenta (ADR-0006) |
| Reutilización de OTP de email/recuperación | Transacción atómica; `usedAt` se marca antes de responder (ADR-0007) |
| Inyección SQL | Prisma ORM con consultas parametrizadas; sin SQL armado manualmente |
| CSRF en callback OAuth | Parámetro `state` generado con `crypto.randomBytes(16)`; se valida en el callback |
| Spam de registro / forgot-password | Rate limit por IP (`@Throttle()`) |
| Datos personales en logs | Email enmascarado; sin nombre, DNI, teléfono en logs |
| Cuenta de invitado usada indefinidamente | `guestId` tiene TTL de 90 días en Redis; no se renueva en cada uso |
| Borrado de cuenta sin anonimizar | `DELETE /me` anonimiza nombre, apellido, email, contraseña, teléfono, DNI, fecha de nacimiento; `isActive = false` |
| Login con cuenta OAuth que no tiene contraseña | Se devuelve `INVALID_CREDENTIALS` sin revelar que la cuenta existe |

---

## Verificación

| CA | Prueba |
| --- | --- |
| CA-1.1 | Integración: `POST /auth/register` con datos válidos → 201; verificar fila en `Account` con `isEmailVerified=false`; verificar que se publicó el evento `account.registered` en la cola |
| CA-1.2 | Integración: registrar el mismo email dos veces → segunda respuesta 409 `EMAIL_TAKEN` |
| CA-1.3 | Unitario: contraseña "password" (en lista filtrada) → 422 `WEAK_PASSWORD`; contraseña de 7 chars → 422 `WEAK_PASSWORD` |
| CA-1.4 | Integración: `POST /auth/register` sin `acceptTerms: true` → 422 `TERMS_REQUIRED` |
| CA-1.5 | Integración: payload con `email: "no-es-un-email"` → 422 `VALIDATION_ERROR` con detalle del campo |
| CA-2.1 | Integración: crear cuenta, leer token de la cola, `POST /auth/verify-email` → 200; `Account.isEmailVerified = true` |
| CA-2.2 | Integración: usar el mismo token dos veces → segunda vez 400 `TOKEN_EXPIRED` |
| CA-2.3 | Integración: `POST /auth/verify-email` con token inventado → 400 `TOKEN_INVALID` |
| CA-2.4 | Integración: cuenta ya verificada llama a `POST /auth/verify-email/resend` → 400 `EMAIL_ALREADY_VERIFIED` |
| CA-2.5 | Integración: cuenta sin verificar llama a resend → 200 con mensaje genérico; verificar que se publicó el evento |
| CA-3.1 | Integración: login con credenciales válidas y email verificado → 200 con `ProfileDto`; verificar cookies `access_token` y `refresh_token` con atributos `httpOnly` |
| CA-3.2 | Integración: login con email no verificado → 403 `EMAIL_NOT_VERIFIED` |
| CA-3.3 | Integración: login con contraseña incorrecta → 401 `INVALID_CREDENTIALS`; mismo código con email inexistente |
| CA-3.4 | Integración: 5 intentos fallidos + 6.º intento → 429 `ACCOUNT_LOCKED` |
| CA-3.5 | Integración: cuenta bloqueada → cada intento sigue devolviendo 429 `ACCOUNT_LOCKED` |
| CA-3.6 | Integración: mock del TTL de Redis; expirar la clave de bloqueo → login con credenciales correctas retorna 200 |
| CA-4.1 | Integración: login, luego `POST /auth/refresh` con cookie → 200; cookie `refresh_token` rotada; token anterior rechazado |
| CA-4.2 | Integración: `POST /auth/refresh` con token vencido o rotado → 401 `TOKEN_EXPIRED`; cookies borradas |
| CA-4.3 | Integración: login, luego `POST /auth/logout` → 200; `refresh_token` invalidado; cookies borradas |
| CA-4.4 | Integración: login en dos sesiones, `POST /auth/logout-all` → 200; ambos `refresh_token` invalidados |
| CA-5.1 | Integración: `GET /auth/google` → 302 con Location apuntando a `accounts.google.com` |
| CA-5.2 | Integración (mock de Google): callback con email nuevo → cuenta creada con `isEmailVerified=true`; cookies establecidas; evento `account.registered` |
| CA-5.3 | Integración (mock de Google): callback con email existente → sesión iniciada; cookies establecidas; evento `account.logged_in` |
| CA-5.4 | Integración (mock de Google): callback con `state` inválido → 302 con `?error=` |
| CA-6.1 | Integración: `POST /auth/forgot-password` con email existente → 200 con mensaje genérico; evento publicado. Con email inexistente → 200 mismo mensaje |
| CA-6.2 | Integración: leer token de la cola, `POST /auth/reset-password` → 200; contraseña actualizada; todos los `refresh_token` invalidados |
| CA-6.3 | Integración: usar token de recuperación dos veces → segunda vez 400 `TOKEN_EXPIRED` |
| CA-6.4 | Unitario: nueva contraseña débil en reset-password → 422 `WEAK_PASSWORD` |
| CA-7.1 | Integración: `GET /me` autenticado → 200 con `ProfileDto`; sin `passwordHash`; solo datos del cliente autenticado |
| CA-7.2 | Integración: `PATCH /me` con `phone: "+5491112345678"` → 200 con perfil actualizado |
| CA-7.3 | Integración: `PATCH /me` con `dni: "ABCD"` → 422 `VALIDATION_ERROR` |
| CA-7.4 | Integración: `GET /me` sin cookie → 401 `UNAUTHORIZED` |
| CA-8.1 | Integración: login en dos dispositivos; `POST /me/password` con contraseña correcta → 200; los `refresh_token` de la otra sesión quedan inválidos; la sesión actual sigue activa |
| CA-8.2 | Integración: `POST /me/password` con contraseña actual incorrecta → 401 `INVALID_CREDENTIALS` |
| CA-8.3 | Unitario: nueva contraseña débil en change-password → 422 `WEAK_PASSWORD` |
| CA-9.1 | Integración: `POST /me/email` con nuevo email válido → 200; evento `account.email_verification_requested` publicado |
| CA-9.2 | Integración: `POST /me/email` con email de otro cliente → 409 `EMAIL_TAKEN` |
| CA-9.3 | Integración: leer token del evento; `POST /auth/verify-email` → 200; `Account.email` actualizado al nuevo |
| CA-10.1 | Integración: `DELETE /me` → 200; cuenta anonimizada (`email = null`, `firstName = null`…); `isActive = false`; cookies borradas; `refresh_token` invalidados; pedidos asociados no borrados |
| CA-10.2 | Integración: `DELETE /me` sin cookie → 401 `UNAUTHORIZED` |
| CA-11.1 | Integración: `GET /me/addresses` → 200 con lista vacía; después de crear 2 direcciones → lista con 2 |
| CA-11.2 | Integración: `POST /me/addresses` con datos válidos → 201 con `AddressDto` |
| CA-11.3 | Integración: `PATCH /me/addresses/:id` (propia) → 200 con datos actualizados |
| CA-11.4 | Integración: cliente A intenta `PATCH /me/addresses/:id` de cliente B → 404 |
| CA-11.5 | Integración: `PATCH /me/addresses/:id` con `isDefault: true` → 200; las demás direcciones del cliente tienen `isDefault = false` |
| CA-11.6 | Integración: `DELETE /me/addresses/:id` (propia) → 200; dirección borrada |
| CA-11.7 | Integración: `POST /me/addresses` sin `street` → 422 `VALIDATION_ERROR` |
| CA-12.1 | Integración: `GET /me/preferences` → 200 con `{ newsletter: false, defaultSize: null }` |
| CA-12.2 | Integración: `PATCH /me/preferences` con `{ newsletter: true, defaultSize: "M" }` → 200; valores actualizados |
| CA-13.1 | Integración: petición sin cookie → respuesta incluye `Set-Cookie: guestId=...` con `httpOnly` |
| CA-13.2 | Integración: petición con cookie `guestId` existente → no se crea otra cookie |
| CA-13.3 | Integración: login con cookie `guestId` activa → evento `account.logged_in` incluye el campo `guestId` |
| CA-14.1 | Unitario: ruta protegida con `SessionGuard` sin cookie → 401; con cookie válida → pasa |
| CA-14.2 | Unitario: `@CurrentClient()` en ruta protegida → recibe `{ id, email, isEmailVerified }` del JWT |
| CA-14.3 | Unitario: `GuestIdParam` con cookie `guestId` → recibe el valor de la cookie |
