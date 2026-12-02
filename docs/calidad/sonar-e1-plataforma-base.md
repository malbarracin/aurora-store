# SonarQube: plataforma base

La instancia local en `http://localhost:9100` respondió `UP`. La configuración del proyecto está en `sonar-project.properties`, con clave `aurora-store` y alcance en aplicaciones, paquetes y scripts.

## Estado

- Quality Gate: pendiente de análisis; no hay resultados para este proyecto.
- Bugs, vulnerabilidades y code smells: sin datos del análisis; pendientes de revisión y corrección.
- Security hotspots: sin datos del análisis; pendientes de revisión y justificación cuando corresponda.
- Duplicación y cobertura: sin datos del análisis. Los scripts actuales no generan los informes LCOV configurados; es necesario implementarlos y comprobar su importación antes de evaluar el umbral.
- Hallazgos corregidos o justificados: ninguno; no se ejecutó el análisis.

El acceso al motor Docker fue denegado en el entorno de ejecución. Con acceso al motor y `SONAR_TOKEN` en el entorno, generar primero los informes de cobertura y ejecutar desde la raíz:

```sh
docker run --rm -e SONAR_HOST_URL=http://host.docker.internal:9100 -e SONAR_TOKEN -v "<ruta-absoluta-del-proyecto>:/usr/src" sonarsource/sonar-scanner-cli -Dsonar.qualitygate.wait=true
```

Consultar en SonarQube el Quality Gate, los issues y los hotspots; corregirlos y repetir la verificación y el análisis. No guardar el token en archivos.

La verificación `pnpm run verify` no terminó: la instalación falló con `spawn EPERM` durante el postinstall de Prisma. El entorno disponible usa Node 22.16.0 y pnpm 10.30.3, en lugar de las versiones fijadas por el proyecto. Repetirla con Node 24.0.0, pnpm 12.25.1 y acceso a Docker.
