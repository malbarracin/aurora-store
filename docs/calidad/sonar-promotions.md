# SonarQube: motor de precios y campañas

## Resultado

Pendiente de verificar para la revisión actual. SonarQube respondió `UP` en el puerto 9100 y la configuración de `tools/sonarqube/docker-compose.yml` pasó `docker compose config --quiet`. El acceso al motor Docker fue rechazado (`permission denied` en `dockerDesktopLinuxEngine`), por lo que no se pudo ejecutar el scanner ni comprobar el arranque de Compose.

El proyecto `aurora-store` tiene un análisis anterior, del 2 de diciembre de 2026, revisión `c5e0ecec3181ab6ffd579692030fafe6a2d85592`. Su Quality Gate figura `OK`, sin condiciones devueltas; la consulta de issues y la de hotspots no devolvieron resultados. Estos datos no acreditan el análisis del código actual ni la cobertura del módulo de promociones. La consulta de hotspots mediante el MCP falló por incompatibilidad de parámetros; se comprobó el total por la API del servidor.

## Hallazgos y correcciones

- Bugs y vulnerabilidades: pendientes del análisis actual; no se puede determinar su cantidad.
- Hotspots de seguridad: pendientes de identificación y revisión en el análisis actual.
- Code smells, duplicación y cobertura: pendientes de medición en el análisis actual.
- Correcciones y justificaciones: ninguna; no hubo hallazgos actuales que permitieran evaluarlas.
- `pnpm run verify`: no completada; quedó sin avance visible al recrear `node_modules` durante la instalación y se interrumpió. El entorno informó Node 22.16.0 y pnpm 10.30.3, frente a Node 24.0.0 y pnpm 12.25.1 fijados por el proyecto. Repetir con las versiones fijadas antes y después de cualquier corrección.

## Cómo completar la verificación

Con acceso al motor Docker y `SONAR_TOKEN` disponible en el entorno, generar primero los informes LCOV de los paquetes y ejecutar desde la raíz en PowerShell, sustituyendo las rutas por los informes generados:

```powershell
docker compose -f tools/sonarqube/docker-compose.yml up -d
docker run --rm -e SONAR_HOST_URL=http://host.docker.internal:9100 -e SONAR_TOKEN -v "${PWD}:/usr/src" sonarsource/sonar-scanner-cli -Dsonar.projectKey=aurora-store '-Dsonar.sources=apps/api/src/modules/promotions,packages/contracts/src/promotions' '-Dsonar.exclusions=**/node_modules/**,**/dist/**,**/coverage/**' '-Dsonar.javascript.lcov.reportPaths=<rutas-lcov-separadas-por-comas>' -Dsonar.qualitygate.wait=true
pnpm run verify
```

Revisar el Quality Gate, los issues y los hotspots del análisis nuevo, corregir o justificar los hallazgos y repetir la verificación y el análisis hasta superar el Quality Gate. El servicio Compose se llama `sonarqube`.
