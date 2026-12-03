# syntax=docker/dockerfile:1.7
#
# Prometheus exporter (tools/metrics-exporter): BullMQ backlog per queue (KEDA scaling input) and
# business metrics from Postgres (render minutes, cost per minute, AI token margin).
#
#   docker build -f deploy/docker/metrics-exporter.Dockerfile -t tadvingari/metrics-exporter .

ARG NODE_IMAGE=node:22.23.5-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch --prod
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --prod --filter "@tadvingari/metrics-exporter..." \
 && rm -rf apps services tools/stt-eval tools/render-benchmark tools/ops-check

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    METRICS_PORT=9464
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=deps --chown=node:node /app /app
COPY --chown=node:node NOTICE /app/NOTICE
USER node
WORKDIR /app/tools/metrics-exporter
EXPOSE 9464
HEALTHCHECK --interval=15s --timeout=3s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.METRICS_PORT||9464)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/tools/metrics-exporter/node_modules/.bin/tsx", "src/main.ts"]
