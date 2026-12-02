# Operación local — Catálogo (E3 API)

Tareas diarias para operar el catálogo en desarrollo: semilla, búsqueda, Meilisearch, cola BullMQ y reservas de stock. Contrato y rutas: [`docs/handoff/catalog-api.md`](../handoff/catalog-api.md).

Requisitos previos: `.env` desde `.env.example`, `docker compose up -d --wait`, migraciones (`pnpm db:migrate`) y API en marcha (`pnpm dev` o `pnpm --filter @aurora/api dev`).

## 1. Semilla de catálogo

```sh
pnpm seed:catalog
```

Equivalente: `pnpm db:seed` (vía `apps/api/prisma/seed.ts`).

Respuesta esperada: termina sin error; crea o actualiza 60 productos published (15 por categoría Mujer / Hombre / Niños / Accesorios), variantes con stock, fotos PNG en MinIO bucket `catalog`, e indexa en Meilisearch de forma síncrona además de encolar `catalog.index`.

Comprobación rápida:

```sh
curl -s 'http://localhost:4000/categories' | jq '.items | length'
# → 4

curl -s 'http://localhost:4000/products?limit=1' | jq '.total'
# → 60 (tras semilla limpia)
```

## 2. Probar búsqueda y tipografía tolerante

Con la API en el puerto 4000:

```sh
curl -s 'http://localhost:4000/search?q=zapatila%20negra' | jq '{ total, names: [.items[].name] }'
```

Esperado: `total` > 0 y nombres de zapatillas negras pese al error de tipeo (`zapatila`).

Sinónimos (`remera` ↔ `camiseta`):

```sh
curl -s 'http://localhost:4000/search?q=camiseta' | jq '.total'
curl -s 'http://localhost:4000/search/autocomplete?q=zap' | jq '.suggestions'
```

Autocompletado exige `q` con al menos 2 caracteres; máximo 5 sugerencias.

## 3. Verificar el índice Meilisearch

Salud del servicio:

```sh
curl -s -H "Authorization: Bearer masterKey" 'http://localhost:7700/health'
# → {"status":"available"}
```

Estadísticas del índice `products` (la clave coincide con `MEILISEARCH_API_KEY` del `.env`):

```sh
curl -s -H "Authorization: Bearer masterKey" \
  'http://localhost:7700/indexes/products/stats' | jq '{ numberOfDocuments, isIndexing }'
```

Tras la semilla: `numberOfDocuments` = 60, `isIndexing` = false.

Búsqueda directa en Meilisearch (sin pasar por la API):

```sh
curl -s -H "Authorization: Bearer masterKey" \
  -H 'Content-Type: application/json' \
  'http://localhost:7700/indexes/products/search' \
  -d '{"q":"zapatila negra","filter":["status = published"]}' | jq '{ estimatedTotalHits, hits: [.hits[].name] }'
```

Settings (sinónimos y atributos filtrables):

```sh
curl -s -H "Authorization: Bearer masterKey" \
  'http://localhost:7700/indexes/products/settings' | jq '{ synonyms, filterableAttributes, searchableAttributes }'
```

## 4. Reindexar un producto a mano

La API no expone un endpoint público de reindexación. Opciones:

### A. Publicar o tocar el producto (encola `catalog.index`)

Con cookie de admin:

```sh
curl -X PATCH "http://localhost:4000/admin/products/<product-id>/publish" \
  -b 'access_token=<jwt-admin>'
```

Cualquier cambio de admin que encole indexación (publicar, archivar, editar variante, ajustar stock, fotos) también dispara el worker.

### B. Encolar el job en Redis / BullMQ desde Node

Con Compose y la API deteniéndose un momento (o con Redis accesible), desde la raíz:

```sh
pnpm --filter @aurora/api exec node --input-type=module -e '
import { Queue } from "bullmq";
const q = new Queue("catalog", { connection: { host: "127.0.0.1", port: 6379 } });
await q.add("catalog.index", { product_id: process.env.PRODUCT_ID }, {
  attempts: 3,
  backoff: { type: "exponential", delay: 1000 },
});
console.log("enqueued catalog.index", process.env.PRODUCT_ID);
await q.close();
'
```

Definí `PRODUCT_ID` con el UUID del producto. El worker debe estar vivo (`pnpm dev`) para procesarlo.

### C. Re-sembrar (reindexa los 60)

```sh
pnpm seed:catalog
```

La semilla es idempotente por slug/SKU e indexa síncrono en Meilisearch.

## 5. Ver la cola BullMQ (`catalog`)

Compose expone Redis en `localhost:6379`. Prefijo por defecto de BullMQ: `bull`.

Listar claves de la cola:

```sh
docker compose exec redis redis-cli KEYS 'bull:catalog:*'
```

Contadores útiles:

```sh
docker compose exec redis redis-cli LLEN bull:catalog:wait
docker compose exec redis redis-cli LLEN bull:catalog:active
docker compose exec redis redis-cli ZCARD bull:catalog:delayed
docker compose exec redis redis-cli ZCARD bull:catalog:failed
docker compose exec redis redis-cli GET bull:catalog:meta
```

Jobs fallidos (ids):

```sh
docker compose exec redis redis-cli ZRANGE bull:catalog:failed 0 -1
```

Scheduler de expiración de reservas (cada 60 s, job `catalog.expire-reservations`):

```sh
docker compose exec redis redis-cli KEYS 'bull:catalog:*repeat*'
docker compose exec redis redis-cli KEYS 'bull:catalog:*scheduler*'
```

Logs del worker: salen en el proceso de la API (`IndexingProcessor`, `EventsProcessor`, `ExpirationProcessor`). No hay contenedor `api` en Compose.

Pruebas unitarias/integración de workers:

```sh
pnpm --filter @aurora/api exec vitest run --pool=threads src/modules/catalog/workers
```

## 6. Diagnosticar reservas de stock

TTL de reserva pending: **15 minutos**. El job `catalog.expire-reservations` corre cada 60 s y libera `stock_reserved`.

Consultar en PostgreSQL (credenciales de `.env`; por defecto usuario/db `aurora`):

```sh
docker compose exec postgres psql -U aurora -d aurora_dev -c "
SELECT id, variant_id, quantity, status, expires_at, created_at
FROM \"StockReservation\"
ORDER BY created_at DESC
LIMIT 20;
"
```

Reservas pending vencidas que aún no procesó el worker:

```sh
docker compose exec postgres psql -U aurora -d aurora_dev -c "
SELECT id, variant_id, quantity, expires_at
FROM \"StockReservation\"
WHERE status = 'pending' AND expires_at < NOW();
"
```

Stock de una variante:

```sh
docker compose exec postgres psql -U aurora -d aurora_dev -c "
SELECT id, sku, stock_on_hand, stock_reserved,
       (stock_on_hand - stock_reserved) AS available
FROM \"Variant\"
WHERE id = '<variant-uuid>';
"
```

Probar reserve / confirm / release (header interno = `INTERNAL_API_SECRET`):

```sh
curl -s -X POST http://localhost:4000/internal/stock/reserve \
  -H 'Content-Type: application/json' \
  -H 'X-Internal-Token: changeme-internal-secret' \
  -d '{"variant_id":"<uuid>","quantity":1,"order_id":"diag-001"}' | jq .

curl -s -X POST http://localhost:4000/internal/stock/confirm/<reservation_id> \
  -H 'X-Internal-Token: changeme-internal-secret' | jq .

curl -s -X POST http://localhost:4000/internal/stock/release/<reservation_id> \
  -H 'X-Internal-Token: changeme-internal-secret' | jq .
```

`409` = stock insuficiente o reserva no pending / ya expirada. Esos endpoints no figuran en OpenAPI público.

## 7. Salud y readiness del catálogo

```sh
curl -s http://localhost:4000/health | jq .
curl -s http://localhost:4000/health/ready | jq .
# ready → {"status":"ok","checks":{"db":"ok","redis":"ok","meilisearch":"ok"}}
```

Si `meilisearch` está en `error`, revisá Compose y `MEILISEARCH_HOST` / `MEILISEARCH_API_KEY`.

## 8. Fotos en MinIO

Consola: http://localhost:9001 (usuario/clave de `.env`, por defecto `minioadmin` / `minioadmin`).  
Bucket: `catalog` (o `MINIO_CATALOG_BUCKET`). Claves: `products/<product_id>/<uuid>.<ext>`.

```sh
curl -s -f http://localhost:9000/minio/health/live && echo ok
```

## Problemas frecuentes

Ver también [`docs/instalacion/problemas-comunes.md`](../instalacion/problemas-comunes.md).

| Síntoma | Qué mirar |
| --- | --- |
| `/search` vacío tras semilla | `indexes/products/stats`; API en marcha; re-correr `pnpm seed:catalog` |
| Tipografía no corrige | Settings de Meilisearch; API reescribió OpenAPI pero el índice sigue bien |
| Cola no avanza | `pnpm dev` caído; `LLEN bull:catalog:wait` crece; keys `failed` |
| Reservas pending eternas | Worker / scheduler; filas con `expires_at < NOW()` |
| `openapi.json` de `/search` sin parámetros | No dejar `pnpm --filter @aurora/api dev` y luego `verify` sin regenerar bien; cerrá el dev antes de verify |
