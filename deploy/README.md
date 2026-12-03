# deploy

Container images, a single-host compose stack and Kubernetes manifests (KEDA autoscaling).
Operations docs: `docs/ops/runbook.md`, `docs/ops/monitoring.md`, `docs/ops/scaling.md`.

```
deploy/
  docker/
    api.Dockerfile              Node 22 slim; apps/api run by tsx (workspace TS source, no build step);
                                also runs migrations/seed (packages/db)
    worker.Dockerfile           Node 22 + chrome-headless-shell 158.0.8127.88 + ffmpeg + Persian fonts
                                (Vazirmatn/Sahel/Samim/Shabnam from the pinned npm packages) + HYPERFRAMES_* env
    web.Dockerfile              Next.js standalone output (NEXT_OUTPUT_STANDALONE=1), NEXT_PUBLIC_API_URL build arg
    metrics-exporter.Dockerfile tools/metrics-exporter (queue depth for KEDA + business metrics)
    *.Dockerfile.dockerignore   per-image ignore files (BuildKit); build context = repo root
  docker-compose.yml            postgres:16, redis:7, minio (+ bucket init), migrate, api, worker-render,
                                worker-ai, web, stt-whisper; profile `monitoring`: metrics-exporter
  .env.example                  variables for docker-compose.yml (copy to deploy/.env)
  k8s/                          kustomize base: namespace, configmap, secret template, redis, api, web,
                                worker-render, worker-ai, metrics-exporter, KEDA ScaledObjects,
                                stt-whisper, ingress, migrate Job, nightly pg_dump CronJob
  nginx/                        reverse proxy for the single host + ArvanCloud CDN settings (Persian)
```

## Single host (compose)

```bash
cp deploy/.env.example deploy/.env           # fill in secrets (openssl rand -base64 48)
docker compose -f deploy/docker-compose.yml --env-file deploy/.env config -q   # validate
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
docker compose -f deploy/docker-compose.yml --env-file deploy/.env --profile monitoring up -d
```

`migrate` runs Drizzle migrations and the idempotent seed, and `api`/workers start only after it
succeeds. Required variables use `${VAR:?}` so an incomplete env fails at `config` time.

## Kubernetes

1. Install KEDA (>= 2.12) and ingress-nginx; provision Postgres 16 (managed or an operator) and an
   S3 bucket (ArvanCloud object storage).
2. Create the Secret from the secret store (`k8s/secrets.example.yaml` lists the keys).
3. Per release: build and push the four images tagged with the git SHA, run
   `k8s/migrate-job.yaml` and wait for completion, then `kubectl apply -k deploy/k8s`.

### Autoscaling (KEDA)

Every BullMQ job is enqueued with a priority, so waiting jobs live in the `<prefix>:<queue>:prioritized`
sorted set — KEDA's Redis *list* scaler would read 0. The metrics-exporter serves live counts on
`GET /scale` (`{"render":{"backlog":…,"active":…,"delayed":…,"load":…},"ai":{…}}`), and each
ScaledObject combines:

- a `metrics-api` trigger on `<queue>.load` (= waiting + prioritized + active; target = jobs per pod),
  which also wakes the pool from zero, and
- a `cron` trigger (Asia/Tehran, 08:00–24:00) holding a warm baseline during the day; outside that
  window an idle pool scales to **zero** after `cooldownPeriod`.

`fallback` keeps 2 render pods if the exporter is unreachable. Capacity numbers: `docs/ops/scaling.md`.

## Rules

- **Hosting in Iran** (data residency, latency, payment gateways): ArvanCloud or similar.
- **No foreign CDNs at runtime**: fonts, GSAP and the player are served from our origin or bundled into
  each render project.
- Licence files travel with every image (`/app/NOTICE`, `/app/third_party/`).
- Secrets never live in committed files; `loadEnv` refuses the dev JWT secret in production.
- Images never run `hyperframes share|publish|auth|telemetry`; `HYPERFRAMES_NO_TELEMETRY=1` and
  `HYPERFRAMES_NO_UPDATE_CHECK=1` are set in every image.
