# third_party

Licence-compliance material for upstream open-source code we ship or depend on at runtime.
The full licence inventory (fonts, GSAP, Whisper, music policy) is `docs/legal/licenses.md`.

```
third_party/
  hyperframes/
    LICENSE              Apache-2.0 text, verbatim from the @hyperframes/* npm packages (0.10.10)
    LICENSE-Unicode.txt  Unicode License v3 (Unicode data bundled in the CLI)
    NOTICE               Upstream attribution (copyright line, packages, versions)
    MODIFICATIONS.md     Every change we make to upstream files (currently none)
```

The repository root `NOTICE` summarises all third-party attributions and points here.

## Rules (HyperFrames, Apache-2.0 §4 and §6)

- Recipients get a copy of the licence (`hyperframes/LICENSE`), the attribution (`hyperframes/NOTICE`
  and root `NOTICE`), and a statement of changes (`hyperframes/MODIFICATIONS.md`). Container images
  copy `NOTICE` and `third_party/` into `/app` (see `deploy/docker/*.Dockerfile`).
- Upstream names and copyright text stay **only** in these licence files and in the in-product
  "open-source licences" page that reproduces them. They are never used as product naming, branding,
  endorsement or marketing, in the UI, in docs or in rendered videos (Apache-2.0 §6 grants no
  trademark rights).
- When upgrading the pinned version: re-copy `LICENSE`, check for a NOTICE file, update versions in
  `hyperframes/NOTICE` and the root `NOTICE`, and run `pnpm --filter @tadvingari/ops-check test`
  (it fails if `hyperframes/LICENSE` differs from the installed packages' LICENSE).
- We never invoke `hyperframes share`, `publish`, `auth` or `telemetry`; renders run with
  `HYPERFRAMES_NO_TELEMETRY=1` and `HYPERFRAMES_NO_UPDATE_CHECK=1`.
