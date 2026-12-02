# ADR-0005: Tokens de sesión en cookies httpOnly

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

La API de Aurora Store necesita emitir tokens de acceso (15 min) y de renovación (30 días) a los clientes. Las opciones habituales son devolverlos en el cuerpo de la respuesta (almacenados por el cliente en `localStorage` o `sessionStorage`) o en cookies `httpOnly`.

## Decisión

Los tokens viajan exclusivamente en cookies `httpOnly, Secure, SameSite=Lax`. El cliente nunca accede al valor del token desde JavaScript.

- `access_token`: cookie con `maxAge=15min`, `httpOnly`, `Secure`, `SameSite=Lax`, `Path=/`.
- `refresh_token`: cookie con `maxAge=30days`, `httpOnly`, `Secure`, `SameSite=Lax`, `Path=/auth/refresh` (scope reducido para limitar exposición).

La estrategia JWT extrae el `access_token` de la cookie con `ExtractJwt.fromExtractors([fromCookie('access_token')])`.

## Alternativas consideradas

- **Tokens en body / `localStorage`**: expone los tokens a XSS; cualquier script inyectado puede exfiltrarlos.
- **Authorization header con tokens en memory**: válido para SPAs puras, pero requiere implementación custom en el cliente y se pierde en recarga; agrega complejidad sin beneficio en este stack.

## Consecuencias

- El módulo necesita `cookie-parser` como middleware en NestJS.
- El módulo necesita la variable `JWT_SECRET` y `COOKIE_DOMAIN` en el env.
- Las pruebas de integración deben verificar que las cookies están presentes en la respuesta y tienen los atributos correctos.
- El frontend no puede leer ni adjuntar los tokens manualmente; las llamadas `fetch` deben ir con `credentials: 'include'`.
