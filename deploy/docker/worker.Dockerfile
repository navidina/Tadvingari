# syntax=docker/dockerfile:1.7
#
# Worker image (apps/worker, BullMQ). One image, two pools selected by WORKER_QUEUES:
#   worker-render  WORKER_QUEUES=render  (CPU-heavy: HyperFrames CLI + chrome-headless-shell + ffmpeg)
#   worker-ai      WORKER_QUEUES=ai      (I/O-bound: STT/LLM/TTS/image providers, ffmpeg for audio)
#
# Contents beyond Node 22:
#   - chrome-headless-shell, pinned to the build HyperFrames 0.10.10 is tested with (BeginFrame
#     deterministic capture), linked at a stable path for HYPERFRAMES_BROWSER_PATH
#   - ffmpeg/ffprobe (Debian bookworm package, libx264 + aac)
#   - Persian fonts registered with fontconfig (Vazirmatn, Sahel, Samim, Shabnam — SIL OFL 1.1, copied
#     from the pinned npm packages so render output matches the web editor), Noto for fallbacks/emoji
#
# Build from the repository root:
#   docker build -f deploy/docker/worker.Dockerfile -t tadvingari/worker:$(git rev-parse --short HEAD) .
#
# Only linux/amd64 is supported (chrome-for-testing publishes no linux-arm64 headless shell).

ARG NODE_IMAGE=node:22.23.5-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app

# ---------------------------------------------------------------- dependencies
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc package.json ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch --prod
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile --prod --filter "@tadvingari/worker..." \
 && rm -rf apps/web apps/api tools services

# ---------------------------------------------------------------- browser
FROM ${NODE_IMAGE} AS browser
ARG CHROME_HEADLESS_SHELL_VERSION=158.0.8127.88
ARG PUPPETEER_BROWSERS_VERSION=3.3.1
RUN npx --yes @puppeteer/browsers@${PUPPETEER_BROWSERS_VERSION} install \
      chrome-headless-shell@${CHROME_HEADLESS_SHELL_VERSION} --path /opt/browsers \
 && BIN=$(find /opt/browsers -type f -name chrome-headless-shell | head -1) \
 && test -n "$BIN" \
 && ln -s "$(dirname "$BIN")" /opt/browsers/current

# ---------------------------------------------------------------- runtime
FROM ${NODE_IMAGE} AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates tini ffmpeg fontconfig \
      libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libdbus-1-3 libxkbcommon0 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 \
      libcairo2 libxshmfence1 libx11-6 libxcb1 libxext6 \
      fonts-noto-core fonts-noto-color-emoji fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

COPY --from=browser /opt/browsers /opt/browsers
WORKDIR /app
COPY --from=deps --chown=node:node /app /app
COPY --chown=node:node NOTICE /app/NOTICE
COPY --chown=node:node third_party /app/third_party

# Register the pinned Persian fonts system-wide (Chromium resolves CSS font-family through fontconfig
# when a composition does not embed the font file itself). Licence files are kept alongside.
RUN set -eu; dest=/usr/share/fonts/truetype/tadvingari; mkdir -p "$dest"; \
    for pkg in vazirmatn sahel-font samim-font shabnam-font; do \
      dir=$(find /app/node_modules/.pnpm -maxdepth 3 -type d -path "*/node_modules/$pkg" | head -1); \
      test -n "$dir" || { echo "font package $pkg missing" >&2; exit 1; }; \
      mkdir -p "$dest/$pkg"; \
      find "$dir" -name '*.ttf' -not -path '*/misc/*' -not -path '*/Round-Dots/*' -exec cp {} "$dest/$pkg/" \; ; \
      for f in OFL.txt LICENSE LICENSE.txt; do [ -f "$dir/$f" ] && cp "$dir/$f" "$dest/$pkg/" || true; done; \
    done; \
    fc-cache -f >/dev/null; fc-list | grep -qi vazirmatn

ENV NODE_ENV=production \
    CONTAINER=true \
    WORKER_QUEUES=render \
    HYPERFRAMES_BROWSER_PATH=/opt/browsers/current/chrome-headless-shell \
    HYPERFRAMES_NO_TELEMETRY=1 \
    HYPERFRAMES_NO_UPDATE_CHECK=1 \
    HYPERFRAMES_SKIP_SKILLS=1 \
    RENDER_WORKDIR=/work/renders \
    RENDER_CONCURRENCY=1 \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    FFPROBE_PATH=/usr/bin/ffprobe \
    NODE_OPTIONS=--enable-source-maps
RUN mkdir -p /work/renders && chown -R node:node /work \
 && "$HYPERFRAMES_BROWSER_PATH" --version
USER node
WORKDIR /app/apps/worker
VOLUME ["/work"]
# BullMQ workers drain on SIGTERM (apps/worker/src/main.ts forces exit after 60 s); give pods ≥ 90 s.
STOPSIGNAL SIGTERM
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/apps/worker/node_modules/.bin/tsx", "src/main.ts"]
