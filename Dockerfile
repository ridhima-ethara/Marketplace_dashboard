# Ethara OTS catalogue + sourcing console. One container; needs PostgreSQL and
# a persistent volume mounted at /app/storage (catalogue sample files).
FROM node:24-trixie-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts/copy-vendor.mjs scripts/copy-vendor.mjs
RUN npm ci --no-audit --no-fund

FROM node:24-trixie-slim AS build
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY . .
RUN node scripts/copy-vendor.mjs && npm run build && npm prune --omit=dev --no-audit --no-fund && npm install --no-save --no-audit --no-fund tsx

FROM node:24-trixie-slim
# ffmpeg converts MKV/AVI samples for browser playback. Debian 13 (trixie)
# carries a far newer ffmpeg than bookworm, without its open CVEs.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 SAMPLE_STORAGE_DIR=/app/storage/samples PREVIEW_CACHE_DIR=/app/storage/cache TMPDIR=/app/storage/tmp
# The code stays owned by root, so the app user can't change it. Only storage
# and Next's cache are writable (and the root filesystem can run read-only).
COPY --from=build /app ./
RUN mkdir -p /app/storage /app/.next/cache && chown node:node /app/storage /app/.next/cache
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Applies pending migrations, then serves.
CMD ["sh", "-c", "mkdir -p \"$TMPDIR\" && node_modules/.bin/tsx scripts/migrate.ts && node_modules/.bin/next start -p ${PORT}"]
