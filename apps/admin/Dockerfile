# Imagen del backoffice. Se construye desde la raíz del repositorio:
#   docker build -f apps/admin/Dockerfile -t aurora-admin .
# `NEXT_PUBLIC_API_URL` queda fija en el build: para otra URL, `--build-arg NEXT_PUBLIC_API_URL=...`.

FROM node:24.0.0-alpine3.21 AS build
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV CI=true \
    NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT=standalone \
    NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN npm install --global pnpm@12.25.1
WORKDIR /repo

# Primero solo el lockfile: la descarga de dependencias queda en caché mientras no cambie.
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN pnpm fetch

COPY . .
RUN pnpm install --frozen-lockfile --offline --filter "@aurora/admin..." \
 && pnpm exec turbo build --filter=@aurora/admin


FROM node:24.0.0-alpine3.21 AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3001
WORKDIR /app

# Salida `standalone` de Next.js: el servidor y solo los módulos que usa.
COPY --from=build /repo/apps/admin/.next/standalone ./
COPY --from=build /repo/apps/admin/.next/static ./apps/admin/.next/static
# La caché de Next es la única carpeta que el usuario del contenedor puede escribir.
RUN mkdir -p apps/admin/.next/cache && chown node:node apps/admin/.next/cache

USER node
EXPOSE 3001
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/admin/server.js"]
