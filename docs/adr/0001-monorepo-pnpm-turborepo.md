# ADR-0001: Monorepo con pnpm workspaces y Turborepo

- **Estado:** aceptada
- **Fecha:** 2026-12-01

## Contexto

Aurora Store tiene múltiples apps (`api`, `web`, `admin`) y paquetes compartidos (`config`, `contracts`). Hay que decidir cómo organizar el repositorio y cómo orquestar las tareas (lint, build, test) entre los workspaces.

## Decisión

Se usa un único repositorio (monorepo) con **pnpm workspaces** para gestionar las dependencias y **Turborepo** para orquestar las tareas.

## Alternativas consideradas

| Alternativa | Motivo de descarte |
| --- | --- |
| npm workspaces + nx | Nx tiene más funcionalidades pero también más superficie de configuración. Turborepo es suficiente para este proyecto y más simple de mantener. |
| yarn workspaces | pnpm es más eficiente en disco y más estricto con las dependencias fantasma (`phantom dependencies`). |
| Repositorios separados (polyrepo) | Complica compartir `packages/config` y `packages/contracts`; los cambios que cruzan la API y la web requieren PRs coordinadas. |
| Lerna | Lerna hoy delega en npm/pnpm workspaces + Turborepo o Nx; no aporta nada por encima de lo elegido. |

## Consecuencias

- Un solo `pnpm install` instala todo el proyecto.
- `turbo build`, `turbo test`, `turbo lint` corren solo los workspaces afectados por un cambio (caché de tareas).
- Versiones fijas en todos los `package.json` (sin `^` ni `~`); lockfile versionado (`pnpm-lock.yaml`).
- Cada nuevo módulo o app agrega su entrada en `pnpm-workspace.yaml` y en `turbo.json` si tiene tareas propias.
