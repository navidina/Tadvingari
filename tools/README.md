# tools — Phase-0 tooling

Scripts that de-risk the product before and during the MVP. They are not deployed.

| Tool (planned path) | Purpose |
|---|---|
| `tools/render-bench/` | Render benchmark: render N reference compositions (9:16, 1:1, 16:9 × 720p/1080p, captions + motion) with `@tadvingari/renderer`, record wall time, CPU-seconds and RAM per output minute → cost per render-minute for plan quotas. |
| `tools/stt-eval/` | Persian STT evaluation: run each STT provider over a labelled clip set, compute WER/CER after `normalizePersian`, and word-timing drift vs. reference. Chooses the default provider and model. |
| `tools/load/` | Load scripts for the API (OTP login, upload init, project save, job enqueue) and queue throughput. |
| `tools/fonts-check/` | Renders every bundled Persian font with ZWNJ/kashida/digit samples and diffs screenshots, to catch shaping regressions after upgrades. |

Conventions:

- TypeScript run with `tsx` (`pnpm exec tsx tools/<tool>/main.ts`), importing workspace packages
  directly. Python only where the ecosystem requires it (STT evaluation may use `jiwer`).
- Inputs (clips, labels) are not committed if large; each tool documents how to fetch or generate them.
- Outputs go to `tools/<tool>/out/` (gitignored via `out/` per tool) as JSON + a short Markdown summary.
- Rendering tools use the same env as the worker (`HYPERFRAMES_BROWSER_PATH`, `HYPERFRAMES_NO_TELEMETRY=1`,
  `HYPERFRAMES_NO_UPDATE_CHECK=1`, `HYPERFRAMES_SKIP_SKILLS=1`).
