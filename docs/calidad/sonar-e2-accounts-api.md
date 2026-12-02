# SonarQube: cuentas y acceso

## Estado

- El servicio en `http://localhost:9100/api/system/status` respondió `UP`.
- Quality Gate: **sin verificar**. El scanner no pudo conectarse al motor Docker; no hay evidencia de un resultado PASSED.
- Vulnerabilidades, bugs, code smells y security hotspots: sin datos del análisis; pendientes de revisión. No se corrigieron ni justificaron hallazgos de SonarQube.
- Duplicación y cobertura del código nuevo: sin datos de SonarQube; no se puede acreditar el umbral del 80 %.
- Los informes LCOV configurados en `sonar-project.properties` no están presentes para la API ni para contratos. La API no tiene instalado el proveedor de cobertura de Vitest; hay que configurar y generar informes fiables antes de analizar.
- El MCP de SonarQube no está disponible en este entorno, por lo que tampoco se pudieron consultar hallazgos ni hotspots.
- `pnpm run --if-present verify` quedó detenido en la instalación de dependencias y se interrumpió sin resultado; no se acreditaron lint, tipos ni pruebas. El entorno disponible tiene Node 22.16.0 y pnpm 10.30.3, frente a Node 24.0.0 y pnpm 12.25.1 fijados por el proyecto. Repetir `pnpm run verify` con las versiones del proyecto.

## Evidencia y reproducción

`docker compose -f tools/sonarqube/docker-compose.yml config --quiet` validó el archivo. Al ejecutar `docker compose -f tools/sonarqube/docker-compose.yml up -d` y el scanner, Docker respondió `permission denied while trying to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine`. El servicio que responde en el puerto 9100 ya estaba en ejecución; no se verificó su arranque mediante este Compose.

Con acceso al motor Docker y `SONAR_TOKEN` en el entorno, configurar y generar primero los LCOV indicados en `sonar-project.properties` y ejecutar desde la raíz:

```powershell
docker compose -f tools/sonarqube/docker-compose.yml up -d
docker run --rm -e SONAR_HOST_URL=http://host.docker.internal:9100 -e SONAR_TOKEN -v "${PWD}:/usr/src" sonarsource/sonar-scanner-cli -Dsonar.qualitygate.wait=true
```

El alcance configurado comprende `apps`, `packages` y `scripts`, incluidos el módulo de cuentas y sus contratos. Consultar el Quality Gate, los issues y los hotspots; corregir o justificar los hallazgos, ejecutar la verificación del proyecto y repetir el análisis hasta comprobar el resultado y la cobertura exigidos. No guardar el token en archivos.
