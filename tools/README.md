# tools — Phase-0 and operations tooling

Workspace packages (`pnpm-workspace.yaml` includes `tools/*`) that de-risk the product before and during
the MVP and support operations. Each is TypeScript strict, run with `tsx`, imports workspace packages
directly, and has vitest tests (`pnpm --filter <name> test`, `pnpm --filter <name> typecheck`).
Only `metrics-exporter` is deployed (`deploy/docker/metrics-exporter.Dockerfile`).

| Package | Purpose | Entry points |
|---|---|---|
| `@tadvingari/stt-eval` (`tools/stt-eval`) | Persian STT evaluation: Persian-aware normalisation (ی/ک, hamza, ZWNJ policy, digits → number words), WER/CER with bootstrap CI95, per-tag breakdown (noise/accent/domain), paired comparison, word-timing drift, top substitutions; Persian Markdown report. Can produce hypotheses through the `@tadvingari/ai` STT providers (mock, whisper-service, openai-compatible). Method: `docs/research/stt-evaluation.md`. | `pnpm --filter @tadvingari/stt-eval start score --data <dir> [--out report.md] [--json r.json]`<br>`… start transcribe --data <dir> --provider whisper-service --url http://localhost:8001 --label whisper-small`<br>`… start normalize "<text>"` |
| `@tadvingari/render-benchmark` (`tools/render-benchmark`) | Renders real product samples (talking head + karaoke captions, shop promo, Nowruz greeting, Ken Burns slideshow, lesson) through `@tadvingari/composer` + the HyperFrames renderer, measures throughput, realtime factor, core-seconds and MB per output minute, and turns them into Rial cost per minute, per-plan worst case and servers needed at peak. Results: `docs/ops/scaling.md`. | `… start run --samples 5 --seconds 30 --qualities 720p,1080p --concurrency 2 --out out/run.md --json out/run.json`<br>`… start cost --from out/run.json --price-rial-hour 160000 --server-vcpus 8 --peak-minutes-hour 600` |
| `@tadvingari/metrics-exporter` (`tools/metrics-exporter`) | Prometheus exporter: BullMQ counts per queue/state (`tadv_queue_backlog`, `tadv_queue_load`), JSON `/scale` for KEDA's metrics-api scaler, and business metrics from Postgres (render minutes, cost per minute, AI tokens/cost/revenue/margin, payments, oldest queued job). Metric list: `docs/ops/monitoring.md`. | `pnpm --filter @tadvingari/metrics-exporter start` (env: `DATABASE_URL`, `REDIS_URL`, `QUEUE_PREFIX`, `METRICS_PORT`, `RENDER_NODE_RIAL_PER_HOUR`, `RENDER_SLOTS_PER_NODE`) |
| `@tadvingari/ops-check` (`tools/ops-check`) | Executable checks: runs the KPI/gate/growth SQL blocks of `docs/product/*.md` (read-only transaction) and prints a Markdown report; static checks of `deploy/` (compose, k8s, KEDA wiring, env var names vs `envSchema`, Dockerfiles) and licence files (`third_party/`, `NOTICE`, OFL fonts, no commercial font bundled); re-enqueues DB jobs that BullMQ lost. | `pnpm --filter @tadvingari/ops-check kpi [--gates] [--growth] [--only a,b] [--out kpi.md]`<br>`… check`<br>`… requeue [--apply]` |
| `@tadvingari/e2e-live` (`tools/e2e-live`) | Live end-to-end harness: fresh seeded DB, Redis, local storage, mock providers, api + worker + built web on random ports; drives OTP login, upload, transcription, caption edit/style, silence cut, free/paid renders, mock-gateway top-up and invoice, every AI job with token checks, the public render API with a signed webhook, aspect renders and the web editor in Chromium. Report: `docs/E2E-REPORT.md`. | `pnpm e2e:live [--demo] [--steps A,B,C] [--no-web]` (= `pnpm --filter @tadvingari/e2e-live run run`) |

Conventions:

- Inputs that are personal data (interview audio, STT samples) are never committed; fixtures in the repo
  are synthetic.
- Outputs go to `tools/<tool>/out/` (gitignored).
- Rendering tools use the same env as the worker: `HYPERFRAMES_BROWSER_PATH`, `HYPERFRAMES_NO_TELEMETRY=1`,
  `HYPERFRAMES_NO_UPDATE_CHECK=1`, `HYPERFRAMES_SKIP_SKILLS=1`. They never run `hyperframes share`,
  `publish`, `auth` or `telemetry`.
- Tests that touch Postgres create their own database (`createTestDatabase`); Redis tests use a unique
  key prefix and delete their keys; servers listen on ephemeral ports.

Not built (yet): API load scripts and a font-shaping screenshot diff; the render benchmark and the
composer's preview tests cover Persian shaping in rendered output for now.
