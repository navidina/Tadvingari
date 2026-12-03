# In-browser preview (no CDN)

The editor previews a project in the user's browser with the same composition the render worker
renders. Only the final export is server-rendered. Nothing is loaded from a foreign CDN: the
HyperFrames runtime, the `<hyperframes-player>` web component, GSAP and the Persian fonts are all
served from our own origin.

## What the composer gives you

```ts
import { buildPreviewDocument } from '@tadvingari/composer';

const preview = buildPreviewDocument(doc, {
  quality: '720p',            // preview at 720p (cheap); export quality is chosen at render time
  watermark: plan === 'free', // WYSIWYG: free users see the watermark they will get
  staticBaseUrl: '/hf',       // where the static files below are served
  resolveAsset: (assetId) => ({ kind: 'url', url: `/v1/assets/${assetId}/file`, mime }),
  brand,                      // optional TemplateBrand (brand kit)
});
// preview.html         self-contained index.html (string)
// preview.durationSec  timeline length after silence cuts
// preview.width/height composition size
// preview.warnings     unknown templates etc. (log them)
```

`preview.html` is a complete HyperFrames composition whose `<head>` loads, by absolute URL:

1. `${staticBaseUrl}/hyperframe.runtime.iife.js` — the HyperFrames runtime. Because the document
   already carries the runtime, `<hyperframes-player>` never injects its CDN copy (verified in
   `test/preview-browser.test.ts`, which fails on any non-origin request).
2. `${staticBaseUrl}/gsap.min.js`
3. `@font-face` rules pointing at `${staticBaseUrl}/fonts/<Family>-<Weight>.woff2` (only the
   families the project uses; the browser downloads only the weights actually rendered).

Media `src`s are exactly the URLs `resolveAsset` returns. In preview mode a `{ kind: 'file' }`
asset throws — the browser cannot read server paths.

`compileProject` is pure and isomorphic (no Node APIs): it runs in the browser in ~1 ms for a
typical reel (measured: 0.9 ms for a 6-track, 10 s document with captions), so recompile on every
edit (debounce ~150–300 ms) instead of patching the DOM.

## Files `apps/web` must serve under `staticBaseUrl`

`previewStaticFiles()` from `@tadvingari/composer/node` returns `{ relativePath: absolutePath }`:

| relative path                     | source                                              |
| --------------------------------- | --------------------------------------------------- |
| `hyperframe.runtime.iife.js`      | `@hyperframes/core/runtime` (same file the player ships) |
| `hyperframes-player.global.js`    | `@hyperframes/player/dist/hyperframes-player.global.js` |
| `gsap.min.js`                     | `gsap/dist/gsap.min.js`                             |
| `fonts/*.woff2`                   | `vazirmatn`, `shabnam-font`, `sahel-font`, `samim-font` |

Two equivalent ways to serve them (pick one):

- **Build-time copy (recommended).** A `prebuild`/`predev` script copies them into
  `apps/web/public/hf/`:

  ```ts
  // apps/web/scripts/copy-hf.ts  (run with tsx)
  import { cpSync, mkdirSync } from 'node:fs';
  import { dirname, join } from 'node:path';
  import { previewStaticFiles } from '@tadvingari/composer/node';
  for (const [rel, abs] of Object.entries(previewStaticFiles())) {
    const out = join('public/hf', rel);
    mkdirSync(dirname(out), { recursive: true });
    cpSync(abs, out);
  }
  ```

  Add `public/hf/` to `.gitignore`. Serve with `Cache-Control: public, max-age=31536000, immutable`
  if you version the path (e.g. `/hf/0.10.10/…` — the HyperFrames version is pinned).
- **Route handler.** `app/hf/[...path]/route.ts` (Node runtime) that looks the path up in
  `previewStaticFiles()` (never join user input to a directory) and streams the file with the right
  `Content-Type` (`text/javascript`, `font/woff2`).

Media URLs must support HTTP `Range` requests (video seeking) and live on our origin (or a storage
domain allowed by CSP). If the player is used with `sandbox-origin="opaque"`, media must also send
`Access-Control-Allow-Origin`.

## Embedding the player

Load the web component once (it registers `<hyperframes-player>`):

```tsx
// in the editor layout
<Script src="/hf/hyperframes-player.global.js" strategy="afterInteractive" />
```

(Using `import '@hyperframes/player'` also works with a bundler, but the global build keeps the
~230 KB player out of the app bundle and needs no transpilation.)

Then render the composition through `srcdoc`:

```tsx
<hyperframes-player
  ref={playerRef}
  srcdoc={preview.html}
  runtime-src="/hf/hyperframe.runtime.iife.js"   // same-origin fallback; never the CDN
  width={preview.width}
  height={preview.height}
  controls
  style={{ width: '100%', aspectRatio: `${preview.width} / ${preview.height}` }}
/>
```

Player API used by the editor (see `@hyperframes/player` README):

- events: `ready` (`detail.duration`, `compositionWidth/Height`), `timeupdate`
  (`detail.currentTime`, ~10 fps — drive the timeline playhead with it), `play`, `pause`, `ended`,
  `error`.
- methods/properties: `play()`, `pause()`, `seek(t)` (pauses), `seek(t, { keepPlaying: true })`,
  `currentTime`, `duration`, `muted`, `playbackRate`, `loop`, `rangeStart`/`rangeEnd` (play a
  selection).

Updating after an edit: keep `const t = player.currentTime; const wasPaused = player.paused;`,
set the new `srcdoc`, and on the next `ready` call `player.seek(t)` (and `play()` if it was
playing). Times shown to users must be formatted with Persian digits.

Seeking parity: the runtime seeks the GSAP timeline and media exactly like the renderer does, so a
paused frame in the preview matches the exported frame (fonts are the same files). Minor
differences can come from browser video decoding; the server render is authoritative.

## Notes and constraints

- Default sandbox (`allow-same-origin`) lets the editor read `player.iframeElement` (e.g. to hit-test
  a text clip for on-canvas editing: elements are `#t<track>_<clip>` for text, `#v…` video,
  `#i…` image, `#m…` motion, `#captions`, `#tv-watermark`). Our compositions are generated by us
  (all user text escaped), so same-origin is acceptable.
- Mobile audio: with the default sandbox the player moves timed media to the parent frame on
  `play()` so iOS/Android allow sound. That only works for same-origin media URLs.
- CSP for the editor page: `script-src 'self'`, `font-src 'self'`, `media-src 'self' <storage-host>`,
  `img-src 'self' blob: data: <storage-host>`, `frame-src 'self'` (srcdoc frames inherit the page
  origin).
- Never point `staticBaseUrl` or `runtime-src` at a CDN; the player only honours a `runtime-src`
  on our own origin (or localhost) and otherwise falls back to jsDelivr — which is exactly what the
  composition-carried runtime prevents.
