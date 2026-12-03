# Tadvingari (تدوین‌گر) — Architecture & Build Contract

Persian-first online video editor built on HyperFrames (Apache-2.0). Editing is free; AI features
consume **tokens** bought with Rial. Product roadmap (Persian): `docs/roadmap-fa.md`.

This file is the **build contract**: module boundaries, ownership, and the shared types every module
codes against. If you change a contract, update this file in the same change.

## Stack

- Node 22, TypeScript (strict, ESM, `"type": "module"`), **pnpm workspaces** (`pnpm-workspace.yaml`).
- `apps/web` — Next.js (App Router, React 19), RTL Persian UI, Vazirmatn font, Tailwind CSS.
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
`pnpm i` → `pnpm db:migrate && pnpm db:seed` → `pnpm dev` (api :4000, web :3000, worker).
Postgres: `service postgresql start` (cluster 16/main, port 5432). Redis: `redis-server --daemonize yes`.
