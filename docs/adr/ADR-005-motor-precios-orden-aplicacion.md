# ADR-005: Orden de aplicación de descuentos en el motor de precios

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

E4 API debe aplicar varios tipos de descuento sobre un mismo producto o carrito. La combinación no trivial de descuentos directos, promociones por cantidad, cupones y reglas de envío requiere un orden fijo para que el resultado sea determinístico y auditable.

La decisión ya fue acordada en la memoria del proyecto: precio de lista → mejor descuento directo (gana el mayor, no se suman) → promoción por cantidad → cupón → envío.

## Decisión

El motor aplica los descuentos en este orden fijo:

1. **Precio de lista** (`price_list`): valor en centavos desde E3 API.
2. **Mejor descuento directo vigente**: se evalúan todos los descuentos directos (producto, variante, categoría, colección, campaña) y gana el mayor porcentaje o monto; no se acumulan entre sí.
3. **Promoción por cantidad** (3x2, 2° al 50 %): se aplica sobre el precio ya descontado en el paso 2.
4. **Cupón**: se aplica sobre el subtotal después de los pasos 2 y 3, salvo que la campaña esté marcada como `non_combinable`.
5. **Envío**: el umbral de envío gratis se mide sobre el subtotal después de los pasos 2 y 3, antes del cupón (RN-15).

El precio final nunca baja del 10 % del precio de lista (tope RN-3).

El desglose completo (`breakdown`) se devuelve en cada respuesta para trazabilidad y auditoría.

## Alternativas consideradas

- **Acumular descuentos directos**: se descartó porque favorece combinaciones inadvertidas de campañas y descuentos de categoría, generando precios imprevistos.
- **Aplicar cupón antes que las promociones por cantidad**: genera diferencias según qué se aplica primero; la convención del retail es aplicar promociones de precio antes de los cupones.

## Consecuencias

- El motor nunca precisa heurísticas; cualquier nuevo tipo de descuento se ubica en un paso del orden.
- Los tests pueden verificar el orden como invariante independiente del valor.
- El campo `breakdown` hace auditable cada paso.
