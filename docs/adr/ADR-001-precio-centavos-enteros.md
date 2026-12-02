# ADR-001: Precio en centavos enteros (Int)

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

Los requerimientos del analista para E3 API describen `price_list` como `decimal(12,2)`. Sin embargo, la convención del proyecto Aurora Store (Notion, sección "Convenciones técnicas") establece que el dinero se guarda en **centavos enteros** en la base de datos. El tipo `DECIMAL` en PostgreSQL agrega complejidad de redondeo y la representación de punto flotante en JavaScript puede introducir errores en comparaciones y sumas.

## Decisión

El campo `price_list` y cualquier otro campo monetario en el catálogo se almacena como `Int` en Prisma (`INTEGER` en PostgreSQL), representando centavos de peso argentino (ARS). Ejemplo: $12.999,00 ARS = `1299900`. La conversión a moneda legible ocurre solo en la capa de presentación (frontend) usando `Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' })`.

Los filtros de precio en la API (`min_price`, `max_price`) también reciben centavos enteros.

## Alternativas consideradas

- **`DECIMAL(12,2)`**: más legible para humanos en SQL, pero introduce complejidad de redondeo y el driver de Prisma lo devuelve como `string` en JavaScript, requiriendo conversión manual.
- **`Float`**: impreciso para cálculos financieros; descartado.

## Consecuencias

- El contrato OpenAPI documenta que todos los precios son enteros (centavos ARS).
- El tipo `ProductCard.price_list` en `packages/contracts/src/catalog/` es `number`.
- La semilla usa centavos: un producto de $12.999 se inicializa con `price_list: 1299900`.
- La discrepancia con los requerimientos (que dicen `decimal(12,2)`) queda resuelta aquí; los requerimientos no se modifican.
