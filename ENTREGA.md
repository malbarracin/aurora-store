# Entrega — fullstack

**Corrida:** 20261202-44ae · **Rama:** `feature/20261202-44ae` (desde `main`)
**Duración:** 571 min · **Pasos de agentes:** 60

## Pedido

Tarea P-5 del proyecto: E4 API — Motor de precios y campañas

Para clientes y equipo de Aurora Store: E4 API — Motor de precios y campañas.

Incluye:
- Precio de productos: `POST /pricing/products` (lista de productos o variantes → precio final, anterior, % de descuento, cuotas, cinta)
- Precio de un carrito: `POST /pricing/cart` (ítems, cupón, código postal → subtotal, descuentos detallados, cupón, envío, total, cuotas)
- Cupones: `POST /coupons/validate` (aplica o dice por qué no)
- Campañas: `GET /campaigns/active`, `GET /campaigns/upcoming`, `GET /campaigns/:slug` (fechas, banner, tema, productos), `GET /offers` (todo lo que tiene descuento hoy)
- Ofertas relámpago: estado en vivo (unidades que quedan y hora de fin)
- Gestión (para E10): crear y editar descuentos, promociones, cupones, campañas y ofertas relámpago; carga masiva por CSV; vista previa del precio en una fecha
- Tipos de descuento: directo, por cantidad, cupón, envío gratis, cuotas sin interés.
- Eventos campaign.started, campaign.ended, flash_offer.sold_out, price.dropped.
No incluye:
- Pantallas (E4 WEB y carga en backoffice E10 WEB).
- Puntos o cashback.
- Precios por cliente o mayoristas.

Criterios de aceptación:
- 20 % por categoría y 30 % por campaña → 30 % (gana el mayor).
- 3x2 cobra 2 de 3 unidades iguales.
- Un cupón con mínimo devuelve cuánto falta si no se llega.
- El Black Friday de ejemplo se activa solo a las 00:00 hora argentina (prueba con reloj simulado).
- La oferta relámpago se agota y vuelve al precio normal.
- El resto de los criterios de la fuente quedan cubiertos y referenciados en el handoff.

Datos de entrada: e3-api: docs/handoff/catalog-api.md.
Fuente: https://app.notion.com/p/42775bb08ca7817db33df56ff2c474bc
Fuente transversal: https://app.notion.com/p/42775bb08ca781eebbadf4e10ddf982c

Qué hay que entregar: apps/api/src/modules/promotions/; packages/contracts/src/promotions/; acuerdo y documentación: docs/handoff/promotions-api.md.

Se apoya en estos trabajos ya terminados del proyecto:
- P-4 E3 API — Catálogo y búsqueda — apps/api/src/modules/catalog/; packages/contracts/src/catalog/; apps/api/prisma/; acuerdo y documentación: docs/handoff/catalog-api.md. (Sesión 20261202-2a93 · rama feature/20261202-2a93)

Contratos que este trabajo tiene que dejar escritos (otros ítems van a trabajar contra ellos): docs/handoff/promotions-api.md

Contratos que tiene que respetar tal como están, sin cambiarlos (si alguno no alcanza, avisá en vez de modificarlo): docs/handoff/catalog-api.md (P-4)

## Resultado

- Tareas integradas: **6 de 6**
- Devoluciones del equipo (revisión → corrección): 4
- Consultas entre agentes: 4
- La verificación final falló y el equipo la corrigió (1 corrección(es))
- Verificación `node -e "process.exit(require('fs').existsSync('package.json')?0:3)" && pnpm run --if-present verify || node -e "process.exit(require('fs').existsSync('package.json')?1:0)"`: **pasa** ✅

## Tareas

| Tarea | Estado | Notas |
|---|---|---|
| TASK-28 — E4 API: migración Prisma y variables de entorno del módulo promotions | integrada |  |
| TASK-29 — E4 API: contratos Zod, módulo base y motor de precios (POST /pricing/products y /pricing/cart) | integrada | dev-backend: 3 |
| TASK-30 — E4 API: endpoints públicos de campanas, ofertas y validación de cupón | integrada |  |
| TASK-31 — E4 API: endpoints admin (descuentos, campañas, cupónes, flash-offers, CSV import, preview) | integrada | merge:dev-backend: 1 |
| TASK-32 — E4 API: workers BullMQ (eventos, transiciones de campaña, CSV import) y endpoint interno de stock | integrada |  |
| TASK-33 — E4 API: semilla Black Friday, métricas Prometheus y logs estructurados | integrada |  |

## Uso de skills

Qué `SKILL.md` abrió de verdad cada agente (en los pasos que terminaron bien). En Claude Code las skills del agente vienen precargadas: cuentan como leídas.

| Rol | Pasos | Leídas | Nunca leídas |
|---|---|---|---|
| analista | 1 | 1 de 1 (100%): fs-analisis | — |
| arquitecto | 4 | 3 de 3 (100%): fs-arquitectura, fs-seguridad-diseno, fs-observabilidad | — |
| lider-tecnico | 3 | 1 de 1 (100%): fs-planificacion | — |
| disenador-ux | 1 | 5 de 5 (100%): fs-grydex, fs-ux-diseno, fs-ux-prototipo, fs-design-system, fs-accesibilidad | — |
| dev-backend | 14 (2 en Claude Code) | 4 de 4 (100%): fs-api-nestjs, fs-datos-prisma, fs-observabilidad, fs-testing | — |
| plataforma | 1 | 3 de 3 (100%): fs-docker-compose, fs-ci, fs-observabilidad | — |
| tester | 10 | 3 de 3 (100%): fs-testing, fs-e2e-playwright, fs-accesibilidad | — |
| revisor-codigo | 8 | 2 de 2 (100%): fs-revision-codigo, fs-observabilidad | — |
| seguridad | 8 (3 en Claude Code) | 2 de 2 (100%): fs-seguridad-revision, fs-seguridad-diseno | — |
| calidad-sonar | 1 | 2 de 2 (100%): fs-sonar, fs-testing | — |
| documentador | 1 | 1 de 1 (100%): fs-documentacion | — |

## Cómo seguir

El trabajo ya está en tu proyecto (`D:\Workspace\Aurora\aurora-store`), en la rama `feature/20261202-44ae` (un commit por cada paso del equipo). `main` quedó intacta.

```bash
git log --oneline main..feature/20261202-44ae   # qué hizo el equipo, paso a paso
git diff main...feature/20261202-44ae           # todos los cambios
git checkout main && git merge feature/20261202-44ae   # integrarlo
```
