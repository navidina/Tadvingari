# Render cost benchmark (Phase 0)

Question from the roadmap (فاز ۰): *how long, and how much CPU, does a 30-second 9:16 reel take to
render at 720p and 1080p with HyperFrames?* This sets the render-minute quotas of the plans and the
server sizing for the `render` worker pool.

## Method

- Harness: `renderCostBenchmark()` in `@tadvingari/renderer` (`packages/renderer/src/benchmark.ts`),
  CLI: `pnpm --filter @tadvingari/renderer bench -- --seconds 30 --repeats 2 [--workers auto|1]`.
- Document (`benchmarkDoc`): the realistic "talking head" reel — one full-length 1080×1920 H.264
  source video (ffmpeg `testsrc2` + 440 Hz tone, i.e. every frame changes), an animated Persian
  title (`pop`, background box) and karaoke captions (`caption.karaoke`, ~4 words per group, a new
  word every 0.48 s for the whole 30 s). 720p is rendered with the free-tier watermark, 1080p
  without (the two plan defaults).
- Pipeline: the production path — `compileProjectForRender` → unique temp project dir (media
  symlinked, fonts + GSAP copied) → `hyperframes render` 0.10.10 (`--quality looks`, CRF 16, 30 fps,
  `HYPERFRAMES_RENDER_LOCK=off`) → ffprobe verification.
- Wall time is measured around the whole `renderCompiledProject` call (write project, browser
  start, frame capture, encode, mux, probe). "core-s/min" is machine-wide busy CPU time (from
  `os.cpus()`) per minute of output, so it includes anything else running on the machine.

## Machine

| | |
|---|---|
| CPU | Intel Xeon @ 2.30 GHz, **4 vCPU** (cloud VM, no GPU) |
| RAM | 15.7 GB |
| OS | Linux 6.18 (container), Node v22.23.5, ffmpeg 6.1.1 |
| Browser | chrome-headless-shell 158.0.8127.36 (software GL / SwiftShader) |
| HyperFrames | 0.10.10, capture mode `beginframe`, software GPU |

**Caveat:** the VM was shared with other build/test jobs during the runs (load average 1.4–5.8 on
4 vCPUs), so these numbers are an *upper bound*; a dedicated render node will be faster. The
core-seconds column is inflated by the other jobs for the same reason.

## Results — 30 s, 9:16, 30 fps

| Quality | Workers | Wall time (best / runs) | × realtime (best) | Output size | core-s per output minute |
|---|---|---|---|---|---|
| 720p (720×1280) + watermark | auto | **53.8 s** (53.8, 54.7, 74.7) | **1.8×** | 18.6 MB | 202 – 481 |
| 720p (720×1280) + watermark | 1 | 59.5 s | 2.0× | 18.6 MB | 254 |
| 1080p (1080×1920) | auto | **74.6 s** (74.6, 81.2, 94.4) | **2.5×** | 41.6 MB | 331 – 531 |
| 1080p (1080×1920) | 1 | 79.8 s | 2.7× | 41.6 MB | 312 |

Shorter sanity point: the 10 s end-to-end test document (video + PIP + image with Ken Burns +
music + 2 text clips + motion template + captions + watermark, 720p) renders in ~13 s (1.3×).

Observations:

- Frame capture in headless Chrome dominates (≈ 63 % of wall time in a traced short render:
  capture 3.9 s of 6.2 s, with encoding running during capture; the rest is browser start, media
  extraction, audio mix and mux). 1080p costs ~1.4× the 720p time (2.25× the pixels).
- `--workers auto` vs `1` barely differs on 4 vCPUs: one capture worker already keeps the encoder
  and Chrome busy. On a node, prefer **N concurrent renders × 1–2 workers each** over one render
  with many workers (better throughput; the CLI documents ≈ 256 MB RAM per Chrome worker).
- The default encoder preset (`looks`, CRF 16) produces large files (≈ 5 Mbit/s at 720p,
  11 Mbit/s at 1080p). For social delivery a higher CRF (`--crf 20–23`) would cut storage and
  egress roughly in half; quality to be judged in the creator interviews.

## What it means for cost (planning numbers)

Taking the clean-ish runs (~200 core-s per output minute at 720p, ~330 at 1080p):

- **720p:** ≈ 3.4 vCPU-minutes per output minute → one 4-vCPU node renders ≈ 1.2 output minutes
  per wall minute ≈ **70 output minutes per hour**.
- **1080p:** ≈ 5.5 vCPU-minutes per output minute → ≈ **43 output minutes per node-hour**.
- At an *assumed* $0.025 per vCPU-hour (placeholder; replace with the ArvanCloud/domestic price
  in Rial), that is ≈ $0.0014 per 720p minute and ≈ $0.0023 per 1080p minute. A free user using
  the full 30 render-minutes/month at 720p costs ≈ 1.7 vCPU-hours ≈ $0.04/month in compute
  (storage/egress of the 18 MB/30 s outputs is extra and, at this CRF, likely larger).

These support the roadmap's plan: free 720p with a monthly render-minute cap, priority 1080p for
Pro, and in-browser preview so that only the final export uses server CPU.

## Reproduce

```bash
export HYPERFRAMES_BROWSER_PATH=/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell
pnpm --filter @tadvingari/renderer bench -- --seconds 30 --repeats 3 --core-hour-usd 0.025 > bench.json
pnpm --filter @tadvingari/renderer bench -- --seconds 30 --workers 1
```

Run on an otherwise idle node of the production instance type before fixing quotas.
