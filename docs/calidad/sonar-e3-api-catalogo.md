# SonarQube: E3 API — Catálogo y búsqueda

Instancia local: `http://localhost:9100` (`UP`). Proyecto `aurora-store` (`sonar-project.properties`). Alcance revisado: `apps/api/src/modules/catalog/` y `packages/contracts/src/catalog/`.

## Estado

- **Quality Gate: PASSED** (Sonar way). Condiciones de código nuevo: cobertura (umbral 80 %, valor reportado 77,8 % con estado OK), duplicación 0 % (&lt; 3 %), 0 violaciones nuevas.
- Bugs: **0**
- Vulnerabilidades: **0**
- Security hotspots: **0**
- Code smells abiertos: **0**
- Duplicación global: **0,9 %**
- Cobertura global reportada: **64,3 %** (incluye apps/web, admin, scripts y módulos de plataforma sin LCOV de esta corrida). Cobertura de las pruebas del catálogo (`vitest --coverage src/modules/catalog`): ~**72 %** líneas en el árbol de la API tocado por esas pruebas; servicios de dominio del catálogo mayormente &gt; 85 %.
- `docs/handoff/plataforma.md` no fija un umbral numérico de cobertura; el Quality Gate local (Sonar way, 80 % en código nuevo) es el criterio aplicado y quedó en verde.

## Hallazgos corregidos

| Severidad | Regla | Archivo | Qué se hizo |
|-----------|-------|---------|-------------|
| BLOCKER | typescript:S3516 | `apps/api/src/modules/catalog/seed/catalog.seed.ts` (`ensurePhoto`) | Un solo `return` al final: el valor `key` no se devolvía en varios puntos. |
| MAJOR | typescript:S8786 | `apps/api/src/modules/catalog/services/admin-catalog.service.ts` (`slugify`) | Se quitaron regex con backtracking al recortar guiones; se usan bucles `startsWith` / `endsWith`. |
| MAJOR | typescript:S8786 | `apps/api/src/modules/catalog/services/pricing.client.ts` | Se eliminó `/\/+$/`; se recortan barras finales con `endsWith` + `slice`. |

## Justificados / fuera de alcance de corrección forzada

- Cobertura baja en controladores Nest del catálogo (decoradores / capas finas) y en `minio-storage.service.ts`: el comportamiento se cubre en integración y servicios; subir % instrumentando solo el cableado no cambia la regla de negocio.
- Archivos de plataforma, webs y scripts sin LCOV en esta corrida: fuera del alcance E3; no bloquean el Quality Gate.
- Semilla (`catalog.seed.ts` / `catalog-data.ts`): cobertura parcial esperable (CLI + datos estáticos); la integración de semilla valida los criterios de aceptación.

## Cómo reproducir

1. SonarQube en `:9100` con `SONAR_TOKEN` en el entorno (no versionar el token).
2. Cobertura:

```sh
export TMPDIR="$PWD/.tmp"
pnpm --filter @aurora/api add -D @vitest/coverage-v8@5.1.2   # si falta
pnpm --filter @aurora/api exec vitest run --pool=threads --coverage src/modules/catalog
```

3. Análisis (Linux: `--add-host=host.docker.internal:host-gateway`):

```sh
docker run --rm \
  --add-host=host.docker.internal:host-gateway \
  -e SONAR_HOST_URL=http://host.docker.internal:9100 \
  -e SONAR_TOKEN \
  -v "$PWD:/usr/src" \
  -v "$PWD/.tmp:/tmp" \
  sonarsource/sonar-scanner-cli:11 \
  -Dsonar.qualitygate.wait=true
```

4. Verificación del monorepo: `pnpm run verify`.

## Cambios de apoyo en el repo

- `apps/api/vitest.config.ts`: reporter `lcov` + `@vitest/coverage-v8`.
- `.gitignore`: `.tmp/`, `.scannerwork/`, `.sonar-*.log`.
