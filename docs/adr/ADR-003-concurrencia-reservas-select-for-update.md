# ADR-003: Concurrencia de reservas con `SELECT FOR UPDATE` en Prisma

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

Dos peticiones simultáneas de reserva de la última unidad de una variante no pueden ambas tener éxito. El stock disponible (`stock_on_hand - stock_reserved`) nunca puede ser negativo. Se necesita un mecanismo que garantice que solo una de las dos reservas simultáneas se apruebe.

La decisión ya fue tomada por el equipo (ver memoria del proyecto): "la concurrencia se resuelve con SELECT FOR UPDATE en Prisma (transacción atómica)".

## Decisión

La operación de reserva usa una **transacción Prisma** con `$transaction` y ejecuta un `SELECT FOR UPDATE` sobre la fila de `Variant` antes de actualizar `stock_reserved`. El flujo es:

```
BEGIN;
  SELECT * FROM "Variant" WHERE id = $1 FOR UPDATE;  -- bloquea la fila
  -- verificar stock_on_hand - stock_reserved >= quantity
  -- si no alcanza: ROLLBACK + lanzar error 409
  UPDATE "Variant" SET stock_reserved = stock_reserved + $quantity WHERE id = $1;
  INSERT INTO "StockReservation" (...);
COMMIT;
```

En Prisma 7.x esto se implementa con `prisma.$transaction(async (tx) => { ... })` y un raw query para el `FOR UPDATE`:

```ts
const variant = await tx.$queryRaw<Variant[]>`
  SELECT * FROM "Variant" WHERE id = ${variantId} FOR UPDATE
`;
```

## Alternativas consideradas

- **Optimistic locking con `version`**: agrega una columna `version` a `Variant` y reintenta si hay conflicto. Más complejo de implementar y puede requerir varios reintentos bajo alta concurrencia.
- **Redis SETNX**: lock distribuido sobre la clave `lock:stock:<variantId>`. Efectivo, pero agrega una dependencia de Redis para un caso de uso que ya tiene solución en la base de datos.
- **Columna `stock_available` calculada con trigger**: agrega complejidad en la base de datos y sale del ORM.

## Consecuencias

- El endpoint `POST /internal/stock/reserve` responde más lento bajo contención alta (el lock serializa las escrituras sobre la misma variante), pero la carga esperada en el piloto es baja.
- El test de concurrencia (CA-9.1) lanza dos requests simultáneos y verifica que exactamente uno recibe 200 y el otro 409.
- La función de reserva vive en `StockService` dentro del módulo `catalog`.
