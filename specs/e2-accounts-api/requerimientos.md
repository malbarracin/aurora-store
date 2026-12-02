# E2 API — Cuentas y acceso — Requerimientos

## Objetivo

Construir la API de cuentas de cliente de Aurora Store: registro, verificación de email, login con contraseña y con Google (OAuth), recuperación y reseteo de contraseña, perfil, cambio de contraseña y email, borrado de cuenta, direcciones y preferencias. Además, deja resuelta la **sesión** (guard de autenticación, decorador del cliente actual y sesión de invitado por cookie) que usan todos los demás módulos de la API.

Este hito no incluye pantallas (eso es E2 WEB) ni usuarios internos del backoffice (eso es E10 API).

---

## Actores

| Actor | Qué quiere lograr |
| --- | --- |
| Cliente (visitante) | Crear una cuenta, verificar su email y acceder a la tienda |
| Cliente (autenticado) | Gestionar su perfil, contraseña, email, direcciones y preferencias; cerrar sesión |
| Invitado (sin cuenta) | Usar el carrito y el checkout sin registrarse, identificado por cookie |
| Sistema (OAuth Google) | Autenticar a un cliente con su cuenta de Google |
| Sistema (otros módulos) | Verificar la identidad del cliente actual usando el guard y el decorador exportados por este módulo |

---

## Historias de usuario

### HU-1 — Registro de cuenta

Como visitante, quiero registrarme con nombre, apellido, email y contraseña, para tener una cuenta en la tienda.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-1.1 | Que el visitante envía nombre, apellido, email válido, contraseña de al menos 8 caracteres y acepta los términos | Cuando `POST /auth/register` recibe los datos | Entonces la cuenta se crea con email no verificado, se emite el evento `account.registered` y el evento `account.email_verification_requested`, y la respuesta es 201 con `{ message: "Verificá tu email para activar la cuenta" }` |
| CA-1.2 | Que el email ya existe en la base (sin importar mayúsculas) | Cuando `POST /auth/register` recibe ese email | Entonces la respuesta es 409 con código `EMAIL_TAKEN` |
| CA-1.3 | Que la contraseña tiene menos de 8 caracteres o está en la lista de contraseñas filtradas comunes | Cuando `POST /auth/register` recibe esa contraseña | Entonces la respuesta es 422 con código `WEAK_PASSWORD` |
| CA-1.4 | Que el visitante no marca aceptar términos | Cuando `POST /auth/register` recibe los datos sin `acceptTerms: true` | Entonces la respuesta es 422 con código `TERMS_REQUIRED` |
| CA-1.5 | Que se recibe cualquier campo obligatorio vacío o de tipo incorrecto | Cuando `POST /auth/register` recibe el payload | Entonces la respuesta es 422 con código `VALIDATION_ERROR` y el detalle de los campos inválidos |

---

### HU-2 — Verificación de email

Como cliente registrado, quiero verificar mi email con el link que recibí, para activar mi cuenta y poder confirmar compras.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-2.1 | Que el cliente tiene un token de verificación válido (dentro de las 24 h y no usado) | Cuando `POST /auth/verify-email` recibe `{ token }` | Entonces el email queda marcado como verificado y la respuesta es 200 |
| CA-2.2 | Que el token ya fue usado o está vencido (más de 24 h) | Cuando `POST /auth/verify-email` recibe ese token | Entonces la respuesta es 400 con código `TOKEN_EXPIRED` |
| CA-2.3 | Que el token no existe | Cuando `POST /auth/verify-email` recibe ese token | Entonces la respuesta es 400 con código `TOKEN_INVALID` |
| CA-2.4 | Que el cliente ya tiene el email verificado | Cuando el cliente pide reenvío en `POST /auth/verify-email/resend` | Entonces la respuesta es 400 con código `EMAIL_ALREADY_VERIFIED` |
| CA-2.5 | Que el cliente no verificó su email y piden el reenvío | Cuando `POST /auth/verify-email/resend` recibe `{ email }` | Entonces se emite el evento `account.email_verification_requested` y la respuesta es 200 con `{ message: "Si la dirección es válida, recibirás un nuevo email" }` |

---

### HU-3 — Login con contraseña

Como cliente con cuenta verificada, quiero iniciar sesión con email y contraseña, para acceder a mi cuenta y comprar.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-3.1 | Que el email y la contraseña son correctos y el email está verificado | Cuando `POST /auth/login` recibe `{ email, password }` | Entonces la respuesta es 200 con los datos del perfil básico, y se establecen dos cookies `httpOnly, Secure, SameSite=Lax`: `access_token` (15 min) y `refresh_token` (30 días); se emite el evento `account.logged_in` |
| CA-3.2 | Que el email y la contraseña son correctos pero el email no está verificado | Cuando `POST /auth/login` recibe esos datos | Entonces la respuesta es 403 con código `EMAIL_NOT_VERIFIED` |
| CA-3.3 | Que el email no existe o la contraseña es incorrecta | Cuando `POST /auth/login` recibe esos datos | Entonces la respuesta es 401 con código `INVALID_CREDENTIALS` (mismo mensaje en ambos casos) |
| CA-3.4 | Que se hacen 5 intentos fallidos con el mismo email en 15 minutos, y se hace un 6.º intento | Cuando `POST /auth/login` recibe ese email | Entonces la respuesta es 429 con código `ACCOUNT_LOCKED` y la cuenta queda bloqueada durante 15 minutos |
| CA-3.5 | Que la cuenta está bloqueada (dentro de los 15 min de bloqueo) | Cuando `POST /auth/login` recibe ese email | Entonces la respuesta es 429 con código `ACCOUNT_LOCKED` |
| CA-3.6 | Que pasan los 15 minutos de bloqueo | Cuando `POST /auth/login` recibe email y contraseña correctos | Entonces la sesión se establece normalmente (el bloqueo se libera automáticamente) |

---

### HU-4 — Renovación y cierre de sesión

Como cliente autenticado, quiero que mi sesión se renueve automáticamente y poder cerrarla, para mantener la seguridad de mi cuenta.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-4.1 | Que el cliente tiene una cookie `refresh_token` válida | Cuando `POST /auth/refresh` recibe la petición | Entonces la respuesta es 200 con un nuevo `access_token` y un nuevo `refresh_token` (rotación), y las cookies se actualizan; el `refresh_token` anterior queda invalidado |
| CA-4.2 | Que el `refresh_token` está vencido o fue rotado | Cuando `POST /auth/refresh` recibe la petición | Entonces la respuesta es 401 con código `TOKEN_EXPIRED` y las cookies se borran |
| CA-4.3 | Que el cliente está autenticado | Cuando `POST /auth/logout` recibe la petición | Entonces el `refresh_token` actual queda invalidado, las cookies se borran y la respuesta es 200 |
| CA-4.4 | Que el cliente está autenticado | Cuando `POST /auth/logout-all` recibe la petición | Entonces todos los `refresh_token` del cliente quedan invalidados, las cookies se borran y la respuesta es 200 |

---

### HU-5 — Login con Google (OAuth)

Como visitante, quiero iniciar sesión con mi cuenta de Google, para registrarme o entrar sin crear una contraseña.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-5.1 | Que el visitante inicia el flujo OAuth | Cuando `GET /auth/google` recibe la petición | Entonces la respuesta redirige al proveedor OAuth de Google |
| CA-5.2 | Que Google confirma la autenticación y el email no existe en la tienda | Cuando el callback OAuth recibe el código válido de Google | Entonces se crea la cuenta con el email de Google ya verificado, se emite `account.registered` y se establece la sesión (cookies), y la respuesta redirige a la tienda con el cliente autenticado |
| CA-5.3 | Que Google confirma la autenticación y el email ya existe en la tienda | Cuando el callback OAuth recibe el código válido de Google | Entonces se inicia sesión en la cuenta existente, se emite `account.logged_in`, se establecen las cookies y la respuesta redirige a la tienda |
| CA-5.4 | Que Google rechaza la autenticación o el usuario cancela | Cuando el callback OAuth recibe el error de Google | Entonces la respuesta redirige a la tienda con un parámetro de error |

---

### HU-6 — Recuperación de contraseña

Como cliente, quiero recibir un link de recuperación de contraseña, para recuperar el acceso si la olvidé.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-6.1 | Que el cliente envía su email | Cuando `POST /auth/forgot-password` recibe `{ email }` | Entonces la respuesta es siempre 200 con `{ message: "Si la dirección es válida, recibirás un email" }` (exista o no la cuenta), y si existe se emite el evento `account.password_reset_requested` |
| CA-6.2 | Que el cliente tiene un token de recuperación válido (dentro de 1 h y no usado) | Cuando `POST /auth/reset-password` recibe `{ token, newPassword }` | Entonces la contraseña se actualiza, el token queda invalidado, se invalidan todos los `refresh_token` del cliente (CA-4.4) y la respuesta es 200 |
| CA-6.3 | Que el token de recuperación está vencido (más de 1 h) o ya fue usado | Cuando `POST /auth/reset-password` recibe ese token | Entonces la respuesta es 400 con código `TOKEN_EXPIRED` |
| CA-6.4 | Que la nueva contraseña tiene menos de 8 caracteres o está en la lista de contraseñas filtradas | Cuando `POST /auth/reset-password` recibe esa contraseña | Entonces la respuesta es 422 con código `WEAK_PASSWORD` |

---

### HU-7 — Gestión del perfil

Como cliente autenticado, quiero ver y actualizar mis datos de perfil (nombre, apellido, DNI, teléfono, fecha de nacimiento), para que la tienda los tenga correctos.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-7.1 | Que el cliente está autenticado | Cuando `GET /me` recibe la petición | Entonces la respuesta es 200 con los datos del perfil (nunca el hash de la contraseña ni datos de otra cuenta) |
| CA-7.2 | Que el cliente está autenticado y envía datos válidos | Cuando `PATCH /me` recibe los campos a actualizar | Entonces los datos se actualizan y la respuesta es 200 con el perfil actualizado |
| CA-7.3 | Que un campo de `PATCH /me` tiene formato inválido (p. ej. DNI con letras, teléfono con caracteres inválidos) | Cuando `PATCH /me` recibe esos datos | Entonces la respuesta es 422 con código `VALIDATION_ERROR` y el detalle de los campos inválidos |
| CA-7.4 | Que la petición llega sin cookie de sesión válida | Cuando cualquier ruta protegida (`/me`, `/me/*`) recibe la petición | Entonces la respuesta es 401 con código `UNAUTHORIZED` |

---

### HU-8 — Cambio de contraseña

Como cliente autenticado, quiero cambiar mi contraseña desde mi perfil, para mantener mi cuenta segura.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-8.1 | Que el cliente está autenticado y envía la contraseña actual correcta y una nueva válida | Cuando `POST /me/password` recibe `{ currentPassword, newPassword }` | Entonces la contraseña se actualiza, se invalidan todos los `refresh_token` de las **otras** sesiones (la sesión actual se mantiene) y la respuesta es 200 |
| CA-8.2 | Que la contraseña actual enviada es incorrecta | Cuando `POST /me/password` recibe esos datos | Entonces la respuesta es 401 con código `INVALID_CREDENTIALS` |
| CA-8.3 | Que la nueva contraseña tiene menos de 8 caracteres o está en la lista de contraseñas filtradas | Cuando `POST /me/password` recibe esa contraseña | Entonces la respuesta es 422 con código `WEAK_PASSWORD` |

---

### HU-9 — Cambio de email

Como cliente autenticado, quiero cambiar el email de mi cuenta, para mantenerlo actualizado.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-9.1 | Que el cliente está autenticado y envía un email nuevo válido que no pertenece a otra cuenta | Cuando `POST /me/email` recibe `{ newEmail }` | Entonces se emite el evento `account.email_verification_requested` para el email nuevo y la respuesta es 200 con `{ message: "Verificá el nuevo email para confirmar el cambio" }` |
| CA-9.2 | Que el email nuevo ya pertenece a otra cuenta | Cuando `POST /me/email` recibe ese email | Entonces la respuesta es 409 con código `EMAIL_TAKEN` |
| CA-9.3 | Que el cliente hace clic en el link del nuevo email (token válido, dentro de 24 h y no usado) | Cuando `POST /auth/verify-email` recibe el token del cambio de email | Entonces el email de la cuenta se actualiza al nuevo, el token queda invalidado y la respuesta es 200 |

---

### HU-10 — Borrado de cuenta

Como cliente autenticado, quiero borrar mi cuenta, para que mis datos dejen de estar en la tienda.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-10.1 | Que el cliente está autenticado | Cuando `DELETE /me` recibe la petición | Entonces la cuenta queda anonimizada (nombre, apellido, email y contraseña se borran o sustituyen), los pedidos asociados no se borran (se anonimiza el vínculo), todos los `refresh_token` se invalidan, las cookies se borran y la respuesta es 200 |
| CA-10.2 | Que el cliente no está autenticado | Cuando `DELETE /me` recibe la petición | Entonces la respuesta es 401 con código `UNAUTHORIZED` |

---

### HU-11 — Gestión de direcciones

Como cliente autenticado, quiero agregar, editar, marcar como principal y borrar direcciones de envío, para usarlas al hacer un pedido.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-11.1 | Que el cliente está autenticado | Cuando `GET /me/addresses` recibe la petición | Entonces la respuesta es 200 con la lista de direcciones del cliente (vacía si no tiene ninguna), nunca las de otro cliente |
| CA-11.2 | Que el cliente está autenticado y envía datos de dirección válidos | Cuando `POST /me/addresses` recibe `{ street, number, floor, apartment, city, province, postalCode, country, label }` | Entonces la dirección se crea y la respuesta es 201 con la dirección creada |
| CA-11.3 | Que el cliente está autenticado y la dirección le pertenece | Cuando `PATCH /me/addresses/:id` recibe los campos a actualizar | Entonces los datos se actualizan y la respuesta es 200 |
| CA-11.4 | Que el cliente intenta actualizar o borrar una dirección de otro cliente | Cuando `PATCH /me/addresses/:id` o `DELETE /me/addresses/:id` recibe la petición | Entonces la respuesta es 404 (no se revela que la dirección existe) |
| CA-11.5 | Que el cliente está autenticado y la dirección le pertenece | Cuando `PATCH /me/addresses/:id` recibe `{ isDefault: true }` | Entonces esa dirección queda como principal y las demás dejan de serlo |
| CA-11.6 | Que el cliente está autenticado y la dirección le pertenece | Cuando `DELETE /me/addresses/:id` recibe la petición | Entonces la dirección se borra y la respuesta es 200 |
| CA-11.7 | Que faltan campos obligatorios de la dirección | Cuando `POST /me/addresses` recibe el payload | Entonces la respuesta es 422 con código `VALIDATION_ERROR` |

---

### HU-12 — Gestión de preferencias

Como cliente autenticado, quiero ver y actualizar mis preferencias (suscripción a newsletter, talle habitual), para personalizar mi experiencia.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-12.1 | Que el cliente está autenticado | Cuando `GET /me/preferences` recibe la petición | Entonces la respuesta es 200 con `{ newsletter: boolean, defaultSize: string | null }` |
| CA-12.2 | Que el cliente está autenticado y envía preferencias válidas | Cuando `PATCH /me/preferences` recibe `{ newsletter?, defaultSize? }` | Entonces las preferencias se actualizan y la respuesta es 200 con las preferencias actualizadas |

---

### HU-13 — Sesión de invitado

Como visitante sin cuenta, quiero que el carrito recuerde mis productos aunque cambie de página, para poder hacer una compra sin registrarme.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-13.1 | Que el visitante no tiene cookie de invitado ni sesión de cliente | Cuando cualquier ruta que lo requiera (carrito, checkout) se llama por primera vez | Entonces la API crea un identificador de invitado único, lo establece en una cookie `httpOnly, Secure, SameSite=Lax` y lo usa como clave de sesión en Redis (u otro almacenamiento efímero) |
| CA-13.2 | Que el visitante ya tiene cookie de invitado | Cuando cualquier ruta que la use recibe la petición | Entonces la API identifica la sesión de invitado por esa cookie sin crear otra |
| CA-13.3 | Que el invitado inicia sesión con una cuenta | Cuando `POST /auth/login` recibe la petición con cookie de invitado activa | Entonces el módulo E5 (carrito) usa el evento `account.logged_in` para unir el carrito del invitado con el de la cuenta; este módulo emite el evento con el `guestId` incluido |

---

### HU-14 — Contrato exportado para otros módulos

Como módulo de la API (E5, E6, E7, E8, E9, E10), quiero tener un guard de sesión y un decorador del cliente actual listos para usar, para autenticar mis rutas sin reimplementar la lógica.

| CA | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-14.1 | Que otro módulo importa `SessionGuard` | Cuando lo aplica con `@UseGuards(SessionGuard)` sobre una ruta | Entonces la ruta devuelve 401 si no hay `access_token` válido, y pasa si lo hay |
| CA-14.2 | Que otro módulo importa `@CurrentClient()` | Cuando lo usa como parámetro de un controlador en una ruta protegida | Entonces recibe `{ id, email, isEmailVerified }` del cliente autenticado |
| CA-14.3 | Que otro módulo importa `GuestIdParam` o usa la cookie directamente | Cuando la petición tiene la cookie de invitado | Entonces puede leer el `guestId` del invitado |

---

## Reglas de negocio

- **RN-1:** El email de cada cuenta es único y la comparación ignora mayúsculas (se normaliza a minúsculas al guardar).
- **RN-2:** Las contraseñas se guardan con **argon2id**; el hash nunca se devuelve en ninguna respuesta.
- **RN-3:** La contraseña mínima es de 8 caracteres y no puede pertenecer a la lista de contraseñas filtradas comunes (p. ej. la lista top-10000 de Have I Been Pwned o similar).
- **RN-4:** 5 intentos de login fallidos con el mismo email en una ventana de 15 minutos bloquean ese email por 15 minutos. El 6.º intento ya recibe `ACCOUNT_LOCKED`. El contador se reinicia al pasar 15 minutos del último intento fallido.
- **RN-5:** Un cliente sin email verificado no puede confirmar compras (lo valida E6 API usando el campo `isEmailVerified` que expone este módulo).
- **RN-6:** Los links de verificación de email tienen vigencia de **24 horas** y son de **un solo uso**; los links de recuperación de contraseña tienen vigencia de **1 hora** y son de **un solo uso**.
- **RN-7:** Cambiar la contraseña (desde `/me/password` o desde `/auth/reset-password`) invalida todos los `refresh_token` de las otras sesiones. La sesión desde la que se cambia la contraseña se mantiene activa (solo con `/me/password`); al usar `/auth/reset-password` se invalidan todos porque el cliente no está autenticado.
- **RN-8:** Borrar una cuenta anonimiza los datos personales (nombre, apellido, email, contraseña, teléfono, DNI, fecha de nacimiento) y desvincula la cuenta de sus pedidos sin borrarlos.
- **RN-9:** `POST /auth/forgot-password` responde siempre 200 con el mismo mensaje, exista o no el email, para no revelar si una dirección está registrada.
- **RN-10:** El `refresh_token` rota en cada uso: el token anterior queda invalidado en cuanto se emite uno nuevo. Si se detecta reutilización del mismo `refresh_token` (posible robo de sesión), se invalidan todos los tokens del cliente.
- **RN-11:** El registro desde Google crea la cuenta con el email ya marcado como verificado.
- **RN-12:** Los errores usan el formato estándar de la plataforma (`{ code, message, correlationId, details }`). Los códigos de error estables son: `EMAIL_TAKEN`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`, `TOKEN_EXPIRED`, `TOKEN_INVALID`, `EMAIL_NOT_VERIFIED`, `EMAIL_ALREADY_VERIFIED`, `WEAK_PASSWORD`, `TERMS_REQUIRED`, `VALIDATION_ERROR`, `UNAUTHORIZED`.
- **RN-13:** Ninguna ruta devuelve datos de otra cuenta; la validación de propiedad sobre recursos (p. ej. direcciones) se hace en la capa de servicio antes de responder.
- **RN-14:** El límite de intentos de registro y de recuperación de contraseña por IP previene el spam (el umbral exacto lo define el arquitecto; como mínimo 10 por IP en 15 minutos).

---

## Datos

### Cuenta (`Account`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `id` | CUID (string) | Sí (generado) | — |
| `firstName` | string, 1–60 caracteres | Sí | No vacío |
| `lastName` | string, 1–60 caracteres | Sí | No vacío |
| `email` | string, formato email RFC 5321 | Sí | Único, normalizado a minúsculas |
| `passwordHash` | string (argon2id) | No (puede ser nulo en cuenta OAuth) | Nunca expuesto en respuestas |
| `isEmailVerified` | boolean | Sí | Valor por defecto `false` |
| `googleId` | string | No | Único si presente |
| `acceptedTermsAt` | ISO 8601 datetime | Sí | Debe haber marcado `acceptTerms: true` en el registro |
| `dni` | string, 7–8 dígitos | No | Solo dígitos |
| `phone` | string, E.164 | No | Formato `+549XXXXXXXXXX` u otros formatos argentinos |
| `birthDate` | string `YYYY-MM-DD` | No | Fecha válida; menor de 100 años; mayor o igual a 13 años al momento del registro |
| `isActive` | boolean | Sí | `false` cuando la cuenta está borrada (anonimizada) |
| `createdAt` | ISO 8601 datetime | Sí (generado) | — |
| `updatedAt` | ISO 8601 datetime | Sí (generado) | — |

### Sesión / Token de renovación (`RefreshToken`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `id` | CUID | Sí (generado) | — |
| `accountId` | CUID (FK Account) | Sí | — |
| `tokenHash` | string (hash del token) | Sí | Nunca expuesto; se guarda el hash, no el token en claro |
| `expiresAt` | ISO 8601 datetime | Sí | 30 días desde la emisión |
| `revokedAt` | ISO 8601 datetime | No | Nulo si activo |
| `userAgent` | string | No | Para auditoría |
| `createdAt` | ISO 8601 datetime | Sí (generado) | — |

### Token de un solo uso (`OneTimeToken`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `id` | CUID | Sí (generado) | — |
| `accountId` | CUID (FK Account) | Sí | — |
| `tokenHash` | string | Sí | Nunca expuesto; se guarda el hash |
| `type` | enum (`EMAIL_VERIFICATION`, `PASSWORD_RESET`, `EMAIL_CHANGE`) | Sí | — |
| `newEmail` | string | Solo si `type=EMAIL_CHANGE` | Formato email |
| `expiresAt` | ISO 8601 datetime | Sí | 24 h para verificación, 1 h para recuperación |
| `usedAt` | ISO 8601 datetime | No | Nulo si no fue usado |
| `createdAt` | ISO 8601 datetime | Sí (generado) | — |

### Dirección (`Address`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `id` | CUID | Sí (generado) | — |
| `accountId` | CUID (FK Account) | Sí | — |
| `label` | string, 1–60 caracteres | No | Etiqueta visible (p. ej. "Casa", "Trabajo") |
| `street` | string, 1–120 caracteres | Sí | No vacío |
| `number` | string, 1–10 caracteres | Sí | No vacío |
| `floor` | string, 0–10 caracteres | No | — |
| `apartment` | string, 0–10 caracteres | No | — |
| `city` | string, 1–60 caracteres | Sí | No vacío |
| `province` | string, 1–60 caracteres | Sí | No vacío |
| `postalCode` | string, 4 dígitos (Argentina) | Sí | Exactamente 4 dígitos numéricos |
| `country` | string ISO 3166-1 alpha-2 | Sí | Valor por defecto `AR` |
| `isDefault` | boolean | Sí | Solo una dirección puede ser principal por cuenta |
| `createdAt` | ISO 8601 datetime | Sí (generado) | — |
| `updatedAt` | ISO 8601 datetime | Sí (generado) | — |

### Preferencias (`Preference`)

| Campo | Tipo y formato | Obligatorio | Validación |
| --- | --- | --- | --- |
| `accountId` | CUID (FK Account) | Sí | Uno por cuenta |
| `newsletter` | boolean | Sí | Valor por defecto según lo que marcó en el registro |
| `defaultSize` | string, enum de talles | No | Valores válidos: XS, S, M, L, XL, XXL, y los talles numéricos 36–46 (calzado); `null` si no definió |

---

## Estados y permisos

### Estados de una cuenta

| Estado | Descripción | Transición |
| --- | --- | --- |
| `registered` | Cuenta creada, email no verificado | → `active` al verificar email |
| `active` | Email verificado, puede comprar | → `locked` por intentos fallidos; → `deleted` por borrado |
| `locked` | Bloqueada por intentos fallidos (15 min) | → `active` automáticamente al pasar 15 min |
| `deleted` | Anonimizada por borrado voluntario | Estado final |

### Permisos por ruta

| Ruta | Requiere autenticación | Notas |
| --- | --- | --- |
| `POST /auth/register` | No | Pública |
| `POST /auth/verify-email` | No | Solo requiere el token |
| `POST /auth/verify-email/resend` | No | Solo requiere el email |
| `POST /auth/login` | No | Pública |
| `POST /auth/refresh` | No (usa cookie) | Requiere `refresh_token` válido |
| `POST /auth/logout` | Sí | Requiere `access_token` válido |
| `POST /auth/logout-all` | Sí | Requiere `access_token` válido |
| `GET /auth/google` | No | Inicia flujo OAuth |
| `GET /auth/google/callback` | No | Callback OAuth |
| `POST /auth/forgot-password` | No | Pública |
| `POST /auth/reset-password` | No | Solo requiere el token |
| `GET /me` | Sí | Solo el cliente autenticado ve sus propios datos |
| `PATCH /me` | Sí | Solo el cliente autenticado modifica sus datos |
| `POST /me/password` | Sí | — |
| `POST /me/email` | Sí | — |
| `DELETE /me` | Sí | — |
| `GET /me/addresses` | Sí | Solo las direcciones del cliente autenticado |
| `POST /me/addresses` | Sí | — |
| `PATCH /me/addresses/:id` | Sí | Solo si la dirección pertenece al cliente |
| `DELETE /me/addresses/:id` | Sí | Solo si la dirección pertenece al cliente |
| `GET /me/preferences` | Sí | — |
| `PATCH /me/preferences` | Sí | — |

---

## Casos borde y errores

| Caso | Comportamiento esperado |
| --- | --- |
| Registro con email con mayúsculas (`User@Example.COM`) | Se normaliza a `user@example.com`; si ya existe, devuelve `EMAIL_TAKEN` |
| Reenvío de verificación cuando el cliente ya verificó | 400 `EMAIL_ALREADY_VERIFIED` |
| Cambio de email a uno propio (mismo email actual) | 400 `EMAIL_TAKEN` o validación que lo evita |
| Token de verificación o recuperación enviado dos veces | Segunda vez devuelve 400 `TOKEN_EXPIRED` (ya fue marcado como usado) |
| Login de cuenta sin contraseña (creada por Google) con `POST /auth/login` | 401 `INVALID_CREDENTIALS` |
| `POST /auth/refresh` sin cookie | 401 `TOKEN_EXPIRED` |
| Reutilización de un `refresh_token` rotado (posible robo de sesión) | Se invalidan todos los tokens de la cuenta (RN-10) |
| `DELETE /me/addresses/:id` sobre la dirección principal | La dirección se borra; si era la única, no queda ninguna principal (normal); si había otras, el cliente debe elegir la nueva principal manualmente |
| `birthDate` de un menor de 13 años | 422 `VALIDATION_ERROR` |
| Payload vacío en `PATCH /me` o `PATCH /me/preferences` | 200 sin cambios (actualización de cero campos es válida) |
| Spam de `POST /auth/forgot-password` desde la misma IP | Rate limit por IP devuelve 429 con código `RATE_LIMIT_EXCEEDED` |
| `POST /auth/register` con múltiples campos inválidos simultáneamente | 422 con lista de todos los campos inválidos en `details` |
| Concurrencia: dos pedidos de verificación del mismo token al mismo tiempo | Solo uno tiene éxito; el segundo recibe `TOKEN_EXPIRED` (control con transacción atómica) |
| Callback OAuth con `state` inválido o sin `state` | Respuesta de error; no se crea sesión |

---

## Requisitos no funcionales

- **Seguridad:** contraseñas con argon2id; tokens de sesión en cookies `httpOnly, Secure, SameSite=Lax`; sin datos de tarjeta ni secretos en logs ni en respuestas; cumplimiento de Ley 25.326.
- **Rendimiento:** login y registro resuelven en menos de 500 ms bajo carga normal (argon2id introduce latencia controlada; el tiempo de hash se configura para no superar ese umbral).
- **Observabilidad:** logs estructurados con `correlationId` en cada operación; sin loguear contraseñas, hashes ni tokens en claro.
- **Pruebas:** pruebas de integración con PostgreSQL real (Testcontainers) que cubran el flujo registro → verificación → login y el bloqueo de cuenta.
- **OpenAPI:** todas las rutas documentadas con sus esquemas de pedido, respuesta y errores; errores con ejemplos de los códigos estables.
- **Idioma:** los mensajes de error legibles en castellano rioplatense.

---

## Alcance

**Incluye:**
- Registro, verificación de email, login/salida/refresh, login con Google (OAuth), recuperar y resetear contraseña.
- Mi cuenta: perfil (nombre, apellido, DNI, teléfono, nacimiento), cambio de contraseña y email, borrado.
- Direcciones (alta, edición, marcar como principal, borrado).
- Preferencias (newsletter, talle habitual).
- Sesión de invitado por cookie para carrito y checkout sin cuenta.
- Tokens de acceso (15 min) y de renovación (30 días) en cookies `httpOnly, Secure, SameSite=Lax`; rotación del token de renovación.
- Contrato exportado: guard de sesión, decorador del cliente actual y acceso al identificador de invitado.
- Eventos: `account.registered`, `account.email_verification_requested`, `account.password_reset_requested`, `account.logged_in` (con `guestId` si aplica).
- Documentación en `docs/handoff/accounts-api.md` con un ejemplo de cada llamada.

**Fuera de alcance:**
- Pantallas e interacción de usuario (E2 WEB).
- Login con Apple o Facebook.
- Usuarios internos del backoffice (E10 API).
- Envío de emails: este módulo solo emite los eventos; los emails los manda E9 API.
- Gestión de campañas o descuentos (E4 API).
- Unión del carrito del invitado con el de la cuenta: este módulo solo emite `account.logged_in` con `guestId`; E5 API hace la unión.

---

## Dependencias

| Módulo | Tipo | Detalle |
| --- | --- | --- |
| E1 — Plataforma base | Prerequisito | Monorepo, NestJS 11, Prisma, contrato de error estándar, ThrottlerGuard global, Pino, BullMQ, variables de entorno validadas con Zod |
| E5 API — Carrito | Consumidor | Usa `account.logged_in` (con `guestId`) para unir el carrito del invitado con el de la cuenta |
| E6 API — Checkout | Consumidor | Usa `isEmailVerified` del guard para bloquear compras sin email verificado |
| E7 API — Pedidos | Consumidor | Usa el guard y el decorador `@CurrentClient()` |
| E8 API — Favoritos y reseñas | Consumidor | Usa el guard y el decorador |
| E9 API — Notificaciones | Consumidor | Escucha los eventos para enviar los emails transaccionales; E2 WEB no puede verificar el envío hasta que E9 esté disponible |
| E10 API — Backoffice | Consumidor | Extiende la misma base de sesión para usuarios internos (fuera del alcance de E2 API) |

---

## Decisiones de la persona

| Fecha | Pregunta | Respuesta |
| --- | --- | --- |
| — | ¿El campo `newsletter` en el registro es obligatorio o queda como opt-in silencioso? | *(pendiente de respuesta)* — hasta que se aclare, se trata como campo opcional en el registro con valor por defecto `false` y actualizable desde `/me/preferences` |
| — | ¿Hay edad mínima para registrarse (p. ej. 13 años según COPPA)? | *(pendiente de respuesta)* — hasta que se aclare, se valida que el `birthDate`, si se proporciona, corresponda a una persona de al menos 13 años; el campo `birthDate` es opcional |

---

> **Nota para el arquitecto:** dos puntos quedaron con valores por defecto razonables y están marcados en «Decisiones de la persona» para confirmación:
> (1) el campo `newsletter` en el registro es opt-in silencioso (`false` por defecto);
> (2) `birthDate` es opcional y, si se proporciona, se valida edad mínima de 13 años.
> Ninguno de los dos bloquea el diseño técnico porque el comportamiento por defecto es conservador y alineado con la Ley 25.326.
