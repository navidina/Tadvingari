# deploy

Deployment manifests. Status: **skeleton** — filled in by the ops phase.

## Planned layout

```
deploy/
  docker/
    api.Dockerfile        Node 22 slim; runs apps/api via tsx (workspace TS source, no build step)
    worker.Dockerfile     Node 22 + ffmpeg + Chromium headless shell + Persian fonts (render pool)
    web.Dockerfile        Next.js standalone output
    stt-whisper.Dockerfile  -> services/stt-whisper/Dockerfile
  docker-compose.yml      postgres:16, redis:7, minio, api, worker-render, worker-ai, web, stt-whisper
  k8s/
    api.yaml, web.yaml    Deployments + HPA on CPU
    worker-render.yaml    Deployment with WORKER_QUEUES=render, RENDER_CONCURRENCY=1
    worker-ai.yaml        Deployment with WORKER_QUEUES=ai
    keda-render.yaml      KEDA ScaledObject on BullMQ `render` queue length (Redis list scaler)
    keda-ai.yaml          KEDA ScaledObject on the `ai` queue
```

## Deployment notes

- **Hosting in Iran** (data residency and latency): ArvanCloud or similar; S3-compatible object
  storage (`STORAGE_DRIVER=s3`, `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE=true`).
- **No foreign CDNs at runtime**: fonts, GSAP and the player are served from our origin or bundled
  into each render project. Images must not fetch fonts or scripts at runtime.
- Worker pools are split by `WORKER_QUEUES` (`render` CPU-heavy vs. `ai` I/O-bound) and share
  `QUEUE_PREFIX` with the API.
- Migrations run as a one-shot job before rollout: `pnpm db:migrate`. Seeding (`pnpm db:seed`) is
  idempotent and only inserts missing rows.
- Secrets (`JWT_SECRET`, `KAVENEGAR_API_KEY`, `ZARINPAL_MERCHANT_ID`, provider API keys, S3 keys) come
  from the platform's secret store, never from committed files. `loadEnv` refuses the dev JWT secret
  in production.
