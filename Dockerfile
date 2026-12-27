# syntax=docker/dockerfile:1
# (BuildKit's Dockerfile syntax, for the secret mount below.)

# Stage 1: Build
FROM node:22-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .

# Browser source maps go to Sentry during `vite build` (#69), only when the
# SENTRY_AUTH_TOKEN build secret is present; without it the build skips the
# upload and is the same as before. The token is a BuildKit secret, never an
# ARG or ENV: it exists only while this RUN runs, as an environment variable
# (`env=`), and is in no layer, no image metadata and never in the runtime
# stage. Pass it with
#   docker build --secret id=SENTRY_AUTH_TOKEN,env=SENTRY_AUTH_TOKEN .
# On Coolify: Build secrets -> Docker BuildKit secrets (see README).
# Not secret, so plain build args, declared only in this stage and seen by
# the build as environment variables: the Sentry org and project, and the
# commit, which names the release exactly as the app reports it
# (src/shared/release.ts). SOURCE_COMMIT only arrives when Coolify's "Source
# commit availability" allows it during the build; GIT_SHA is the same build
# arg the runtime stage writes to version.json. Declared after `npm ci`, so a
# new commit doesn't invalidate the dependency layer.
# Any .map file left afterwards is deleted, so the image never holds one.
ARG SENTRY_ORG=appahouse
ARG SENTRY_PROJECT=jellyfin-virtual-tv
ARG SOURCE_COMMIT
ARG GIT_SHA=unknown
RUN --mount=type=secret,id=SENTRY_AUTH_TOKEN,env=SENTRY_AUTH_TOKEN \
    npm run build \
    && find dist/client -name '*.map' -type f -delete

# Stage 2: Runtime
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends     ffmpeg     curl     && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./

# Bake the commit SHA and build timestamp into the image so /health can report
# what's running. Pass --build-arg GIT_SHA=$(git rev-parse --short HEAD); on
# Coolify, configure the build arg to use $SOURCE_COMMIT.
# BUILD_DATE is computed at build time via `date` — no need to pass it.
ARG GIT_SHA=unknown
RUN printf '{"version":"%s","builtAt":"%s"}\n' "$GIT_SHA" "$(date -u +%FT%TZ)" > /app/version.json

# Runs as the `node` user (#27). The entrypoint fixes ownership of volumes
# written by older root images, then drops root before starting node.
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod 0755 /app/docker-entrypoint.sh \
    && command -v setpriv \
    && mkdir -p /app/data \
    && chown node:node /app/data

VOLUME ["/app/data"]
ENV DB_PATH=/app/data/virtual-tv.db
# JSON logs (logger.ts prints pretty logs unless NODE_ENV is production).
ENV NODE_ENV=production

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --retries=3   CMD curl -f http://localhost:3000/health || exit 1

ENTRYPOINT ["/app/docker-entrypoint.sh"]
