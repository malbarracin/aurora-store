# Entrega — plataforma

**Corrida:** 20261201-cdbd · **Rama:** `feature/20261201-cdbd` (desde `main`)
**Duración:** 316 min · **Pasos de agentes:** 92

## Pedido

Tarea P-2 del proyecto: E1 — Plataforma base

Para clientes y equipo de Aurora Store: E1 — Plataforma base.

Incluye:
- Monorepo con pnpm workspaces y Turborepo; Node.js 24 LTS; TypeScript estricto en todo.
- `packages/config`: ESLint, Prettier, tsconfig y configuración de Tailwind compartidos.
- `packages/contracts`: esquemas Zod compartidos (para empezar: error estándar, paginación, dinero).
- `apps/api` (NestJS 11): arranque, configuración por variables, salud (`/health`), OpenAPI en `/docs` y en `apps/api/openapi.json`, formato de error único, logs estructurados con `correlationId`, límite de pedidos por IP, CORS.
- Base de datos: PostgreSQL 17 con Prisma, primera migración y script de semillas vacío listo para que cada módulo agregue las suyas.
- Colas con BullMQ y Redis configuradas (un trabajo de ejemplo).
- `apps/web` y `apps/admin` (Next.js 16): arrancan, usan `packages/ui` cuando E0 lo publique, tienen una página de inicio provisoria y un cliente tipado de la API.
- `docker-compose.yml` con los servicios de apoyo: PostgreSQL, Redis, Meilisearch, MinIO y Mailpit.
- Scripts: `pnpm dev`, `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm db:migrate`, `pnpm db:seed`.
- CI en GitHub Actions: instalar, lint, tipos, pruebas y build en cada pull request.
- `.env.example` con todas las variables y valores de ejemplo.
No incluye:
- funcionalidades de negocio (las agrega cada módulo)
- Despliegue en la nube (la versión 0.1.0 corre en local con Docker).
- Las tablas y rutas de negocio (las agrega cada módulo).

Criterios de aceptación:
- `pnpm install` y `pnpm dev` levantan la API (4000), la tienda (3000) y el backoffice (3001).
- `docker compose up` levanta PostgreSQL, Redis, Meilisearch, MinIO y Mailpit.
- `GET /health` responde con el estado de la base y de Redis.
- La OpenAPI se genera y se ve en `/docs`.
- Una prueba de integración de ejemplo corre contra PostgreSQL en contenedor.
- El CI corre lint, tipos, pruebas y build, y falla si algo falla.

Datos de entrada: Especificación del hito en la fuente; roadmap general https://app.notion.com/p/Aurora-Store-Tienda-online-Roadmap-42775bb08ca781eebbadf4e10ddf982c.
Fuente: https://app.notion.com/p/42775bb08ca78178ab5dc11e0aead4a5
Fuente transversal: https://app.notion.com/p/42775bb08ca781eebbadf4e10ddf982c

Qué hay que entregar: apps/api/; apps/web/; apps/admin/; packages/config/; packages/contracts/; acuerdo y documentación: docs/handoff/plataforma.md.

Contratos que este trabajo tiene que dejar escritos (otros ítems van a trabajar contra ellos): docs/handoff/plataforma.md

## Resultado

- Tareas integradas: **8 de 8**
- Devoluciones del equipo (revisión → corrección): 14
- Consultas entre agentes: 3
- Verificación `node -e "process.exit(require('fs').existsSync('package.json')?0:3)" && pnpm run --if-present verify || node -e "process.exit(require('fs').existsSync('package.json')?1:0)"`: **pasa** ✅ (se corrigieron 2 integraciones que rompían los tests)

## Tareas

| Tarea | Estado | Notas |
|---|---|---|
| TASK-1 — Monorepo: raíz, workspaces, orquestador y configuración compartida | integrada | ing-monorepo: 3, verify:ing-monorepo: 2 |
| TASK-2 — Contratos: esquemas Zod compartidos en packages/contracts | integrada | ing-monorepo: 2 |
| TASK-3 — Compose: servicios de apoyo con healthchecks | integrada | devops: 2 |
| TASK-4 — API base: arranque, salud, OpenAPI, errores, logs, throttle, CORS y BullMQ | integrada | ing-api-base: 2, merge:ing-api-base: 1 |
| TASK-5 — API: Prisma, primera migración y prueba de integración con Testcontainers | integrada | ing-api-base: 2 |
| TASK-6 — Webs base: arranque, página provisoria y cliente tipado de la API | integrada | ing-web-base: 1 |
| TASK-7 — CI: pipeline de GitHub Actions, Dockerfiles y .gitignore | integrada | devops: 1 |
| TASK-8 — API: rate limit con formato de error estándar (CA-3.4) | integrada |  |

## Uso de skills

Qué `SKILL.md` abrió de verdad cada agente (en los pasos que terminaron bien). En Claude Code las skills del agente vienen precargadas: cuentan como leídas.

| Rol | Pasos | Leídas | Nunca leídas |
|---|---|---|---|
| analista | 2 | 1 de 1 (100%): pl-analisis | — |
| arquitecto | 3 | 3 de 3 (100%): pl-arquitectura, pl-seguridad-plataforma, pl-observabilidad | — |
| lider-tecnico | 1 | 1 de 1 (100%): pl-planificacion | — |
| ing-monorepo | 10 (1 en Claude Code) | 2 de 2 (100%): pl-monorepo, pl-contratos | — |
| ing-api-base | 8 (1 en Claude Code) | 5 de 5 (100%): pl-api-base, pl-datos, pl-colas, pl-observabilidad, pl-testing | — |
| ing-web-base | 2 | 2 de 2 (100%): pl-web-base, pl-testing | — |
| devops | 7 (7 en Claude Code) | 3 de 3 (100%): pl-docker-compose, pl-ci, pl-observabilidad | — |
| tester | 24 (1 en Claude Code) | 1 de 1 (100%): pl-testing | — |
| revisor-codigo | 19 (1 en Claude Code) | 2 de 2 (100%): pl-revision-codigo, pl-observabilidad | — |
| seguridad | 11 | 2 de 2 (100%): pl-seguridad-revision, pl-seguridad-plataforma | — |
| calidad-sonar | 1 | 2 de 2 (100%): pl-sonar, pl-testing | — |
| documentador | 1 | 1 de 1 (100%): pl-documentacion | — |

## Cómo seguir

El trabajo ya está en tu proyecto (`D:\Workspace\Aurora\aurora-store`), en la rama `feature/20261201-cdbd` (un commit por cada paso del equipo). `main` quedó intacta.

```bash
git log --oneline main..feature/20261201-cdbd   # qué hizo el equipo, paso a paso
git diff main...feature/20261201-cdbd           # todos los cambios
git checkout main && git merge feature/20261201-cdbd   # integrarlo
```
