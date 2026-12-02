# Entrega — fullstack

**Corrida:** 20261202-cad0 · **Rama:** `feature/20261202-cad0` (desde `main`)
**Duración:** 763 min · **Pasos de agentes:** 170

## Pedido

Tarea P-3 del proyecto: E2 API — Cuentas y acceso

Para clientes y equipo de Aurora Store: E2 API — Cuentas y acceso.

Incluye:
- Registro, verificación de email, login/salida/refresh, login con Google (OAuth), recuperar y resetear contraseña.
- Mi cuenta: perfil, cambio de contraseña y email, borrado; direcciones (alta, edición, principal); preferencias.
- Sesión de invitado por cookie para carrito y checkout sin cuenta.
- Tokens: acceso corto (15 min) y renovación (30 días) en cookies httpOnly, Secure, SameSite=Lax; rotación del token de renovación.
- Exporta para los otros módulos: el guard de sesión, el decorador del cliente actual y el identificador de invitado.
- Eventos: account.registered, account.email_verification_requested, account.password_reset_requested, account.logged_in (lo usa E5 para unir carritos). Los emails los manda E9 API.
No incluye:
- Pantallas (E2 WEB).
- Login con Apple o Facebook.
- Usuarios internos del backoffice (E10 API, sobre esta misma base de sesión).

Criterios de aceptación:
- Todas las rutas están en la OpenAPI con sus esquemas de pedido, respuesta y errores.
- Registro → verificación → login funciona en pruebas de integración contra PostgreSQL real.
- Seis intentos fallidos devuelven ACCOUNT_LOCKED por 15 minutos.
- Los links de verificación y recuperación no sirven dos veces ni vencidos.
- Cambiar la contraseña invalida los tokens de renovación de las otras sesiones.
- El resto de los criterios de la fuente quedan cubiertos y referenciados en el handoff.

Datos de entrada: e1: docs/handoff/plataforma.md.
Fuente: https://app.notion.com/p/42775bb08ca781158828efd3396f8f51
Fuente transversal: https://app.notion.com/p/42775bb08ca781eebbadf4e10ddf982c

Qué hay que entregar: apps/api/src/modules/accounts/; packages/contracts/src/accounts/; acuerdo y documentación: docs/handoff/accounts-api.md.

Se apoya en estos trabajos ya terminados del proyecto:
- P-2 E1 — Plataforma base — apps/api/; apps/web/; apps/admin/; packages/config/; packages/contracts/; acuerdo y documentación: docs/handoff/plataforma.md. (Sesión 20261201-cdbd · rama feature/20261201-cdbd)

Contratos que este trabajo tiene que dejar escritos (otros ítems van a trabajar contra ellos): docs/handoff/accounts-api.md

Contratos que tiene que respetar tal como están, sin cambiarlos (si alguno no alcanza, avisá en vez de modificarlo): docs/handoff/plataforma.md (P-2)

## Resultado

- Tareas integradas: **13 de 13**
- Devoluciones del equipo (revisión → corrección): 27
- Consultas entre agentes: 3
- Verificación `node -e "process.exit(require('fs').existsSync('package.json')?0:3)" && pnpm run --if-present verify || node -e "process.exit(require('fs').existsSync('package.json')?1:0)"`: **pasa** ✅

## Tareas

| Tarea | Estado | Notas |
|---|---|---|
| TASK-11 — Plataforma: variables de entorno y configuración de E2 API | integrada |  |
| TASK-12 — Backend: contratos Zod y migración Prisma de cuentas | integrada |  |
| TASK-13 — Backend: registro y verificación de email (POST /auth/register, /auth/verify-email) | integrada | dev-backend: 2, merge:dev-backend: 1 |
| TASK-14 — Backend: login, refresh, logout, bloqueo por intentos y sesión de invitado | integrada | dev-backend: 2, merge:dev-backend: 1 |
| TASK-15 — Backend: OAuth Google y recuperación de contraseña | integrada |  |
| TASK-16 — Backend: perfil, cambio de contraseña/email y borrado de cuenta (/me) | integrada | dev-backend: 6, merge:dev-backend: 2 |
| TASK-17 — Backend: direcciones, preferencias y cierre del módulo de cuentas | integrada |  |
| TASK-20 — E2 API: variables de entorno para autenticación (JWT, OAuth Google, Redis) | integrada |  |
| TASK-21 — E2 API: contratos Zod + migración Prisma (Account, RefreshToken, OneTimeToken, Address, Preference) | integrada | dev-backend: 1, merge:dev-backend: 1 |
| TASK-22 — E2 API: registro y verificación de email (POST /auth/register, /auth/verify-email) | integrada | dev-backend: 3, merge:dev-backend: 1 |
| TASK-23 — E2 API: login, refresh, logout y sesión de invitado (POST /auth/login, /auth/refresh, /auth/logout) | integrada | dev-backend: 4, merge:dev-backend: 1 |
| TASK-24 — E2 API: OAuth Google y recuperación de contraseña (GET /auth/google, POST /auth/forgot-password, /auth/reset-password) | integrada | dev-backend: 1 |
| TASK-25 — E2 API: perfil, cambio de contraseña/email, borrado, direcciones y preferencias (/me y /me/*) | integrada | dev-backend: 1 |

## Uso de skills

Qué `SKILL.md` abrió de verdad cada agente (en los pasos que terminaron bien). En Claude Code las skills del agente vienen precargadas: cuentan como leídas.

| Rol | Pasos | Leídas | Nunca leídas |
|---|---|---|---|
| analista | 1 | 1 de 1 (100%): fs-analisis | — |
| arquitecto | 3 | 3 de 3 (100%): fs-arquitectura, fs-seguridad-diseno, fs-observabilidad | — |
| lider-tecnico | 3 | 1 de 1 (100%): fs-planificacion | — |
| dev-backend | 46 (4 en Claude Code) | 4 de 4 (100%): fs-api-nestjs, fs-datos-prisma, fs-observabilidad, fs-testing | — |
| plataforma | 2 | 3 de 3 (100%): fs-docker-compose, fs-ci, fs-observabilidad | — |
| tester | 40 (14 en Claude Code) | 3 de 3 (100%): fs-testing, fs-e2e-playwright, fs-accesibilidad | — |
| revisor-codigo | 33 (11 en Claude Code) | 2 de 2 (100%): fs-revision-codigo, fs-observabilidad | — |
| seguridad | 24 (15 en Claude Code) | 2 de 2 (100%): fs-seguridad-revision, fs-seguridad-diseno | — |
| calidad-sonar | 1 | 2 de 2 (100%): fs-sonar, fs-testing | — |
| documentador | 1 (1 en Claude Code) | 1 de 1 (100%): fs-documentacion | — |

## Cómo seguir

El trabajo ya está en tu proyecto (`D:\Workspace\Aurora\aurora-store`), en la rama `feature/20261202-cad0` (un commit por cada paso del equipo). `main` quedó intacta.

```bash
git log --oneline main..feature/20261202-cad0   # qué hizo el equipo, paso a paso
git diff main...feature/20261202-cad0           # todos los cambios
git checkout main && git merge feature/20261202-cad0   # integrarlo
```
