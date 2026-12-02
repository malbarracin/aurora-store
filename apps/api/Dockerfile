# Imagen de la API. Se construye desde la raíz del repositorio:
#   docker build -f apps/api/Dockerfile -t aurora-api .
# La configuración llega por variables de entorno al correr el contenedor (ver `.env.example`).

FROM node:24.0.0-alpine3.21 AS build
ENV CI=true
RUN npm install --global pnpm@12.25.1
WORKDIR /repo

# Primero solo el lockfile: la descarga de dependencias queda en caché mientras no cambie.
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch

COPY . .
RUN pnpm install --frozen-lockfile --offline --filter "@aurora/api..." \
 && pnpm exec turbo build --filter=@aurora/api

# Dependencias de producción solas, con el cliente de Prisma generado sobre ellas.
RUN pnpm --filter @aurora/api deploy --prod --legacy --ignore-scripts /out \
 && cd /out \
 && rm prisma.config.ts \
 && node /repo/apps/api/node_modules/prisma/build/index.js generate --schema prisma/schema.prisma


FROM node:24.0.0-alpine3.21 AS runtime
ENV NODE_ENV=production \
    API_PORT=4000 \
    LOG_PRETTY=false
WORKDIR /app

COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
# La API reescribe su OpenAPI al arrancar: es el único archivo que el usuario del contenedor puede modificar.
COPY --from=build --chown=node:node /repo/apps/api/openapi.json ./openapi.json

USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.API_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
