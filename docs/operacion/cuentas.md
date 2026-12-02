# Operación — Cuentas y acceso

Tareas de todos los días sobre el módulo de cuentas en un entorno local: leer los enlaces que se mandarían por correo, mirar los logs, desbloquear una cuenta y revisar el estado de una cuenta o de sus sesiones.

Antes de empezar, el proyecto tiene que estar levantado como indica [`docs/instalacion.md`](../instalacion.md). Los comandos se corren desde la raíz del repositorio. Están escritos para una terminal `sh` o `bash`; en Windows usá Git Bash, que viene con Git for Windows.

El contrato del módulo (rutas, errores y eventos) está en [`docs/handoff/accounts-api.md`](../handoff/accounts-api.md).

## Ver los correos

### Hoy: el enlace se lee de la cola

El módulo de cuentas no manda correos: publica un evento en la cola `accounts` y el módulo de notificaciones (E9 API) es el que va a mandar el correo. Mientras ese módulo no exista, **Mailpit no recibe nada** y el token de cada enlace se lee de la cola:

```sh
docker compose exec redis sh -c 'for k in $(redis-cli --scan --pattern bull:accounts:[0-9]*); do redis-cli --raw hget $k data; done'
```

Muestra un renglón por cada trabajo pendiente, por ejemplo:

```json
{"event":"account.email_verification_requested","accountId":"cmx6584nz0000pjrv22z8l19g","email":"ana@ejemplo.com","token":"2e32c9ca-8325-4aa8-b1fe-8448ee510feb","correlationId":"dcbdf25b-0671-4624-b050-9590b10a6815"}
```

| Qué buscás | Evento | Adónde se manda el `token` |
| --- | --- | --- |
| Enlace de verificación (registro, reenvío o cambio de email) | `account.email_verification_requested` | `POST /auth/verify-email` |
| Enlace de recuperación de contraseña | `account.password_reset_requested` | `POST /auth/reset-password` |

Si hay varios trabajos del mismo tipo para el mismo email, sirve cualquiera cuyo token no se haya usado ni haya vencido.

Para saber cuántos trabajos hay esperando:

```sh
docker compose exec redis redis-cli LLEN bull:accounts:wait
```

Responde un número, por ejemplo `(integer) 7`.

### Cuando exista el módulo de notificaciones: Mailpit

Mailpit es el buzón local que atrapa todo correo que mande la API (`SMTP_HOST=localhost`, `SMTP_PORT=1025`). Ningún correo sale a Internet.

- Pantalla: http://localhost:8025
- Listar los correos recibidos:

  ```sh
  curl http://localhost:8025/api/v1/messages
  ```

  Con el buzón vacío responde `{"total":0,...,"messages":[]}`.

- Comprobar que Mailpit recibe, mandándole un correo de prueba:

  ```sh
  curl -X POST http://localhost:8025/api/v1/send \
    -H "Content-Type: application/json" \
    -d '{"From":{"Email":"prueba@ejemplo.com"},"To":[{"Email":"ana@ejemplo.com"}],"Subject":"Prueba","Text":"Hola"}'
  ```

  Responde `{"ID":"..."}` y el correo aparece en la pantalla y en el listado.

Los correos quedan guardados aunque se apaguen los contenedores con `docker compose down`; se borran con `docker compose down -v`.

## Ver los logs del módulo

La API no corre en un contenedor en local: sus logs salen en la terminal donde está corriendo `pnpm dev`, con el prefijo `@aurora/api:dev:`.

Para poder buscar en ellos, levantá guardando la salida en un archivo:

```sh
pnpm dev > api.log 2>&1
```

y desde otra terminal:

```sh
# Todo lo que pasó en un pedido: el id es el encabezado x-correlation-id de la respuesta
# y el campo correlationId de cualquier error
grep "55d0c82b-629f-4f84-8799-7598d1f093e9" api.log

# Todo lo que pasó con una cuenta
grep "cmx6584nz0000pjrv22z8l19g" api.log
```

`api.log` es un archivo local: no lo subas al repositorio.

Con `LOG_PRETTY=false` en `.env` cada renglón es un JSON, que es más cómodo para filtrar. Los campos que importan:

| Campo | Qué es |
| --- | --- |
| `correlationId` | Identifica el pedido; es el mismo en la respuesta, en los logs y en los eventos de la cola |
| `accountId` | La cuenta afectada |
| `msg` | Qué pasó |
| `level` | 30 información, 40 advertencia, 50 error |

Mensajes del módulo:

| `msg` | Cuándo |
| --- | --- |
| `Cuenta registrada` | Registro correcto |
| `Verificación solicitada` | Reenvío del enlace de verificación |
| `Email verificado` / `Email cambiado` | Se usó un enlace de verificación o de cambio de email |
| `Inicio de sesión` / `Inicio de sesión con Google` | Login correcto |
| `Sesión renovada` | Renovación correcta |
| `Renovación de sesión rechazada` (advertencia) | Renovación sin token, o con uno vencido o revocado |
| `Reutilización de token` (error) | Llegó un token de renovación ya usado: se cerraron todas las sesiones de esa cuenta. Puede ser una sesión robada |
| `Sesión cerrada` / `Todas las sesiones cerradas` | Cierre de sesión |
| `Recuperación de contraseña solicitada` / `Contraseña restablecida` | Recuperación |
| `Cuenta anonimizada` | Borrado de la cuenta |
| `Falló la publicación de eventos` (error) | Redis no aceptó un evento: la cuenta quedó creada pero sin sus eventos |

Los logs no incluyen emails, contraseñas ni tokens.

Los logs de los servicios de apoyo sí salen por Docker:

```sh
docker compose logs --tail=100 postgres redis
```

## Desbloquear una cuenta

Después de cinco contraseñas incorrectas, la cuenta responde `429 ACCOUNT_LOCKED` por 15 minutos. El bloqueo es una clave de Redis, `login:fail:<email>`, con el email en minúsculas; se levanta sola cuando vence.

Ver qué cuentas tienen intentos fallidos:

```sh
docker compose exec redis redis-cli --scan --pattern 'login:fail:*'
```

Ver cuántos intentos lleva una cuenta y cuántos segundos faltan para que se libere:

```sh
docker compose exec redis redis-cli GET login:fail:ana@ejemplo.com
docker compose exec redis redis-cli TTL login:fail:ana@ejemplo.com
```

Responden, por ejemplo, `"5"` y `(integer) 897`. Con 5 o más la cuenta está bloqueada.

Desbloquearla ya:

```sh
docker compose exec redis redis-cli DEL login:fail:ana@ejemplo.com
```

Responde `(integer) 1` si había un bloqueo y `(integer) 0` si no había nada que borrar. El siguiente login con la contraseña correcta funciona.

## Revisar una cuenta

Las últimas cuentas creadas y su estado:

```sh
docker compose exec postgres psql -U aurora -d aurora_dev \
  -c 'select id, email, "isEmailVerified", "isActive" from "Account" order by "createdAt" desc limit 5'
```

- `isEmailVerified` en `f`: todavía no usó el enlace de verificación y no puede iniciar sesión.
- `isActive` en `f` y `email` vacío: la cuenta fue borrada (anonimizada).

Cuántas sesiones abiertas hay:

```sh
docker compose exec postgres psql -U aurora -d aurora_dev \
  -c 'select count(*) from "RefreshToken" where "revokedAt" is null and "expiresAt" > now()'
```

`aurora` y `aurora_dev` son los valores de `POSTGRES_USER` y `POSTGRES_DB` de `.env.example`; si los cambiaste en tu `.env`, usá los tuyos.

## Problemas comunes

| Síntoma | Cómo darse cuenta | Cómo resolverlo |
| --- | --- | --- |
| No llega el correo de verificación | Mailpit está vacío | Es lo esperado hasta que exista el módulo de notificaciones: leé el token de la cola (arriba) |
| El login responde `403 EMAIL_NOT_VERIFIED` | La cuenta tiene `isEmailVerified` en `f` | Verificá el email con el token de la cola, o pedí otro con `POST /auth/verify-email/resend` |
| El login responde `429 ACCOUNT_LOCKED` | Existe la clave `login:fail:<email>` con 5 o más | Esperá 15 minutos o borrá la clave |
| El enlace responde `400 TOKEN_EXPIRED` | Ya se usó, venció, o se cambió la contraseña o el email después de pedirlo | Pedí un enlace nuevo |
| Una ruta de `/me` responde `401 UNAUTHORIZED` | Pasaron más de 15 minutos desde el login | Renová con `POST /auth/refresh` y repetí el pedido |
| `/auth/refresh` responde `401 TOKEN_EXPIRED` | La sesión se cerró, venció o se cambió una credencial | Iniciá sesión de nuevo |
| El login desde una página web responde `500` | El pedido trae el encabezado `Origin` y la API corre con `pnpm dev` | Es un defecto conocido, anotado en el handoff del módulo; con `curl` el login funciona |
| Un pedido responde `429 TOO_MANY_REQUESTS` o `RATE_LIMIT_EXCEEDED` | Hiciste muchos pedidos seguidos a la misma ruta | Esperá un minuto |
| El login con Google vuelve a la tienda con `?error=oauth_failed` | Las credenciales de Google de `.env` son las de ejemplo o no coinciden | Cargá credenciales propias como indica la guía de instalación y reiniciá `pnpm dev` |
