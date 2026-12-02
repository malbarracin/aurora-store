# ADR-002: Cola BullMQ `catalog` para indexación y eventos

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

El módulo de catálogo necesita dos tipos de trabajo asincrónico:
1. Indexar documentos en Meilisearch cuando un producto cambia (indexación).
2. Publicar eventos de dominio (`product.updated`, `stock.changed`, `stock.back_in_stock`) para que otros módulos los consuman.

La plataforma base (E1) ya incluye BullMQ sobre Redis. E2 API usa una cola llamada `accounts`. Hay que decidir si usar una sola cola `catalog` para todo o separar indexación de eventos.

## Decisión

Usar **una sola cola BullMQ llamada `catalog`** con job names distintos para diferenciar el tipo de trabajo:
- Job `catalog.index` — indexa o elimina un documento de Meilisearch.
- Job `catalog.event` — publica un evento de dominio en la misma cola para que workers suscritos lo procesen.

Los reintentos para `catalog.index` usan backoff exponencial con un máximo de 3 intentos. Los jobs `catalog.event` se replican en la misma cola; los consumidores (E9 API, etc.) se suscriben a la cola `catalog` filtrando por nombre de job.

## Alternativas consideradas

- **Cola separada por tipo** (`catalog-index`, `catalog-events`): más aislamiento pero agrega configuración. Con el volumen esperado (< 1.000 productos en el piloto) no justifica la complejidad adicional.
- **Redis Pub/Sub** para eventos: no persiste mensajes; si un consumidor está caído, pierde el evento. BullMQ garantiza al-menos-una-entrega.

## Consecuencias

- El módulo `CatalogModule` declara un único `BullModule.registerQueue({ name: 'catalog' })`.
- Todos los workers del módulo son processors de la cola `catalog`.
- El job de expiración de reservas usa un job periódico (`catalog.expire-reservations`) con `repeat: { every: 60_000 }`.
- Otros módulos que consuman los eventos se suscriben también a la cola `catalog` como processors de tipo `catalog.event`.
