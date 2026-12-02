# ADR-0003: Framework API — NestJS 11

- **Estado:** aceptada
- **Fecha:** 2026-12-01

## Contexto

La API necesita un framework para Node.js con TypeScript. Hay que decidir cuál y en qué versión.

## Decisión

Se usa **NestJS 11.2.12**. El ítem E1 lo especifica explícitamente. NestJS 12 (lanzado en agosto 2026) no fue seleccionado porque el ítem fija la versión mayor 11.

## Alternativas consideradas

| Alternativa | Motivo de descarte |
| --- | --- |
| NestJS 12 | Fue lanzado pero el backlog del proyecto fija NestJS 11. Para migrar se requiere un ítem explícito y un ADR de reemplazo. |
| Express + OpenAPI (bare) | No tiene inyección de dependencias, módulos ni convenciones de proyecto; el boilerplate que se ahorraría con NestJS hay que escribirlo a mano. |
| Fastify standalone | Más rápido, pero sin el sistema de módulos de NestJS que todos los equipos van a usar para enchufar sus módulos. |
| Hono | Moderno y liviano, pero sin el ecosistema de decoradores y el andamiaje de módulos que el equipo necesita. |

## Consecuencias

- Todos los módulos de negocio (E2–E19) usan el sistema de módulos de NestJS (`@Module`, `@Injectable`, `@Controller`).
- El adaptador es Express (`@nestjs/platform-express`); se puede migrar a Fastify en el futuro sin cambiar los módulos.
- Las dependencias `@nestjs/config@4.0.4`, `@nestjs/swagger@11.4.8`, `@nestjs/throttler@6.8.0` y `@nestjs/bullmq@11.0.5` son las últimas versiones compatibles con NestJS 11.
- Si se migra a NestJS 12 en el futuro, actualizar `@nestjs/config` a `12.x`, `@nestjs/swagger` a `12.x` y `@nestjs/bullmq` a `12.x`.
