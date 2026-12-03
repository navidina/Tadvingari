# @tadvingari/e2e-live — live end-to-end harness

Starts the whole product on random ports and drives it the way a real client does, then writes a
report with numbers, the rendered videos, extracted frames and browser screenshots.

```bash
pnpm --filter @tadvingari/web build          # once: step H uses the production build (`next start`)
pnpm e2e:live                         # all steps (root alias of `pnpm --filter @tadvingari/e2e-live run run`)
pnpm e2e:live --demo                  # also refresh docs/demo/ (1080p mp4 < 5 MB + frames + screenshots)
pnpm e2e:live --steps A,B,C,E         # a subset; a step whose prerequisite did not run is skipped
pnpm e2e:live --no-web --out /tmp/run1
```

Needs Postgres 16 and Redis (`service postgresql start; service redis-server start || redis-server --daemonize yes`),
ffmpeg/ffprobe and the preinstalled Chromium (`/opt/pw-browsers`, override with `PW_CHROMIUM_PATH` and
`HYPERFRAMES_BROWSER_PATH`). No network access is used: every provider is the mock.

## What it sets up

- A fresh migrated + seeded database (`createTestDatabase('e2e_live', { seed: true })`), dropped at the end.
- Redis with a unique `QUEUE_PREFIX`, local-disk storage and render work dirs in a temp dir (removed at the end).
- `apps/api` (`tsx src/server.ts`), `apps/worker` (`tsx src/main.ts`) and `apps/web` (`next start`), each in its own
  process group on a random port; all are killed (SIGTERM, then SIGKILL of the group) when the run ends or on Ctrl-C.
- A fixture HTTP server on 127.0.0.1: a Persian product page (OpenGraph + JSON-LD) and its photo for
  `text_to_video`'s product-link mode, and the webhook receiver for the public render API. Because these are
  loopback URLs the api and worker run with `ALLOW_PRIVATE_FETCH=true` (test-only switch, see `.env.example`).
- Test media made with ffmpeg: a 53 s 720×1280 H.264/AAC clip (animated gradient + moving disc) whose audio is a
  speech-like 140 Hz voice with syllable modulation in 8 segments separated by 1.6–2 s of silence, a 4 s clip with
  no audio track (forced failures) and a product PNG.

The browser bundle has `NEXT_PUBLIC_API_URL` baked in at build time (default `http://localhost:4000`); step H
rewrites those requests to this run's API port with Playwright routing.

## Steps

| Step | What is driven | Main checks |
|---|---|---|
| A | `POST /v1/auth/otp/request` → code read from the API log line `[sms:console] OTP for …` → `/otp/verify`, `/refresh` | new user, gift tokens, token rotation |
| B | `POST /v1/assets` → multipart upload to the signed `/v1/files/:token` URL → `/complete`; `POST /v1/projects {assetId}` | probe 720×1280/53 s, thumbnail, HTTP Range 206, 9:16 project with the clip |
| C | transcribe (estimate → reserve → settle), edit a caption word with `PUT /projects/:id/doc`, karaoke style + `motion.title`, silence cut | Persian words with timestamps, none in the silences, 409 on a stale base version, ≥ 7 cuts removing 8–14 s |
| D | free 720p export; top-up through the mock gateway page → callback → `/billing/result`; invoice; 1080p with `payWithTokens` | ffprobe size/duration/audio, watermark present only on 720p (edge energy of the top-left corner), idempotent callback replay, invoice VAT + RTL HTML, HD token reserve/settle |
| E | tts (voice from `/v1/ai/voices`), director, text_to_video (prompt and product link), long_to_shorts, translate, dub, image_gen, bg_remove, cover, video_gen (`awaiting_confirmation` → `/jobs/:id/confirm`), plus two forced failures | per op: price shown first, reservation = estimate, settled ≤ reserved, wallet −charged (video_gen: the estimate's `previewTokens` held and settled before confirmation, clip reserved on confirm); failures: reservation released, wallet unchanged |
| F | team → business plan via the mock gateway → API key → `POST /v1/public/renders` with `callbackUrl` and `Idempotency-Key` | idempotent replay, `X-Tadvingari-Signature` verified independently, webhook download URL, ffprobe |
| G | duplicate → `POST /projects/:id/aspect` 1:1 and 16:9 → trim to 13 s → 720p export | 720×720 / 1280×720, duration, audio, frames |
| H | Chromium: login with the OTP, `/editor/:id`, play the HyperFrames preview, timeline, `/wallet`, mobile editor | edited caption word in the preview, RTL, Vazirmatn loaded, time advances, clips in the timeline, balance shown, no foreign hosts |

## Output

`tools/e2e-live/out/<timestamp>/` (git-ignored): `report.md` / `report.json` (every check and number),
`render-*.mp4`, `frame-*.png`, `sheet-*.png` (contact sheets), `web-*.png`, `ai-*.png`, `ai-outputs.json`,
`logs/{api,worker,web}.log` and the generated inputs. Exit code 1 when a step fails.

Results of the last full run: `docs/E2E-REPORT.md`.
