# syntax=docker/dockerfile:1
# One multi-stage file for the whole workspace. Build a component with --target:
#   vendor-mock | api | web

ARG NODE_IMAGE=node:22-alpine

# ---- Dependencies -------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contract/package.json packages/contract/
COPY services/vendor-mock/package.json services/vendor-mock/
COPY services/api/package.json services/api/
COPY apps/web/package.json apps/web/

FROM manifests AS deps-all
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM manifests AS deps-prod
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# ---- Node services (TypeScript run with tsx, no build step) --------------------------------
FROM ${NODE_IMAGE} AS service-base
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps-prod /app/node_modules ./node_modules
COPY package.json ./
COPY packages ./packages
COPY services ./services
USER node

FROM service-base AS vendor-mock
ENV VENDOR_HOST=0.0.0.0 VENDOR_PORT=4010
EXPOSE 4010
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:4010/healthz || exit 1
CMD ["node_modules/.bin/tsx", "services/vendor-mock/src/server.ts"]

FROM service-base AS api
ENV API_HOST=0.0.0.0 API_PORT=4000
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:4000/healthz || exit 1
CMD ["node_modules/.bin/tsx", "services/api/src/server.ts"]

# ---- Web: static build served by unprivileged nginx, which also proxies /api ---------------
FROM deps-all AS web-build
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN npm run build -w @cq/web

FROM nginxinc/nginx-unprivileged:1.27-alpine AS web
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=web-build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
