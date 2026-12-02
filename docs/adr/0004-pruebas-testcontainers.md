# ADR-0004: Pruebas de datos — Testcontainers con PostgreSQL real

- **Estado:** aceptada
- **Fecha:** 2026-12-01

## Contexto

Las pruebas de integración de la API tienen que verificar el comportamiento real contra una base de datos. Hay que decidir si se usa una base real en contenedor, una base en memoria, o mocks.

## Decisión

Se usa **Testcontainers** (`testcontainers@12.2.2`) para levantar una instancia de PostgreSQL real en cada suite de pruebas. No se usan mocks de base de datos ni bases en memoria (como SQLite).

## Alternativas consideradas

| Alternativa | Motivo de descarte |
| --- | --- |
| SQLite en memoria (para tests) | El esquema usa características de PostgreSQL (tipos JSON, full-text, transacciones con `FOR UPDATE`). SQLite no garantiza que el comportamiento en test sea el mismo que en producción. |
| Mock de Prisma Client | Los mocks no prueban las queries reales; errores de constraint, índices o transacciones pasan desapercibidos. |
| Base compartida de test | Genera acoplamiento entre suites y problemas de datos sucios en paralelo. Testcontainers da aislamiento por suite. |
| Docker Compose en CI | Testcontainers levanta el contenedor desde el código, sin configuración de CI adicional; más portable. |

## Consecuencias

- Cada suite de integración arranca con una instancia fresca de PostgreSQL; al terminar, el contenedor se destruye.
- La primera ejecución puede tardar más si la imagen de PostgreSQL no está en caché local (costo aceptado).
- El CI necesita Docker disponible; GitHub Actions lo provee por defecto.
- Las pruebas de integración corren contra `postgres:17.4-alpine` (misma imagen que docker-compose.yml).
- Las pruebas unitarias no necesitan base de datos y no usan Testcontainers.
