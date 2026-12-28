# syntax=docker/dockerfile:1

FROM docker.io/library/node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY vite.config.mjs index.html ./
COPY scripts/vite-branding.mjs scripts/vite-offline.mjs ./scripts/
COPY src ./src
COPY shared ./shared
COPY branding ./branding
COPY public ./public
RUN npm run build

FROM docker.io/library/node:24-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    TURBO_DB_PATH=/data/turbo.db \
    TURBO_ASSET_DIR=/data/uploads \
    TURBO_SEED_DEMO=0

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY shared ./shared
COPY branding/brand.json ./branding/brand.json
COPY CHANGELOG.md LICENSE ./
COPY scripts/write-build-info.mjs ./scripts/write-build-info.mjs
COPY scripts/backup-database.mjs scripts/compact-history.mjs scripts/reset-password.mjs ./scripts/
COPY --from=build /app/dist ./dist

# These values belong to the image, not to the environment of a running container.
# Without a supplied SHA, local builds report it as unavailable.
ARG TURBO_COMMIT_SHA
ARG TURBO_BUILD_DATE
RUN node scripts/write-build-info.mjs

RUN mkdir -p /data && chown node:node /data
USER node

EXPOSE 3000
VOLUME ["/data"]
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch((err) => { console.error(err); process.exit(1); })"

CMD ["node", "server/index.js"]
