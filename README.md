<div dir="rtl">

# تدوین‌گر

ویرایشگر آنلاین ویدیو، فارسی‌محور: زیرنویس خودکار فارسی، موشن‌تکست و قالب‌های مناسبتی، خروجی عمودی برای
ریلز و آپارات. تدوین رایگان است و قابلیت‌های هوش مصنوعی با **توکن** (خرید ریالی) کار می‌کنند. موتور رندر
بر پایهٔ HyperFrames (متن‌باز، Apache-2.0) است.

## اسناد

| سند | محتوا |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | قرارداد معماری، مالکیت ماژول‌ها، نوع‌های مشترک، جریان کیف پول و رندر |
| [`docs/ROADMAP-STATUS.md`](docs/ROADMAP-STATUS.md) | وضعیت هر بند نقشهٔ راه (انجام‌شده / ناقص / فقط انسانی) با شواهد، و تنظیمات ارائه‌دهنده‌های واقعی |
| [`docs/E2E-REPORT.md`](docs/E2E-REPORT.md) | گزارش اجرای زندهٔ سرتاسری محصول (api، worker و وب) با اعداد، و نمونهٔ خروجی در [`docs/demo/`](docs/demo/) |
| [`docs/roadmap-fa.md`](docs/roadmap-fa.md) | نقشهٔ راه محصول |

## اجرای محلی

پیش‌نیازها: Node نسخهٔ ۲۲٫۱۹ یا بالاتر، pnpm نسخهٔ ۱۰، PostgreSQL 16، Redis، ffmpeg و Chromium headless shell
(مسیرش در `HYPERFRAMES_BROWSER_PATH` در فایل `.env`).

```bash
pnpm install
cp .env.example .env            # پیش‌فرض‌ها: همهٔ سرویس‌ها mock، بدون نیاز به اینترنت
pnpm services:start             # روشن کردن Postgres و Redis و ساخت نقش/پایگاه‌داده
pnpm db:migrate && pnpm db:seed
pnpm dev                        # API روی ۴۰۰۰، وب روی ۳۰۰۰، و worker
```

سپس <http://localhost:3000> را باز کنید. ورود در محیط توسعه: شمارهٔ `09120000000` (مدیر سیستم). کد
یک‌بارمصرف در لاگ API چاپ می‌شود (`SMS_PROVIDER=console`).

## آزمون‌ها

```bash
pnpm typecheck                  # بررسی نوع‌ها در همهٔ بسته‌ها
pnpm test                       # vitest؛ هر مجموعه پایگاه‌دادهٔ جداگانهٔ خودش را می‌سازد و پاک می‌کند (SKIP_RENDER=1 برای رد کردن رندرهای واقعی)
pnpm --filter @tadvingari/web build && pnpm --filter @tadvingari/web e2e   # آزمون مرورگر (Playwright)
pnpm e2e:live                   # اجرای زندهٔ کل محصول روی پورت‌های تصادفی (حدود ۶ دقیقه؛ پس از build وب)
```

سرویس‌های پایتونی (اختیاری) آزمون جداگانه دارند؛ بخش انگلیسی پایین را ببینید.

</div>

---

# Tadvingari

Persian-first online video editor: automatic Persian captions, motion text and occasion templates,
vertical exports for Reels/Aparat. Editing is free; AI features consume **tokens** bought in Rial.
Rendering is built on HyperFrames (open source, Apache-2.0; see `NOTICE` and `third_party/hyperframes/`).

## Docs

| Doc | What |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Build contract, module ownership, shared types, wallet and render flows |
| [`docs/ROADMAP-STATUS.md`](docs/ROADMAP-STATUS.md) | Status of every roadmap item (done / partial / human-only) with evidence, plus real-provider env config (Persian) |
| [`docs/E2E-REPORT.md`](docs/E2E-REPORT.md) | Live end-to-end run of the whole product (api + worker + web) with numbers; sample output in [`docs/demo/`](docs/demo/) |
| [`docs/roadmap-fa.md`](docs/roadmap-fa.md) | Product roadmap (Persian) |
| [`docs/ops/`](docs/ops/), [`docs/api/public-api.md`](docs/api/public-api.md), [`docs/product/`](docs/product/) | Runbook, monitoring and scaling; public render API; pricing, KPIs, phase gates |

## Run it locally

Requirements: Node >= 22.19, pnpm 10, PostgreSQL 16, Redis, ffmpeg, and a Chromium headless shell for
rendering (`HYPERFRAMES_BROWSER_PATH` in `.env`; the dev-container path is the default).

```bash
pnpm install
cp .env.example .env            # defaults: every provider = mock, no external network needed
pnpm services:start             # start Postgres + Redis, create the tadvingari role/database
pnpm db:migrate && pnpm db:seed # schema + plans, token packages, pricing, admin user, sample music
pnpm dev                        # api :4000, web :3000, worker (render + ai queues)
```

Open <http://localhost:3000>. Dev login: phone `09120000000` (admin, 1,000 tokens). The OTP is printed to
the API log (`SMS_PROVIDER=console`; the dev response also returns `devCode`).

## Test it

```bash
pnpm typecheck                  # tsc in every package
pnpm test                       # vitest in every package; each suite creates and drops its own database
SKIP_RENDER=1 pnpm test         # same, without the real HyperFrames renders in packages/templates
pnpm --filter @tadvingari/web build && pnpm --filter @tadvingari/web e2e   # Playwright (preinstalled Chromium)
pnpm e2e:live                   # whole product on random ports, every provider mocked (~6 min, needs the web build)
```

`pnpm e2e:live --demo` also refreshes `docs/demo/`; see [`tools/e2e-live/README.md`](tools/e2e-live/README.md).
Postgres and Redis must be running for `pnpm test` and `pnpm e2e:live`.

Python services (optional; the TypeScript side uses mocks unless configured):

```bash
cd services/stt-whisper   # or services/tts-piper
python -m venv .venv && . .venv/bin/activate && pip install -r requirements-dev.txt
pytest                    # fake model / voice, no weights needed
```

## Workspace

| Path | Package | What |
|---|---|---|
| `packages/shared` | `@tadvingari/shared` | Types + zod schemas (ProjectDoc, jobs, API DTOs), plans, token costs/pricing, Persian text, Jalali dates, money, phone, errors, env |
| `packages/db` | `@tadvingari/db` | Drizzle schema (all phases), migrations, seed, `createTestDatabase` |
| `packages/queue` | `@tadvingari/queue` | BullMQ queues, typed payloads, job progress pub/sub (`ProgressHub`) |
| `packages/templates` | `@tadvingari/templates` | Caption styles, motion text, occasion scenes (registry), marketplace template defs |
| `packages/composer` | `@tadvingari/composer` | ProjectDoc → HyperFrames project (render + editor preview) |
| `packages/renderer` | `@tadvingari/renderer` | HyperFrames CLI renderer + ffmpeg utilities |
| `packages/ai` | `@tadvingari/ai` | STT/TTS/LLM/translation/image/video/bg-removal providers + mocks |
| `packages/storage` | `@tadvingari/storage` | Object storage (local disk, S3) |
| `packages/billing` | `@tadvingari/billing` | Wallet ledger, entitlements, payment gateways, invoices |
| `apps/api` | `@tadvingari/api` | Fastify HTTP API (`/v1/<area>`) |
| `apps/worker` | `@tadvingari/worker` | BullMQ processors (render, ai) and the maintenance scheduler |
| `apps/web` | `@tadvingari/web` | Next.js RTL UI |
| `services/stt-whisper` | — | Python faster-whisper STT service |
| `services/tts-piper` | — | Python Piper TTS service (self-hosted Persian voices) |
| `tools/*` | `@tadvingari/e2e-live`, … | Live E2E harness, ops checks/KPI CLI, metrics exporter, render benchmark, STT evaluation |
| `deploy/` | — | Docker Compose, Kubernetes manifests, nginx |

Workspace packages are consumed as TypeScript source (no build step): `tsx` runs api/worker/scripts,
vitest runs tests, Next.js transpiles them via `transpilePackages`.

## Commands

| Command | |
|---|---|
| `pnpm typecheck` | `tsc` in every package |
| `pnpm test` | vitest in every package (Postgres + Redis must be running) |
| `pnpm e2e:live` | Live end-to-end run (`--demo`, `--steps A,C`, `--no-web`, `--out dir`) |
| `pnpm db:generate` | Generate a migration from schema changes (`packages/db/migrations`) |
| `pnpm db:migrate` / `pnpm db:seed` | Apply migrations / idempotent seed (`pnpm --filter @tadvingari/db seed --force` re-applies seed values) |
| `pnpm --filter @tadvingari/web e2e` | Playwright tests (after `build`; uses `/opt/pw-browsers/chromium`, `PW_PORT` default 3100) |
| `pnpm --filter @tadvingari/web legal` | Regenerate the legal/licence page content (`--check` to verify) |
| `pnpm --filter @tadvingari/api music:library` | Synthesize the original audio for the seeded music/SFX library |

## Rules of the road

- User-facing text is Persian (fa-IR, RTL); code, identifiers and comments are English.
- No runtime dependency on foreign CDNs: fonts, GSAP and the player are self-hosted.
- Every external provider has a deterministic mock and is selected by env.
- Balances change only through the wallet ledger (`wallet_transactions`).
- Tests that touch Postgres create their own uniquely named database (`createTestDatabase`).
