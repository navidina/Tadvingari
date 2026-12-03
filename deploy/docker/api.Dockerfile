# syntax=docker/dockerfile:1.7
#
# API image (apps/api, Fastify). Workspace packages are consumed as TypeScript source and run with
# tsx (a production dependency of apps/api) — there is no separate build step.
#
# Build from the repository root:
#   docker build -f deploy/docker/api.Dockerfile -t tadvingari/api:$(git rev-parse --short HEAD) .
#
# The same image runs database migrations and the idempotent seed (see docker-compose.yml `migrate`
# and deploy/k8s/migrate-job.yaml):
#   cd /app/packages/db && /app/apps/api/node_modules/.bin/tsx src/scripts/migrate.ts

ARG NODE_IMAGE=node:22.23.5-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

# ---------------------------------------------------------------- dependencies
FROM base AS deps
# Lockfile-only layer first so dependency downloads are cached across source changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch --prod
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --prod --filter "@tadvingari/api..." \
 && rm -rf apps/web apps/worker tools services

# ---------------------------------------------------------------- runtime
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=4000 \
    TRUST_PROXY=loopback,uniquelocal \
    HYPERFRAMES_NO_TELEMETRY=1 \
    HYPERFRAMES_NO_UPDATE_CHECK=1 \
    HYPERFRAMES_SKIP_SKILLS=1 \
    NODE_OPTIONS=--enable-source-maps
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=deps --chown=node:node /app /app
# Licence notices travel with the image (Apache-2.0 §4).
COPY --chown=node:node NOTICE /app/NOTICE
COPY --chown=node:node third_party /app/third_party
USER node
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/apps/api/node_modules/.bin/tsx", "src/server.ts"]
