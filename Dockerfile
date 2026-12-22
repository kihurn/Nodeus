# Nodeus multi-stage hardened container build
# Commercial licensing note: Linux Docker Engine / Podman is the primary production target.
# Pin sha256 digest at release build time (e.g. node:22-bookworm-slim@sha256:...)

FROM node:22-bookworm-slim AS build-deps
WORKDIR /app

# Native build toolchain required only to compile better-sqlite3 for the target arch
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 \
      make \
      g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM build-deps AS builder
WORKDIR /app
COPY tsconfig.json tsconfig.server.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY server.ts ./
COPY server ./server
COPY dashboard/campus-map ./dashboard/campus-map

# Build Vite client bundle + compiled server/worker JS (zero runtime tsx needed in prod)
RUN npm run build && npm run server:build

FROM build-deps AS prod-deps
WORKDIR /app
RUN npm prune --omit=dev && npm cache clean --force

# Minimal non-root gateway image (single SQLite writer, never mounts worker host sockets)
FROM node:22-bookworm-slim AS gateway
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0

RUN groupadd --gid 10001 nodeus \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin nodeus \
    && mkdir -p /app/data \
    && chown -R 10001:10001 /app/data

COPY --from=prod-deps --chown=10001:10001 /app/node_modules ./node_modules
COPY --from=builder --chown=10001:10001 /app/package.json ./package.json
COPY --from=builder --chown=10001:10001 /app/dist ./dist
COPY --from=builder --chown=10001:10001 /app/dist-server ./dist-server
COPY --from=builder --chown=10001:10001 /app/dashboard ./dashboard

USER 10001:10001
EXPOSE 3000
CMD ["node", "dist-server/server.js"]

# Minimal non-root discovery-worker image (zero SQLite mount, zero master key)
FROM node:22-bookworm-slim AS worker
WORKDIR /app
ENV NODE_ENV=production
ENV WORKER_PORT=3010
ENV WORKER_HOST=0.0.0.0

# The copy drops ping's file capability, which would stop it from starting with no-new-privileges.
# Unprivileged ping works through the ping_group_range sysctl in docker-compose.yml.
RUN apt-get update && apt-get install -y --no-install-recommends iputils-ping \
    && cp /usr/bin/ping /usr/local/bin/ping \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --gid 10001 nodeus \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin nodeus

COPY --from=prod-deps --chown=10001:10001 /app/node_modules ./node_modules
COPY --from=builder --chown=10001:10001 /app/package.json ./package.json
COPY --from=builder --chown=10001:10001 /app/dist-server ./dist-server

USER 10001:10001
EXPOSE 3010
CMD ["node", "dist-server/server/worker/probe-server.js"]
