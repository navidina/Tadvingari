# End-to-end live run report

The whole product was run on a live local stack and driven over HTTP and in a real browser, the way a client
uses it. All 8 steps passed (165/165 checks). Two product bugs turned up and were fixed, each with a
regression test.

- Harness: `tools/e2e-live` (`pnpm e2e:live [--demo] [--steps A,C] [--no-web] [--out dir]`; see its README).
- Run: 2026-12-03, about 348 s wall time; the stack started in 1.8 s.
- Demo output: `docs/demo/`. It holds the 1080p render (4.69 MB, re-encoded at CRF 29), frames, contact
  sheets and browser screenshots.

## Setup

- **Database:** a fresh database from `createTestDatabase('e2e_live', { seed: true })`, dropped at the end.
- **Queue and storage:** Redis with a unique `QUEUE_PREFIX`. Local-disk storage and render work dirs live in a
  temp dir, which is removed at the end.
- **Providers:** all mocks. The STT mock is driven by ffmpeg voice-activity detection. Payment uses the mock
  gateway page. `ALLOW_PRIVATE_FETCH=true` lets the stack reach the loopback fixtures.
- **Processes:** `apps/api`, `apps/worker` and the built `apps/web` (`next start`) each run in their own process
  group on a random port. All are killed at the end; `ps` showed none left.
- **Fixture server:** serves a Persian product page (OpenGraph + JSON-LD) and its photo. It also receives
  webhooks.
- **Test clip:** 53 s, 720×1280 (9:16), H.264/AAC, made with ffmpeg. The picture is an animated gradient with a
  moving disc. The audio is a speech-like 140 Hz voice with syllable modulation in 8 segments, separated by
  1.6–2 s of silence (14.4 s of silence in total).

## Results

| Step | What was driven | Result | Key numbers |
|---|---|---|---|
| A | OTP signup: request → code from the console SMS log → verify → refresh | pass (4/4) | new free user; wallet 10 gift tokens; refresh token rotates |
| B | Upload (create → multipart to signed URL → complete); 9:16 project | pass (8/8) | probe 720×1280, 53 s; thumbnail; Range → 206 |
| C | Transcribe; caption word edit; karaoke style; `motion.title` template; silence cut | pass (24/24) | transcribe: estimate 1 token → reserve 1 → settle 1; 18 segments / 81 Persian words, none inside silences; edit «تخفیف» → «سلام» kept its timing; stale `baseVersionId` → 409; silence cut: 1 token, 9 cuts, 12.59 s removed |
| D | Free 720p export → top-up through the mock gateway → invoice → 1080p with credit | pass (24/24) | details below |
| E | Every AI job type plus forced failures | pass (75/75) | details below |
| F | Team → business plan → API key → public render with `callbackUrl` | pass (15/15) | details below |
| G | Duplicate → `/aspect` 1:1 and 16:9 → 720p render (first 13 s of the timeline) | pass (6/6) | details below |
| H | Chromium against the production web build | pass (9/9) | details below |

**Step D: free 720p, top-up and paid 1080p**

- Quote: 720p, 40.4 s, 0 tokens, watermark. A 1080p export without paying → 409 `CONFIRMATION_REQUIRED`.
- Top-up: «بستهٔ تولیدکننده», 150 tokens, 4,506,568 Rial (VAT 409,688). Callback → 302 to
  `/billing/result?status=paid`; a replayed callback is idempotent.
- Invoice: 1405-000001, RTL HTML with Persian digits.
- 1080p: 1 token reserved and settled; no watermark.

**Step E: AI jobs**

- Every job showed its price first, reserved exactly the estimate and settled the same amount (wallet 157 → 71):
  tts 3, director 5, text_to_video 9 (prompt) and 9 (product link), long_to_shorts 2 (2 shorts),
  translate 1, dub 4, image_gen 4, bg_remove 1, cover 4, video_gen 40.
- video_gen: the estimate showed the clip (40) and the generated preview (`previewTokens` 4, one image_gen)
  up front; only the 4 preview tokens were held and settled before `awaiting_confirmation`, and the 40 clip
  tokens were reserved only on `/confirm` (re-run of step E after the preview-charging fix; see below).
- An unknown voice → 400 with a Persian message.
- The product-link project rendered at 720p (details under Render outputs).
- Forced failures (no-audio clip): `silence_cut` and `transcribe` failed with `UNSUPPORTED_MEDIA`. The
  reservation was released and the wallet was unchanged (71 → 71).
- A truncated PNG is refused at upload with 422 `MEDIA_UNREADABLE` (bug 2).

**Step F: public render API**

- Business plan: 10,890,000 Rial → team wallet 1000 tokens, `apiAccess`. 36 public 9:16 templates.
- Render (`scene.nowruz-haftsin-greeting`, 720p, 6 s): replaying the same `Idempotency-Key` → 200 with the same
  render.
- Webhook `render.succeeded` arrived about 11.8 s after the POST. The harness verified
  `X-Tadvingari-Signature` independently (HMAC-SHA256 of `t.body`), then downloaded the output from
  `data.output.downloadUrl`.

**Step G: other aspect ratios**

- The relayouts changed the layout with 0 warnings.
- 1:1 → 720×720 and 16:9 → 1280×720, both 10.9 s with audio.

**Step H: browser**

- Logged in through the UI with the OTP.
- The editor's HyperFrames preview shows the edited caption «سلام ویژهٔ نوروزی …» with `direction: rtl` and the
  Vazirmatn font loaded; playback advances the time.
- The timeline lists the clips.
- `/wallet` shows «۷۵ توکن».
- The mobile editor's captions panel works.
- No requests went to foreign hosts and there were no uncaught page errors.

### Render outputs

| Render | Render time | Size | Output | Notes |
|---|---|---|---|---|
| Free 720p (D) | 63.5 s | 17.9 MB | 720×1280, 40.43 s, AAC | watermark present (corner edge energy 3.2–3.8) |
| Paid 1080p (D) | 106.5 s | 35.7 MB | 1080×1920, 40.43 s, AAC | no watermark (edge energy ≤ 0.26); demo copy re-encoded to 4.69 MB |
| Product-link text_to_video (E) | 22.5 s | 2.2 MB | 720×1280, 21.07 s, AAC | 4 video, 4 motion and 1 audio clip; 5 caption segments |
| Public API scene (F) | 12.1 s | 3.8 MB | 720×1280, 6 s | no audio track (the seed has no music files) |
| 1:1 (G) | 14.1 s | 2.1 MB | 720×720, 10.9 s, AAC | free plan → watermark |
| 16:9 (G) | 14.8 s | 2.2 MB | 1280×720, 10.9 s, AAC | free plan → watermark |

The test clip's background uses ffmpeg's `gradients` source, whose pattern is random on each run, so file
sizes change between runs. An earlier full run gave 10.0 MB (720p) and 19.6 MB (1080p) at the same durations.

### What the frames show

These frames were extracted with ffmpeg and checked by eye (`docs/demo/sheet-*.png`, `frame-*.png`):

- Persian captions are shaped correctly and laid out right to left, with the karaoke highlight on the active
  word.
- The `motion.title` card «تدوین‌گر / ویرایش ویدیو با هوش مصنوعی» animates in at the top.
- The watermark appears at the top left of the free renders only.
- The cuts land on the silences.
- The product-link video shows the product name as a hook («دنبال عطر بهار نارنج هستی؟»), facts and the price
  as Persian captions, and scene templates. The scene templates (a price card and a lower-third) keep their
  default sample text, not the product's (see Observations).

## Bugs found and fixed

1. **Export quotes and HD charges ignored silence cuts.**
   - Where: `apps/api/src/services/editor/projects.ts`.
   - Cause: `effectiveDuration()` returned the uncut length (53 s) while the worker rendered the cut timeline
     (40.4 s).
   - Effect: the export quote, the HD token reservation, the render-quota check and `projects.duration_sec`
     were all based on the uncut length, so users were quoted, reserved and charged quota for removed
     footage.
   - Fix: subtract `totalCutDuration(doc.cuts)`.
   - Test: `editor-projects.routes.test.ts` › "export quote and project duration subtract silence-cut
     ranges".
2. **Corrupt images were accepted as ready assets.**
   - Where: `apps/api/src/services/editor/assets.ts`.
   - Cause: a truncated PNG (valid signature, ffprobe reports 0×0) completed with status `ready`.
   - Effect: it failed only later, inside AI jobs such as bg_remove, after tokens had been reserved.
   - Fix: `completeUpload` now fails image and logo uploads without positive dimensions with 422
     `MEDIA_UNREADABLE`.
   - Test: `editor-assets.routes.test.ts` (a valid PNG is accepted; a truncated PNG gives 422 and the asset is
     marked `failed`).

## Observations and gaps (not changed)

- **Orphan caption segment:** the caption segmenter (`maxDurationSec` 4) can leave a one-word segment, for
  example «است.», on screen by itself.
- **Timeline length:** the timeline ruler shows the uncut length (53 s) while the player shows the output length
  (40.4 s). This follows from cuts being ranges of the uncut timeline and is by design.
- **Public scene audio:** public scene renders have no audio because the seed ships no music files.
- **No provider-fault hook:** the mocks have no switch to inject a provider error. The forced failures cover the
  worker's media validation path; bug 2's fix closes the corrupt-image route to a provider error.
- **Mock product videos keep template sample text:** the mock text_to_video script
  (`packages/ai/src/providers/mock/llm.ts`, `mockScript`) returns `params: {}` for every scene. Its scene
  templates therefore show their sample text, for example a «کفش اسپرت مردانه» price card in a perfume video.
  The mock director already fills text params (`fillParams`). A real model receives each template's param list
  in the catalog and can fill them, so this was left as a mock-only gap.
- **Black bars on relayout:** 1:1 and 16:9 relayouts pillarbox or letterbox the portrait video with black bars,
  by design.
- **One flaky test teardown:** one `pnpm -r test` run failed once in `packages/billing` teardown
  (`DROP DATABASE … WITH (FORCE)` → "permission denied to terminate process"). All 60 tests had passed. It
  passed on 3 reruns and on the next full `pnpm -r test`. This is unrelated to these changes.

## Verification

- `pnpm -r typecheck`: clean.
- `SKIP_RENDER=1 pnpm -r test`: 1249 passed (templates: 26 skipped by `SKIP_RENDER`).
- `pnpm e2e:live --demo`: exit 0, 165/165 checks.
- Re-run at final verification (`pnpm e2e:live`, no `--demo`, about 318 s): exit 0, 165/165 checks, all 8
  steps pass. This run follows the later backend change that charges video_gen's generated preview like one
  image_gen; step E's video_gen checks were updated to that contract (preview price shown by the estimate,
  held and settled before confirmation, clip reserved on confirm). The first final-verification run failed
  only on the old "nothing reserved before confirm" check.
