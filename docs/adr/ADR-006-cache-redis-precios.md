# ADR-006: Caché Redis para precios calculados

- **Estado:** aceptada
- **Fecha:** 2026-12-02

## Contexto

El motor de precios puede recibir batches de hasta 50 productos por llamada y picos de tráfico durante campañas como Black Friday. Calcular descuentos desde la base de datos en cada request genera latencia innecesaria cuando los descuentos no cambian entre llamadas.

Los requisitos no funcionales exigen < 50 ms p95 con caché y < 200 ms p95 sin caché para `POST /pricing/products`.

## Decisión

Los precios calculados se almacenan en Redis con estas claves y TTLs:

- Precio de producto/variante: `pricing:product:<product_id>:<variant_id|_>` → TTL 60 s.
- Precio de carrito: no se cachea (depende de ítems, cupón y código postal dinámicos).
- Campañas activas: `pricing:campaigns:active` → TTL 30 s.
- Ofertas relámpago activas: `pricing:flash:<flash_offer_id>` → TTL 10 s (el stock cambia seguido).

**Invalidación explícita**: al crear o editar un descuento, cupón, campaña u oferta relámpago desde el backoffice, el servicio borra las claves afectadas (`DEL` por patrón o por ID). Esto garantiza que `PATCH /admin/discounts/:id` refleje el cambio en la siguiente llamada (CA-6.7).

**Redis caído**: el motor calcula en frío y responde normalmente; loguea `warn` con `correlationId`. No es error de negocio.

## Alternativas consideradas

- **TTL muy largo (> 5 min) sin invalidación explícita**: descarta por inconsistencia durante ediciones en backoffice.
- **Cache-aside en la capa de servicio sin Redis (memoria del proceso)**: incompatible con múltiples instancias de la API y se pierde al reiniciar.
- **Cache solo en Meilisearch (precio indexado)**: el precio indexado se desactualiza rápido; ya fue descartado en ADR-004.

## Consecuencias

- Nueva variable de entorno: `REDIS_URL` (ya existe desde la plataforma base).
- El servicio `PromotionsCacheService` encapsula `get`/`set`/`del` de Redis con manejo de errores.
- El tester puede inyectar un mock de Redis para probar el flujo "caché caída".
