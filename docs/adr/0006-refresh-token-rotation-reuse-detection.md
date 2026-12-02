# ADR-0006: Rotación del refresh_token con detección de reutilización

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

El `refresh_token` vive 30 días, lo que lo convierte en el activo más sensible del flujo de sesión. Si un token de renovación válido es robado, el atacante puede mantener acceso indefinidamente renovándolo. La detección de reutilización es el mecanismo estándar para detectar ese escenario.

## Decisión

En cada llamada a `POST /auth/refresh`:

1. Se busca la fila de `RefreshToken` por hash del token recibido.
2. Si existe y está activa: se genera un nuevo par de tokens, se rota (`revokedAt = now()`) el token anterior y se emite el nuevo. El token anterior no sirve más.
3. Si existe pero ya fue rotada (`revokedAt != null`): se trata como posible robo de sesión. Se invalidan **todos** los `RefreshToken` activos de la cuenta y se devuelve 401. El cliente debe loguearse de nuevo.
4. Si no existe: se devuelve 401 directamente.

El hash del token se calcula con SHA-256 (sin sal; el token ya tiene entropía suficiente por ser un UUID v4 de 128 bits de aleatoriedad).

## Alternativas consideradas

- **Solo rechazar la reutilización sin invalidar toda la sesión**: detiene el ataque para ese token pero no cierra la sesión del atacante si ya obtuvo un token rotado exitosamente.
- **Almacenar el token en claro**: expone todos los tokens si hay un volcado de la tabla.

## Consecuencias

- La tabla `RefreshToken` crece con una fila por sesión activa; se requiere un job de limpieza periódico de filas expiradas (`revokedAt IS NOT NULL OR expiresAt < now()`).
- El cliente puede recibir un 401 inesperado si dos pestañas llaman a `/auth/refresh` simultáneamente (condición de carrera). Se resuelve con un mutex client-side en la implementación del frontend.
- Se requiere un índice en `RefreshToken(tokenHash)` para las búsquedas.
