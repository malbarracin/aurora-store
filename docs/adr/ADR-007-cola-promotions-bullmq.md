# ADR-007: Cola BullMQ `promotions` para eventos y schedulers

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

E4 API necesita:

1. Emitir eventos de dominio (`campaign.started`, `campaign.ended`, `flash_offer.sold_out`, `price.dropped`) hacia E8 y E9.
2. Detectar cuándo una campaña u oferta relámpago cambia de estado (inicio/fin) sin polling en cada request.
3. Descontar stock de oferta relámpago de forma atómica cuando E6 API confirma un pago.

La plataforma base ya usa BullMQ con Redis; el módulo `catalog` define la cola `catalog` con el mismo patrón (ADR-002). Se sigue la misma convención.

## Decisión

El módulo `promotions` define una cola BullMQ llamada **`promotions`** con:

- **`promotions.event`**: emite eventos de dominio hacia otros módulos. `EventsProcessor` los valida y registra.
- **`promotions.campaign-transitions`**: scheduler `upsertJobScheduler` cada 60 s; `CampaignTransitionProcessor` evalúa campañas y ofertas con `starts_at`/`ends_at` próximas y emite los eventos correspondientes.
- **`promotions.csv-import`**: jobs de importación asíncrona de CSV; `CsvImportProcessor` procesa hasta 1 000 filas y reporta errores por fila.
- **`promotions.flash-stock`**: jobs de descuento de stock de oferta relámpago (encolados por E6 API vía endpoint interno).

`defaultJobOptions`: `attempts: 3`, backoff exponencial 1 s (igual que la cola `catalog`).

Un solo `@Processor('promotions')` despacha por `job.name` a los procesadores especializados, siguiendo la convención del módulo `catalog` (decisión de equipo registrada en la memoria).

## Alternativas consideradas

- **Cron NestJS (`@Cron`)**: no persiste entre reinicios; pierde jobs si el proceso cae.
- **Cola separada por tipo de job**: la convención del proyecto es una cola por módulo con despacho interno (ver ADR-002 y memoria del proyecto).
- **Scheduler de Postgres (pg_cron)**: agrega dependencia de extensión; BullMQ ya está disponible.

## Consecuencias

- Variable de entorno: `REDIS_URL` (ya existe).
- El módulo `catalog` y el módulo `promotions` comparten la conexión BullMQ global de `AppModule`; no se duplica configuración.
- Los workers de E8/E9 se suscriben a la cola `promotions` procesando jobs de tipo `promotions.event`.
- El handoff documenta el payload de cada evento.
