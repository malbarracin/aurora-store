# ADR-008: Zona horaria Argentina para activación de campañas

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

Las campañas (Black Friday, Hot Sale, etc.) deben activarse y desactivarse a la hora exacta en zona `America/Argentina/Buenos_Aires` (UTC-3, sin cambio de horario de verano). El criterio CA-4.2 exige que el Black Friday de ejemplo se active exactamente a las 00:00 hora argentina, verificable con reloj simulado.

Los timestamps en la base de datos se guardan en UTC (convención de Postgres con `timestamptz`).

## Decisión

- Todos los `starts_at` / `ends_at` se almacenan en UTC con tipo `timestamptz` en Postgres.
- Las API de gestión reciben y devuelven ISO-8601 con offset explícito (`-03:00`) o UTC; el motor convierte internamente a UTC para comparar.
- La lógica de activación usa la librería **`date-fns-tz`** (ya disponible en el monorepo) para parsear con zona y convertir a UTC antes de comparar con `new Date()` (UTC).
- El scheduler de transiciones (`promotions.campaign-transitions`) evalúa con `new Date()` en UTC; la comparación es siempre UTC vs. UTC.
- Para pruebas, `CampaignTransitionProcessor` acepta una función `getNow` inyectable (clock injection) que por defecto retorna `new Date()`.

## Alternativas consideradas

- **Guardar `starts_at` como texto con offset**: pierde el soporte nativo de índices temporales en Postgres.
- **Usar `luxon` en lugar de `date-fns-tz`**: `date-fns-tz` ya está en las dependencias del monorepo; no se agrega otra librería.

## Consecuencias

- El motor nunca compara timestamps con `new Date().toLocaleString('es-AR')` ni con string manipulation.
- La semilla genera el Black Friday de ejemplo con `starts_at` en UTC equivalente a `00:00 America/Argentina/Buenos_Aires`.
- El tester puede inyectar un reloj simulado para verificar CA-4.2 sin esperar la fecha real.
