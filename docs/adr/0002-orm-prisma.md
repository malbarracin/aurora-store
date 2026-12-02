# ADR-0002: ORM — Prisma 7 (estable)

- **Estado:** aceptada
- **Fecha:** 2026-12-01

## Contexto

La API necesita un ORM para trabajar con PostgreSQL 17. Hay que decidir cuál y en qué versión.

## Decisión

Se usa **Prisma 7.10.1** (última versión estable GA al momento de escribir esta especificación). Se descartan las versiones 8.x que están en RC.

## Alternativas consideradas

| Alternativa | Motivo de descarte |
| --- | --- |
| Prisma 8.x (RC) | Está en release candidate; puede tener cambios que rompen antes del GA. Se migra a Prisma 8 cuando sea GA mediante un ADR de reemplazo. |
| Drizzle ORM | Type-safe y más liviano, pero su ecosistema de migraciones es menos maduro que Prisma y el equipo conoce más Prisma. |
| TypeORM | Más antiguo y con deuda técnica conocida en el manejo de tipos. Prisma tiene mejor DX y tipos más seguros. |
| Kysely (query builder) | No es un ORM completo; requiere más código boilerplate para migraciones. |

## Consecuencias

- El esquema vive en `apps/api/prisma/schema.prisma`; las migraciones en `apps/api/prisma/migrations/`.
- Cada módulo agrega sus modelos al mismo `schema.prisma` y corre `pnpm db:migrate` para generar su migración.
- Las pruebas de integración usan Testcontainers para levantar PostgreSQL real (ver ADR-0004).
- Cuando Prisma 8 sea GA, se actualiza `prisma` y `@prisma/client` a la misma versión y se deja un ADR que reemplaza a éste.
