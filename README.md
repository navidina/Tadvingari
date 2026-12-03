<div dir="rtl">

# تدوین‌گر

ویرایشگر آنلاین ویدیو، فارسی‌محور: زیرنویس خودکار فارسی، موشن‌تکست و قالب‌های مناسبتی، خروجی عمودی برای
ریلز و آپارات. تدوین رایگان است و قابلیت‌های هوش مصنوعی با **توکن** (خرید ریالی) کار می‌کنند. موتور رندر
بر پایهٔ HyperFrames (متن‌باز، Apache-2.0) است.

- قرارداد معماری و مالکیت ماژول‌ها: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- نقشهٔ راه محصول: [`docs/roadmap-fa.md`](docs/roadmap-fa.md)

## راه‌اندازی سریع

پیش‌نیازها: Node نسخهٔ ۲۲ یا بالاتر، pnpm نسخهٔ ۱۰، PostgreSQL 16، Redis و ffmpeg.

```bash
pnpm install
cp .env.example .env            # پیش‌فرض‌ها: همهٔ سرویس‌ها mock، بدون نیاز به اینترنت
pnpm services:start             # روشن کردن Postgres و Redis و ساخت نقش/پایگاه‌داده
pnpm db:migrate && pnpm db:seed
pnpm dev                        # API روی ۴۰۰۰، وب روی ۳۰۰۰، و worker
```

ورود در محیط توسعه: شمارهٔ `09120000000` (مدیر سیستم). کد یک‌بارمصرف در لاگ API چاپ می‌شود
(`SMS_PROVIDER=console`).

## آزمون‌ها

```bash
pnpm typecheck                  # بررسی نوع‌ها در همهٔ بسته‌ها
pnpm test                       # vitest؛ هر مجموعه آزمون پایگاه‌دادهٔ جداگانهٔ خودش را می‌سازد و پاک می‌کند
pnpm --filter @tadvingari/web build && pnpm --filter @tadvingari/web e2e   # آزمون مرورگر (Playwright)
```

</div>

---

# Tadvingari

Persian-first online video editor: automatic Persian captions, motion text and occasion templates,
vertical exports for Reels/Aparat. Editing is free; AI features consume **tokens** bought in Rial.
Rendering is built on HyperFrames (open source, Apache-2.0; see `NOTICE` and `third_party/hyperframes/`).

- Build contract, module ownership, shared types: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Product roadmap (Persian): [`docs/roadmap-fa.md`](docs/roadmap-fa.md)

## Quickstart

Requirements: Node >= 22.19, pnpm 10, PostgreSQL 16, Redis, ffmpeg.

```bash
pnpm install
cp .env.example .env            # defaults: every provider = mock, no external network needed
pnpm services:start             # start Postgres + Redis, create the tadvingari role/database
pnpm db:migrate && pnpm db:seed # schema + plans, token packages, pricing, admin user, sample music
pnpm dev                        # api :4000, web :3000, worker (render + ai queues)
```

Dev login: phone `09120000000` (admin, 1,000 tokens). The OTP is printed to the API log
(`SMS_PROVIDER=console`; the dev response also returns `devCode`).

## Workspace

| Path | Package | What |
|---|---|---|
| `packages/shared` | `@tadvingari/shared` | Types + zod schemas (ProjectDoc, jobs, API DTOs), plans, token costs/pricing, Persian text, Jalali dates, money, phone, errors, env |
| `packages/db` | `@tadvingari/db` | Drizzle schema (all phases), migrations, seed, `createTestDatabase` |
| `packages/queue` | `@tadvingari/queue` | BullMQ queues, typed payloads, job progress pub/sub (`ProgressHub`) |
| `packages/templates` | `@tadvingari/templates` | Caption styles, motion text, occasion scenes (registry) |
| `packages/composer` | `@tadvingari/composer` | ProjectDoc → HyperFrames project |
| `packages/renderer` | `@tadvingari/renderer` | HyperFrames CLI renderer + ffmpeg utilities |
| `packages/ai` | `@tadvingari/ai` | STT/TTS/LLM/translation/image/video/bg-removal providers + mocks |
| `packages/storage` | `@tadvingari/storage` | Object storage (local disk, S3) |
| `packages/billing` | `@tadvingari/billing` | Wallet ledger, entitlements, payment gateways, invoices |
| `apps/api` | `@tadvingari/api` | Fastify HTTP API (`/v1/<area>`) |
| `apps/worker` | `@tadvingari/worker` | BullMQ processors (render, ai) |
| `apps/web` | `@tadvingari/web` | Next.js RTL UI |
| `services/stt-whisper` | — | Python faster-whisper service |

Workspace packages are consumed as TypeScript source (no build step): `tsx` runs api/worker/scripts,
vitest runs tests, Next.js transpiles them via `transpilePackages`.

## Commands

| Command | |
|---|---|
| `pnpm typecheck` | `tsc` in every package |
| `pnpm test` | vitest in every package (Postgres + Redis must be running) |
| `pnpm db:generate` | Generate a migration from schema changes (`packages/db/migrations`) |
| `pnpm db:migrate` / `pnpm db:seed` | Apply migrations / idempotent seed (`pnpm --filter @tadvingari/db seed --force` re-applies seed values) |
| `pnpm --filter @tadvingari/web e2e` | Playwright smoke tests (after `build`; uses `/opt/pw-browsers/chromium`) |

## Rules of the road

- User-facing text is Persian (fa-IR, RTL); code, identifiers and comments are English.
- No runtime dependency on foreign CDNs: fonts, GSAP and the player are self-hosted.
- Every external provider has a deterministic mock and is selected by env.
- Balances change only through the wallet ledger (`wallet_transactions`).
- Tests that touch Postgres create their own uniquely named database (`createTestDatabase`).
