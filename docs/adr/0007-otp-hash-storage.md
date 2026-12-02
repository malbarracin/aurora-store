# ADR-0007: Tokens de un solo uso almacenados como hash

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

Los tokens de verificación de email y de recuperación de contraseña se envían al usuario por email. Si se almacenan en claro en la base de datos, un atacante con acceso de lectura a la tabla puede usarlos para tomar cuentas. La decisión del equipo es guardarlos como hash.

## Decisión

Al crear un `OneTimeToken`:

1. Se genera un token aleatorio de 32 bytes con `crypto.randomBytes(32).toString('hex')` (64 caracteres hex).
2. Se calcula `hash = SHA-256(token)` y se guarda solo el hash en `OneTimeToken.tokenHash`.
3. El token en claro se incluye en el link del email y nunca se persiste.

Al verificar:

1. Se recibe el token por HTTP.
2. Se calcula su SHA-256 y se busca la fila por hash.
3. Si se encuentra, no está usada y no está vencida: se abre una transacción, se marca `usedAt = now()` y se aplica el efecto (verificar email, resetear contraseña). La transacción garantiza que dos llamadas concurrentes con el mismo token solo tendrán éxito una.

## Alternativas consideradas

- **Token en claro con columna `used`**: más simple, pero expone todos los tokens ante un dump de la tabla.
- **bcrypt/argon2**: demasiado lento para verificar (el objetivo es búsqueda por hash, no verificación de contraseña); SHA-256 es suficiente porque el token tiene alta entropía propia.

## Consecuencias

- El token en claro nunca toca la base de datos; los logs tampoco deben registrarlo.
- Se necesita un índice en `OneTimeToken(tokenHash)`.
- La concurrencia (dos usos simultáneos) se resuelve con la transacción atómica de Prisma.
