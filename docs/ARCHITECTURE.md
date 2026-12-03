# Tadvingari (تدوین‌گر) — Architecture & Build Contract

Persian-first online video editor built on HyperFrames (Apache-2.0). Editing is free; AI features
consume **tokens** bought with Rial. Product roadmap (Persian): `docs/roadmap-fa.md`.

This file is the **build contract**: module boundaries, ownership, and the shared types every module
codes against. If you change a contract, update this file in the same change.

## Stack

- Node 22, TypeScript (strict, ESM, `"type": "module"`), **pnpm workspaces** (`pnpm-workspace.yaml`).
- `apps/web` — Next.js (App Router, React 19), RTL Persian UI, Vazirmatn font, Tailwind CSS v4.
- `apps/api` — Fastify 5 + zod, JWT (jose) auth.
- `apps/worker` — BullMQ processors (Redis). Two pools: `render` (CPU, HyperFrames) and `ai`.
- PostgreSQL 16 via **Drizzle ORM** (`pg` driver) — Prisma is NOT used (its engine download is blocked).
- Object storage: S3-compatible (`@aws-sdk/client-s3`; ArvanCloud/MinIO in prod) with a local-disk
  driver for dev/tests.
- Tests: **vitest** for unit/integration; Playwright for web E2E (use the preinstalled browser; if a
  project pins `@playwright/test`, launch with `executablePath: '/opt/pw-browsers/chromium'`).
- HyperFrames CLI `hyperframes@0.10.10` (pinned exact). Render env:
  `HYPERFRAMES_BROWSER_PATH` (dev: `/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell`),
  `HYPERFRAMES_NO_TELEMETRY=1`, `HYPERFRAMES_NO_UPDATE_CHECK=1`, `HYPERFRAMES_SKIP_SKILLS=1`.
  Verified: `hyperframes render -o out.mp4` in a project dir with `index.html` renders Persian RTL
  text correctly with a local `@font-face` Vazirmatn woff2 and a local `gsap.min.js`.
- **No runtime dependency on foreign CDNs** (users are in Iran): GSAP, fonts and the player runtime
  are served from our own origin / bundled into each render project.
- Never use HeyGen name/branding in the product; never call `hyperframes share|publish|auth`.

## Repository layout and ownership

```
packages/shared      @tadvingari/shared     types (ProjectDoc, Word, Job…), zod schemas, plans, token
                                            operation costs, pricing formula, Persian utils (digits,
                                            normalization), money/rial formatting.
packages/db          @tadvingari/db         Drizzle schema, migrations, seed, `createDb(url)`.
packages/templates   @tadvingari/templates  TemplateDef registry: caption styles, motion-text,
                                            occasion/seasonal scenes. Pure functions → HTML/CSS/JS.
packages/composer    @tadvingari/composer   ProjectDoc → HyperFrames project (index.html + files).
                                            Isomorphic (used by browser preview and render worker).
packages/renderer    @tadvingari/renderer   `Renderer` interface + HyperFramesRenderer (CLI spawn,
                                            progress parse) + ffmpeg/ffprobe utils (probe, silence
                                            detect, cut, extract audio, thumbnail, watermark check).
packages/ai          @tadvingari/ai         Provider interfaces + implementations + mocks + ModelRouter:
                                            STT, TTS, LLM, translation, image gen, video gen,
                                            background removal; Persian text post-processing.
packages/storage     @tadvingari/storage    `ObjectStorage` interface; S3 + local-disk drivers; signed URLs.
packages/billing     @tadvingari/billing    Wallet ledger (credit/reserve/settle/release/expire), plan
                                            entitlements, render-minute quota, token pricing, payment
                                            gateway adapters (mock, Zarinpal), invoice numbering/VAT.
                                            Used by BOTH api and worker.
packages/queue       @tadvingari/queue      BullMQ queue names, typed job payloads, enqueue helpers,
                                            job progress pub/sub (Redis) — shared by api and worker.
apps/api             @tadvingari/api        HTTP API. Route modules under `src/routes/<area>/`.
apps/worker          @tadvingari/worker     BullMQ processors under `src/processors/<jobType>.ts`.
apps/web             @tadvingari/web        Next.js UI.
services/stt-whisper Python FastAPI service wrapping faster-whisper (word timestamps).
tools/               Phase-0 tooling: render benchmark, STT WER evaluation, load scripts.
docs/                Product, research, legal, ops docs.
deploy/              docker-compose, Dockerfiles, k8s/KEDA autoscaling manifests.
third_party/         HyperFrames LICENSE, NOTICE, MODIFICATIONS.md (Apache-2.0 §4 compliance).
```

## Core shared types (`@tadvingari/shared`)

```ts
type Aspect = '9:16' | '1:1' | '16:9';            // 1080x1920, 1080x1080, 1920x1080 (scale for 720p)
type Quality = '720p' | '1080p';                  // 720p free+watermark; 1080p needs Pro or tokens

interface Word { text: string; start: number; end: number; confidence?: number }   // seconds
interface CaptionSegment { id: string; start: number; end: number; words: Word[] }

interface Transform { x: number; y: number; scale: number; rotation: number; opacity: number } // x,y in % of frame, 50/50 = centre
interface Transition { type: 'none'|'fade'|'slide-left'|'slide-right'|'slide-up'|'zoom'|'blur'|'wipe'; duration: number }

interface ClipBase { id: string; start: number; duration: number; transitionIn?: Transition; transitionOut?: Transition }
interface VideoClip extends ClipBase { kind: 'video'; assetId: string; mediaStart: number; speed: number; volume: number; fit: 'cover'|'contain'; transform: Transform }
interface ImageClip extends ClipBase { kind: 'image'; assetId: string; fit: 'cover'|'contain'; transform: Transform; kenBurns?: boolean }
interface AudioClip extends ClipBase { kind: 'audio'; assetId: string; mediaStart: number; speed: number; volume: number; fadeIn: number; fadeOut: number }
interface TextClip  extends ClipBase { kind: 'text'; text: string; style: TextStyle; animation: string; transform: Transform }
interface MotionClip extends ClipBase { kind: 'motion'; templateId: string; params: Record<string, string|number|boolean> }
type Clip = VideoClip | ImageClip | AudioClip | TextClip | MotionClip;

interface Track { id: string; kind: 'video'|'image'|'audio'|'text'|'motion'; clips: Clip[]; muted?: boolean; hidden?: boolean; locked?: boolean }

interface ProjectDoc {
  schemaVersion: 1;
  aspect: Aspect;
  fps: 30;
  duration: number;                 // seconds
  background: string;               // css color
  tracks: Track[];                  // array order = z-order (last = front)
  captions?: { styleId: string; segments: CaptionSegment[]; position: 'bottom'|'center'|'top'; fontScale: number; highlightColor?: string; enabled: boolean };
  cuts?: { start: number; end: number }[];   // removed ranges (silence cut) applied to source media
  brandKitId?: string | null;
}
```
`shared` exports zod schemas for all of the above (`projectDocSchema`, …) plus helpers:
`emptyProjectDoc(aspect)`, `aspectSize(aspect, quality)`, `toPersianDigits`, `normalizePersian`
(ي→ی, ك→ک, ZWNJ fixes), `formatRial/Toman`.

### Token economy (constants in `shared/src/tokens.ts`, overridable from DB `pricing_config`)

| op key            | tokens            | unit        |
|-------------------|-------------------|-------------|
| `render`          | 0                 | —           |
| `transcribe`      | 1                 | per started minute |
| `silence_cut`     | 1                 | per started minute |
| `tts`             | 3                 | per started minute of output |
| `director`        | 5                 | per video   |
| `text_to_video`   | 5 + tts + transcribe | per video |
| `long_to_shorts`  | 2                 | per source minute |
| `translate`       | 1                 | per minute of captions |
| `dub`             | 4                 | per minute (translate + tts) |
| `image_gen`       | 4                 | per image   |
| `bg_remove`       | 1                 | per image   |
| `cover`           | 4                 | per cover   |
| `video_gen`       | 40                | per 5 s     |

`estimateTokens(op, {seconds, count})` is the single source of truth (API shows it before running;
worker charges with it). Rial price per token =
`costUsdPerToken × fxRate × (1 + fxBuffer) × margin` (`priceTokenRial()`), target AI gross margin ≥ 60 %.

### Wallet flow (ledger, never mutate balances without a ledger row)
1. API `POST /v1/ai/<op>` → estimate → `reserve(wallet, tokens)` (fails 402 if insufficient) → enqueue job with `reservationId`.
2. Worker success → `settle(reservationId, actualTokens)` (actual ≤ reserved; remainder released).
3. Worker failure (final attempt) → `release(reservationId)` = refund. Expensive ops (`video_gen`) require a
   preview/confirm step (`status=awaiting_confirmation`) before charging.
Free monthly grant per plan (expires end of month), purchased packages (long expiry), subscription grants.

### Plans (`shared/src/plans.ts`)
`free` (720p+watermark, 30 render-min/month, 10 gift tokens/month), `pro` (1080p no watermark, 200 tokens/month,
premium templates, priority queue, 300 render-min), `business` (teams, brand kit, API, shared wallet, 1000 tokens/month).
Prices are config (seeded), Rial.

## Job types (BullMQ queue names)
`render` queue: `render`. `ai` queue: `transcribe`, `silence_cut`, `tts`, `director`, `text_to_video`,
`long_to_shorts`, `translate`, `dub`, `image_gen`, `video_gen`, `bg_remove`, `cover`.
Every job row in DB table `jobs` (`id, type, status: queued|running|awaiting_confirmation|succeeded|failed|canceled,
progress 0..100, input jsonb, output jsonb, error, reservation_id, tokens_charged, provider, provider_cost_usd`).
Job progress is pushed via Redis pub/sub channel `job:<id>` and exposed to the browser as SSE
`GET /v1/jobs/:id/events`.

## API conventions
- Prefix `/v1`. JSON. Errors: `{ error: { code, message, messageFa } }`.
- Auth: `POST /v1/auth/otp/request {phone}` → SMS; `POST /v1/auth/otp/verify {phone, code}` → `{accessToken, refreshToken}`.
  Bearer JWT for users; `X-Api-Key` for the business render API (`/v1/public/*`).
- Uploads: `POST /v1/assets` (init → presigned PUT or direct multipart for local driver), `POST /v1/assets/:id/complete` (probe, enforce ≤ 3 min for MVP free flow, thumbnail).
- Route areas (each a Fastify plugin in `apps/api/src/routes/<area>/index.ts`, registered in `src/app.ts`):
  `auth, users, teams, assets, projects, templates, jobs, ai, wallet, billing, payments, invoices, plans,
  brandkits, apikeys, public, marketplace, referrals, music, reports, waitlist, admin, analytics`.

## Rendering
Composer produces a directory: `index.html`, `gsap.min.js`, `fonts/*.woff2`, `assets/*` (symlinks or
downloaded media). Renderer runs `hyperframes render -o out.mp4 [--quality]` there, parses `@hf-progress`
lines for progress, then uploads output. Free tier → 720p + watermark (composer injects watermark layer).
The renderer is behind an interface so HyperFrames can be swapped/forked (risk mitigation).
Browser preview uses the same composer output inside an iframe with the HyperFrames runtime/player
(`@hyperframes/player`) served from our origin; only the final export is server-rendered.

## Environment variables (see `.env.example`)
`DATABASE_URL, REDIS_URL, JWT_SECRET, STORAGE_DRIVER=local|s3, STORAGE_LOCAL_DIR, S3_*, PUBLIC_BASE_URL,
SMS_PROVIDER=console|kavenegar, KAVENEGAR_API_KEY, PAYMENT_GATEWAY=mock|zarinpal, ZARINPAL_MERCHANT_ID,
ZARINPAL_SANDBOX, STT_PROVIDER=mock|whisper-service|openai-compatible, WHISPER_SERVICE_URL,
LLM_PROVIDER=mock|anthropic|openai-compatible, ANTHROPIC_API_KEY, TTS_PROVIDER=mock|…, IMAGE_PROVIDER, VIDEO_PROVIDER,
HYPERFRAMES_BROWSER_PATH, FX_RATE_*`.
Everything must run end-to-end locally with all providers = `mock` and no external network.

## Local dev
`pnpm i` → `cp .env.example .env` → `pnpm services:start` (Postgres + Redis + role/db, idempotent) →
`pnpm db:migrate && pnpm db:seed` → `pnpm dev` (api :4000, web :3000, worker).
Postgres: `service postgresql start` (cluster 16/main, port 5432). Redis: `redis-server --daemonize yes`.
Dev admin: `09120000000` (seeded with a 1,000-token wallet); OTP printed by the console SMS sender.

## Foundation decisions (binding for all modules)

### Toolchain and module format
- **TypeScript 5.9.3** (pinned). TS 7 (Go-native) has no JS compiler API, which Next.js needs.
- `tsconfig.base.json`: `target ES2022`, `module ESNext`, `moduleResolution Bundler`, `strict` (plus the
  extra strictness flags set in that file), `isolatedModules`, `noEmit`, `types: []`
  (each package opts into `node`/DOM). **Imports are extensionless** (`./foo`, not `./foo.js`).
- **No build step for workspace packages.** Every package's `exports` points at `src/*.ts`; api, worker
  and scripts run with `tsx`, tests with vitest, and Next.js compiles them via `transpilePackages`.
  `pnpm -r build` only builds `apps/web`.
- Every package has `typecheck` (`tsc -p tsconfig.json`) and `test` (`vitest run`). The acceptance gate is
  `pnpm -r typecheck && pnpm -r test` from the root.
- Pinned versions: zod 4 (use v4 API: `z.email()`, `z.url()`, `z.partialRecord`), drizzle-orm 0.45 /
  drizzle-kit 0.31 / pg 8, bullmq 6 + ioredis 6, fastify 5 + jose 6, next 16 + react 19 + tailwindcss 4,
  vitest 5, tsx 4, hyperframes 0.10.10. Add dependencies with `pnpm --filter <pkg> add <dep>@<exact>`
  (`.npmrc` has `save-exact`).

### Environment
`loadEnv(process.env)` from `@tadvingari/shared` is the only way to read server config; every key has a
default that runs fully local with mocks (`.env.example` lists them all and matches the defaults).
Additions beyond the list above: `WORKER_QUEUES` (default `render,ai`) selects the queues a worker
process consumes; `QUEUE_PREFIX` (default `tadv`) is the BullMQ key prefix shared by api and worker.
Production refuses the dev `JWT_SECRET`. The web app reads only `NEXT_PUBLIC_API_URL`.

### Database (`@tadvingari/db`)
- The schema for **all phases** (38 tables) exists from the start in `packages/db/src/schema/*`; pg enums
  are generated from the `shared` const arrays so the TS unions and DB enums cannot drift.
- Schema change → edit `src/schema/*` → `pnpm db:generate --name <change>` → commit the SQL in
  `packages/db/migrations`. Never edit an applied migration.
- `createDb(url, {max, applicationName, logger})` returns a typed Drizzle client (`Database`);
  functions that may run inside a transaction take `DbOrTx`. `int8` values are parsed as JS numbers.
- `seedDatabase(db, {force?})` is idempotent: plans, token packages, `pricing_config` keys, admin user +
  wallet (lot + ledger row), system music/SFX rows.
- **Tests:** `createTestDatabase(prefix, {seed?})` (`@tadvingari/db/testing`) creates a uniquely named
  database (`t_<prefix>_<base36 time>_<hex>`), migrates (and optionally seeds) it, and returns
  `{ db, url, name, drop() }`. Every test file that touches Postgres uses its own and drops it in
  `afterAll`. `dropStaleTestDatabases()` cleans leftovers.

### Wallet ledger semantics (implemented by `@tadvingari/billing`)
- `wallets.balance` = tokens owned; `wallets.reserved` = tokens held by active reservations; available =
  `balance − reserved`. DB check constraints enforce `0 ≤ reserved ≤ balance`.
- `token_lots` record each credit (`source`: grant/purchase/subscription/referral/admin/refund,
  `remaining`, `expires_at`). Settling consumes lots **soonest-expiry first** (non-expiring last) and
  stores the consumption on the reservation (`lots_consumed`).
- `wallet_transactions` is append-only: `amount` is the signed change to `balance`; `reserve`/`release`
  rows have `amount = 0` and carry `reserved_delta`; every row stores `balance_after` and
  `reserved_after`. Balance and reserved are changed only in the same DB transaction that writes the row
  (row lock on the wallet).

### Queue (`@tadvingari/queue`)
- Queue names come from `queueForJobType(type)` (`render` or `ai`). The BullMQ job id **equals the DB
  `jobs.id`**, so cancel/inspect work from either side. Payload: `JobPayload<T>` = `{ jobId, type, input,
  userId, teamId, projectId, walletId, reservationId, apiKeyId?, requestedAt }`.
- `enqueueJob(conn, payload, {prefix, priority, delay, attempts})`; priorities `PRIORITY.high|normal|low`
  (Pro/Business plans → high).
- Progress: `publishProgress(redis, event)` stores the last event at `job:<id>:last` (24 h) and publishes
  on `job:<id>`. The API uses one `ProgressHub` (single subscriber connection, multiplexed) for SSE.
- Tests isolate Redis by using a unique queue prefix per test file.

### API (`apps/api`)
- `buildApp(deps: AppDeps)` (from `@tadvingari/api`) builds the Fastify instance with injected
  `{ env, db, redis, storage, sms?, ai?, payments?, queuePrefix?, now? }`; `src/server.ts` is the only
  place that creates real connections. `ai`, `payments`, `sms` and `progressHub` are lazy getters.
- Each route area is a plugin at `src/routes/<area>/index.ts`, mounted at **`/v1/<area>`** (so inside
  the plugin routes are relative: `fastify.get('/me', …)` in `users` → `GET /v1/users/me`).
  `/healthz` and `/readyz` are unprefixed.
- Decorators: `app.requireUser`, `app.optionalUser`, `app.requireAdmin` (re-checks role in DB),
  `app.requireApiKey(scope)` as `preHandler`s; `req.user` / `req.apiKey`; `app.enqueue(payload, opts)`;
  `app.now()`. Validation via `validate(req, { body, query, params })` with shared zod schemas. Throw
  `AppError(code, …)` from `@tadvingari/shared`; the error plugin renders
  `{ error: { code, message, messageFa, details? } }`.
- **Tests:** `createTestApp(prefix, { env?, seed?, setup?, overrides? })` in `apps/api/test/helpers.ts`
  gives `{ app, db, redis, storage (MemoryStorage), sms (ConsoleSmsSender), env, queuePrefix,
  createUser, tokenFor, auth, close }` with its own database and queue prefix.

### Worker (`apps/worker`)
- A processor is `export const process<Pascal>: JobProcessor<'<type>'>` in
  `src/processors/<type>.ts`, registered in `src/processors/index.ts`. It receives
  `ProcessorContext<T>` = `{ jobId, type, input (validated), payload, attempt, runtime, log, signal,
  progress(pct, messageFa?), workDir() }` and returns `{ output, tokensCharged?, provider?,
  providerCostUsd?, status? }`.
- `runJob` owns the lifecycle: marks running, validates input with `jobInputSchemas`, calls the
  processor, settles the reservation with `tokensCharged` (default = reserved) on success, releases it on
  final failure or cancel, publishes progress, and turns 4xx `AppError`s into non-retryable failures.
  `status: 'awaiting_confirmation'` skips settlement (preview/confirm flow).
- `WorkerRuntime` exposes `env, db, redis, storage, ai, renderer, billing, queuePrefix`; ai and renderer
  are created lazily.

### Storage (`@tadvingari/storage`)
- `ObjectStorage` interface; object keys come only from `keys.ts` helpers (`assetOriginalKey`,
  `renderOutputKey`, …; `isSafeKey` rejects traversal). `MemoryStorage` is the in-process test double
  used by api/worker tests.

### Web (`apps/web`)
- Next.js App Router under `src/app` with route groups `(marketing)`, `(auth)`, `(dashboard)`,
  `(editor)`. `<html lang="fa" dir="rtl">`. Vazirmatn is self-hosted via `next/font/local` from the
  `vazirmatn` npm package (`--font-vazirmatn`); no Google Fonts or CDN requests (asserted by the
  Playwright smoke test).
- Tailwind v4 (`@import "tailwindcss"` in `globals.css`). Tokens: brand palette `brand-*` (violet) and
  `accent-*` (saffron) in `@theme`; semantic colours `bg, surface, surface-muted, fg, fg-muted, border,
  ring, primary, primary-fg, success, warning, danger` as CSS variables that switch for dark mode.
  Theme = `data-theme="light|dark"` on `<html>` (set before paint by `THEME_INIT_SCRIPT`), else the OS
  preference; the `dark:` variant follows `data-theme`.
- `src/lib/api.ts`: `ApiClient` (JSON, `ApiError` with `code`/`messageFa`, bearer token, single-flight
  refresh on `401 TOKEN_EXPIRED` then one retry, `TokenStore` in localStorage with memory fallback),
  `createAuthApi`, `createUsersApi`, `getApiClient()`. Feature areas add `create<Area>Api(client)`
  helpers in their own `src/lib/api/*.ts` files using the shared DTO types.
- `src/lib/auth-context.tsx`: `AuthProvider` / `useAuth()` (`status`, `user`, `teams`, `requestOtp`,
  `verifyOtp`, `logout`, `reload`).
- Playwright: `pnpm --filter @tadvingari/web e2e` after `build`; launches `/opt/pw-browsers/chromium`,
  runs `next start` on `PW_PORT` (default 3100) unless `PW_BASE_URL` is set.

### Templates (`@tadvingari/templates`) — fragment conventions
- `render(ctx)` returns `{ html, css, script, fonts }`. The composer places `html` inside the instance's
  timed container (`class="clip"` + `data-start/data-duration/data-track-index`, full-frame), adds `css`
  to the composition styles and appends `script` after the timeline variable (`ctx.timelineVar`) exists.
  Caption containers should also carry `data-timeline-role="captions"` (HyperFrames caption contract).
- Output never contains element ids; every class is prefixed `${instanceId}-` and the root is
  `.${instanceId}-root` (absolute, full-frame, `dir="rtl"`). Scripts are an IIFE that only add tweens to
  the timeline inside `[ctx.start, ctx.start + ctx.duration]` (no media control, no visibility, no
  `Math.random`). `fonts` lists the built-in families to bundle (always includes Vazirmatn).
- Caption templates read `ctx.captions` (segment/word times relative to the clip start, `position`,
  `fontScale`, `highlightColor` overrides the `highlightColor` param); without `ctx.captions` they render
  sample Persian captions (gallery preview).
- `@tadvingari/templates/lib` exports the shared helpers, including the font registry
  (`BUILTIN_FONT_FACES` with npm package + path for each woff2, `fontFaceCss(families, urlFor)`,
  `FONT_VAZIRMATN/SHABNAM/SAHEL/SAMIM`) for the composer's `staticFiles()`.
