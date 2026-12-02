# Handoff de plataforma

Este documento fija cómo sumar una unidad de funcionalidad a la plataforma base. La tienda usa Next.js 16 en `apps/web`, el backoffice usa Next.js 16 en `apps/admin` y la API usa NestJS 11 en `apps/api`. Los contratos compartidos viven en `packages/contracts`.

Todas las rutas nuevas usan el contrato de error estándar:

```json
{
  "code": "BAD_REQUEST",
  "message": "Descripción legible",
  "correlationId": "uuid",
  "details": {}
}
```

No modifiques el filtro global de errores salvo que el criterio de un módulo lo requiera.

## Levantar todo

Desde la raíz:

| Paso | Comando | Resultado esperado |
| --- | --- | --- |
| Configurar variables | `cp .env.example .env` en Linux/macOS; `Copy-Item .env.example .env` en PowerShell | Existe `.env` sin secretos reales |
| Levantar servicios | `docker compose up -d --wait` | PostgreSQL, Redis, Meilisearch, MinIO y Mailpit quedan sanos |
| Instalar paquetes | `pnpm install --frozen-lockfile` | Dependencias y postinstales terminan sin error |
| Migrar | `pnpm db:migrate` | Prisma aplica las migraciones pendientes |
| Sembrar | `pnpm db:seed` | La semilla termina; puede quedar vacía si el módulo aún no tiene datos |
| Iniciar todo | `pnpm dev` | API en `4000`, tienda en `3000` y backoffice en `3001` |

## URLs y puertos

| Pieza | URL | Uso |
| --- | --- | --- |
| API | http://localhost:4000 | Servicios HTTP |
| Salud | http://localhost:4000/health | Estado de PostgreSQL y Redis |
| OpenAPI | http://localhost:4000/docs | Swagger interactivo |
| OpenAPI JSON | `apps/api/openapi.json` | Documento versionado generado al iniciar |
| Tienda | http://localhost:3000 | Aplicación Next.js pública |
| Backoffice | http://localhost:3001 | Aplicación Next.js administrativa |
| PostgreSQL | `localhost:5432` | Base de datos |
| Redis | `localhost:6379` | Colas y caché |
| Meilisearch | http://localhost:7700 | Búsqueda |
| MinIO | http://localhost:9000 | API S3 |
| Consola MinIO | http://localhost:9001 | Administración local |
| Mailpit | http://localhost:8025 | Bandeja de correo local |

## Ejemplo mínimo: módulo `catalog`

El siguiente módulo muestra el flujo completo y queda visible en OpenAPI sin tocar otra funcionalidad. Usa nombres en inglés o español coherentes con el módulo y reemplaza `catalog` por el nombre real.

### 1. Crear el contrato

Agregar a `packages/contracts/src/catalog.ts`:

```ts
import { z } from 'zod';

export const CatalogStatusSchema = z.object({
  status: z.literal('available'),
});

export type CatalogStatus = z.infer<typeof CatalogStatusSchema>;
```

Exportarlo en `packages/contracts/src/index.ts`:

```ts
export * from './catalog.js';
```

### 2. Crear el módulo NestJS

Agregar `apps/api/src/modules/catalog/catalog.controller.ts`:

```ts
import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';

@ApiTags('catalog')
@Controller('catalog')
export class CatalogController {
  @Get('status')
  @ApiOkResponse({ description: 'Catalog is available' })
  getStatus(): { status: 'available' } {
    return { status: 'available' };
  }
}
```

Agregar `apps/api/src/modules/catalog/catalog.module.ts`:

```ts
import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';

@Module({
  controllers: [CatalogController],
})
export class CatalogModule {}
```

Registrarlo en `apps/api/src/app.module.ts` junto a los demás imports:

```ts
import { CatalogModule } from './modules/catalog/catalog.module';

@Module({
  imports: [
    // configuraciones existentes
    CatalogModule,
  ],
})
export class AppModule {}
```

### 3. Agregar tablas Prisma

Solo si el módulo necesita persistencia. Agregar el modelo a `apps/api/prisma/schema.prisma`:

```prisma
model CatalogItem {
  id        String   @id @default(cuid())
  name      String
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
```

Crear la migración desde la raíz:

```sh
pnpm db:migrate --name catalog
```

No uses `prisma db push` para cambios que deban conservar datos. Revisa `apps/api/prisma/migrations/<fecha>_<nombre>/migration.sql` antes de confirmar.

Si el módulo solo consulta servicios externos, no agregues un modelo vacío. Si necesita semillas, actualizar `apps/api/prisma/seed.ts` y ejecutar `pnpm db:seed`.

### 4. Verificar la API

Desde la raíz:

```sh
pnpm --filter @aurora/api build
docker compose up -d --wait postgres redis
node scripts/generate-openapi.cjs
curl --fail http://localhost:4000/catalog/status
```

Resultados esperados:

- `apps/api/dist/main.js` se compila.
- `apps/api/openapi.json` contiene `"/catalog/status"`.
- La petición responde `{"status":"available"}`.

Para verificar manualmente con la API de desarrollo:

```sh
pnpm dev
curl --fail http://localhost:4000/catalog/status
```

## Crear una feature en la tienda

Crear `apps/web/src/features/catalog/catalog-client.ts`:

```ts
import type { CatalogStatus } from '@aurora/contracts';

export async function getCatalogStatus(): Promise<CatalogStatus> {
  const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
  const response = await fetch(new URL('/catalog/status', baseUrl), { cache: 'no-store' });

  if (!response.ok) {
    throw new Error(`La API respondió con estado ${response.status}`);
  }

  return response.json();
}
```

Crear `apps/web/src/features/catalog/CatalogStatus.tsx`:

```tsx
import { getCatalogStatus } from './catalog-client';

export async function CatalogStatus() {
  const catalog = await getCatalogStatus();
  return <p>Catálogo: {catalog.status}</p>;
}
```

Usarlo desde `apps/web/src/app/page.tsx`:

```tsx
import { CatalogStatus } from '../features/catalog/CatalogStatus';
```

## Crear una feature en el backoffice

Repetir el mismo contrato y el mismo cliente tipado en `apps/admin/src/features/catalog/catalog-client.ts`, usando `NEXT_PUBLIC_API_URL`. Crear el componente en `apps/admin/src/features/catalog/CatalogStatus.tsx` y mostrarlo desde `apps/admin/src/app/page.tsx`.

La UI debe distinguir carga, éxito y error. Reutiliza `ErrorSchema` para validar respuestas 4xx/5xx y conserva `correlationId` en logs y errores visibles.

Ejemplo de comprobación:

```sh
pnpm --filter @aurora/web build
pnpm --filter @aurora/admin build
curl --fail http://localhost:3000
curl --fail http://localhost:3001
```

## Sumar una migración y semillas

1. Cambiar `apps/api/prisma/schema.prisma`.
2. Ejecutar `pnpm db:migrate --name <descripcion>`.
3. Revisar el SQL generado y confirmar que contiene la migración esperada.
4. Cambiar `apps/api/prisma/seed.ts` solo si el módulo necesita datos de arranque.
5. Ejecutar `pnpm db:seed`.
6. Ejecutar `pnpm test`, porque las pruebas de integración deben comprobar PostgreSQL real.

Las migraciones versionadas son la fuente de verdad. No borres ni editas una migración ya aplicada en otra rama.

## Sumar un trabajo de cola

Crear o ampliar un módulo BullMQ bajo `apps/api/src/modules/<módulo>`. Registrar la cola con `BullModule.registerQueue({ name: '<cola>' })`, usar `@Processor('<cola>')` y `WorkerHost.process`.

El productor inyecta `Queue` y usa `queue.add(<tipo>, <datos>, { attempts: 3, backoff: { type: 'exponential', delay: 1000 }, removeOnFail: false })`.

No uses datos sensibles en el payload del trabajo. Incluye `correlationId` para correlacionar logs.

Verificación:

```sh
docker compose up -d --wait redis
pnpm --filter @aurora/api test
```

## Sumar una variable

1. Agregarla a `apps/api/src/config/env.ts` con Zod y valor por defecto solo si el programa lo permite.
2. Agregar el nombre y el valor de ejemplo a `.env.example`.
3. Si Docker Compose la usa, declarar `${VARIABLE:?Falta VARIABLE en .env (copiá .env.example a .env)}`.
4. Compartir opciones comunes desde `packages/config`, no copiar archivos `.env`.
5. Reiniciar el proceso de desarrollo después de cambiarla.

Comprobar:

```sh
docker compose config
pnpm --filter @aurora/api typecheck
```

## Sumar un servicio de apoyo

Agregar el servicio a `docker-compose.yml` con:

- imagen con versión fija o digest;
- usuario sin privilegios;
- puerto publicado solo en `127.0.0.1`;
- variables obligatorias con `${VAR:?mensaje}`;
- volumen con nombre si necesita persistencia;
- healthcheck que devuelva `0` cuando esté listo.

Levantar y comprobar:

```sh
docker compose up -d --wait
docker compose ps
docker compose logs --tail=100 <servicio>
docker compose down
```

Para resetear únicamente los datos del servicio, usar `docker compose down -v` solo en desarrollo local.

## Convenciones

- **Error:** `code`, `message`, `correlationId` y `details` opcional. El filtro global ya genera el formato.
- **Paginación:** `page`, `pageSize`, `data` y `total`. `page` y `pageSize` son positivos; `total` no puede ser negativo.
- **Dinero:** entero menor (`amount`) más código ISO 4217 (`currency`). En entornos EUR el importe `1250` representa 12.50 EUR.
- **Fechas:** ISO 8601 en JSON y UTC en almacenamiento. Exponer `DateTime` serializado por Prisma no como objeto interno.
- **Correlación:** conservar el encabezado `x-correlation-id`; si falta, la plataforma genera uno.
- **CORS:** listar cada frontend explícitamente en `CORS_ORIGINS`.
- **Contratos:** validar entrada y salida con Zod en las webs y no duplicar tipos manualmente.

## Logs y salud

- Logs estructurados: API NestJS con Pino y `correlationId`.
- Nivel: `LOG_LEVEL`; formato legible local con `LOG_PRETTY=true`.
- Salud: `GET /health` prueba PostgreSQL y Redis.
- Correlación: encabezado de respuesta `x-correlation-id`.
- OpenAPI: se genera al arrancar la API y se guarda en `apps/api/openapi.json`.
- Revisión: `docker compose logs --tail=100 postgres redis meilisearch minio mailpit`.

## Qué falta o queda para después

- Integración real de `packages/ui`, que pertenece a otro hito.
- Funcionalidad de negocio, tablas de negocio y rutas de negocio específicas de Aurora Store.
- Despliegue en la nube.
