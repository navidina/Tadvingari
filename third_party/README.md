# third_party

Licence-compliance material for upstream open-source code we ship or depend on at runtime.

## HyperFrames (Apache-2.0)

Tadvingari renders video with the HyperFrames CLI and runtime (npm `hyperframes`, `@hyperframes/core`,
`@hyperframes/player`, pinned exactly at **0.10.10**). Apache-2.0 §4 obligations:

| Obligation | Where |
|---|---|
| Give recipients a copy of the licence | `third_party/HYPERFRAMES-LICENSE` (verbatim copy from the npm package, including its copyright line) |
| Keep upstream NOTICE text, if any | `third_party/NOTICE` |
| State changes made to the licensed files | `third_party/MODIFICATIONS.md` |

Rules:

- Upstream copyright/attribution text stays **only** in these licence files (and any legal/credits page
  that reproduces them). It is never used as product naming or branding in the UI, marketing or
  rendered videos.
- If we fork or patch HyperFrames (e.g. `pnpm patch`, a vendored copy under `third_party/hyperframes/`),
  record every changed file in `MODIFICATIONS.md` in the same change and keep the patched files'
  existing licence headers.
- When upgrading the pinned version, re-copy the licence and re-check for a NOTICE file.
- We never invoke `hyperframes share`, `publish`, `auth` or `telemetry`; renders run with
  `HYPERFRAMES_NO_TELEMETRY=1` and `HYPERFRAMES_NO_UPDATE_CHECK=1`.

Other runtime assets with their own licences (fonts: Vazirmatn, Sahel, Samim, Shabnam — SIL OFL 1.1;
GSAP — standard "no charge" GreenSock licence) are listed with their versions in
`packages/composer/README.md` once the composer copies them into render projects.
