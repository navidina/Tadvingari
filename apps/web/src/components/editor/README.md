# Editor shell (`/editor/new`, `/editor/[projectId]`)

Phase-1 caption flow (upload → automatic Persian captions → edit → style → live preview → export)
plus the full editor shell (panels, AI tools, version history). All user-facing text is Persian/RTL.

```
app/(editor)/editor/new/page.tsx          → NewVideoPage   (upload ≤ 3 min → POST /v1/projects {assetId, aspect})
app/(editor)/editor/[projectId]/page.tsx  → ProjectEditorPage → AuthGate → EditorProvider → EditorShell
```

## State

`EditorProvider` (`editor-context.tsx`) owns everything; components read it with `useEditor()`:

| field | notes |
|---|---|
| `doc`, `apply(doc, labelFa, { coalesceKey? })` | Command stack = `useTimelineHistory` from the timeline module. Every edit is one undo step (`coalesceKey` merges bursts: typing, sliders). |
| `undo/redo/canUndo/canRedo/undoLabel/redoLabel` | Toolbar + Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y. |
| `save`, `flush()`, `resolveConflict('mine'\|'server')`, `retrySave()` | `AutosaveController`: debounced `PUT /v1/projects/:id/doc {doc, baseVersionId}`; 409 `VERSION_CONFLICT` → conflict dialog; network errors retry with back-off. `flush()` saves now and returns the version id (used before AI ops, aspect change, export, restore). A conflict with the version the user's own AI job saved is cleared by `rebase(thatVersion)` (the edits are saved on top of it). Unsaved edits are kept in localStorage (`draft.ts`) when the session ends or the page unloads, and restored when the project is reopened on the same version. |
| `adoptServerDoc(doc, versionId, labelFa)` | A server-made version (aspect switch, restore) becomes the new base and an undoable step. |
| `assetUrls`, `library`, `addAssets`, `refreshLibrary` | Signed URLs for the preview (`POST /v1/assets/urls`, refreshed every 30 min). |
| `plan`, `watermark` | Plan of the project's workspace (`editorPlan`: the team's plan for team projects), as export applies it. |
| `brandKit` | The document's kit (`GET /v1/brandkits/:id` for `doc.brandKitId`); the preview applies its logo overlay and brand colours/fonts like the export (shared `withLogoOverlay`/`brandFromKit` from `@tadvingari/composer`). |
| `jobs`, `trackJob(job, reserved)`, `clearJob(type)` | Running jobs are resumed on load with `GET /v1/jobs?projectId=` in the project's workspace (`x-team-id`). One tracked job per type, followed over SSE (`/v1/jobs/:id/events?streamToken=` minted by `POST /v1/jobs/:id/stream-token`, renewed up to 3 times when the stream closes early, then polling). Finished project-mutating ops reload the project and merge into unsaved local edits. |
| `playback` | `PlaybackStore` (`components/preview/playback-store.ts`): `get()`, `usePlaybackState(store, selector)`, `controls.{play,pause,toggle,seekDoc,seekPreview}`. `docTime` is on the uncut timeline; `previewTime` is after silence cuts. |
| `selection`, `setSelection(ids)` | Clip selection shared by panels, the timeline and the inspector. |

## Timeline mount (contract with `components/timeline`)

The multi-track timeline is owned by the timeline module and mounted by `EditorShell` exactly as
documented in `components/timeline/README.md`. The editor never reaches into its internals.

```tsx
<Timeline
  doc={doc}                       // controlled ProjectDoc
  onChange={apply}                // (doc, labelFa, { coalesceKey? }) → one undo step on the editor stack
  currentTime={docTime}           // usePlaybackState(playback, s => s.docTime)  (uncut timeline)
  onSeek={(t) => playback.controls.seekDoc(t)}
  playing={playing}
  onTogglePlay={() => playback.controls.toggle()}
  selection={selection}
  onSelect={setSelection}
  assets={library.map(toTimelineAsset)}   // ready library assets → TimelineAsset
  templates={templates}                   // TemplateMeta[] (motion/scene; captions ignored)
  onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo}
  onError={(m) => toast.show(m, 'error')}
  readOnly={!canEdit}
  className="h-full"
/>
<ClipInspector doc={doc} selection={selection} onChange={apply} assets={…} templates={…} readOnly={!canEdit} />
```

- Desktop (≥ 1024 px): docked under the stage, 300 px high, toggled from the toolbar
  (`data-testid="toggle-timeline"`, remembered per browser). Mobile: the «خط زمان» tab.
- While the timeline is mounted it owns the global shortcuts (Space, Ctrl+Z…); otherwise the shell
  provides Space / undo / redo itself, so shortcuts are never handled twice.
- Drag sources in the panels use `setTimelineDragData` (media library items, motion/scene templates,
  text presets, music tracks); click-to-add uses the pure `insertClip` at the playhead
  (`doc-actions.ts`).
- Selecting a text clip opens the Text panel, a motion clip opens the Templates panel (params form
  generated from `TemplateMeta.params`); other clips are edited in the «کلیپ» panel (`ClipInspector`).

## Panels

| id | component | API |
|---|---|---|
| `captions` | `captions/CaptionsPanel` (transcribe card, silence cut + mini waveform, caption editor) | `POST /v1/ai/transcribe`, `/silence_cut` (+ `/estimate`), optional `POST /v1/ai/spellfix` |
| `style` | `captions/CaptionStylePanel` (10 caption templates, live thumbnails) | — |
| `templates` | `panels/TemplatesPanel` (10 motion templates, occasion scenes with Nowruz first) | — |
| `text` | `panels/TextPanel` | — |
| `media` | `panels/MediaPanel` + `UploadDropzone` | `POST /v1/assets` → upload → `/complete`, `GET /v1/assets` |
| `music` | `panels/MusicPanel` | `GET /v1/music` |
| `ai` | `panels/AiPanel` (tts and dub with a voice picker from `GET /v1/ai/voices` (`voices.ts`, cached per language), director, translate/dub, bg_remove, image_gen, cover, video_gen with preview → `POST /v1/jobs/:id/confirm`) | `POST /v1/ai/:op/estimate`, `POST /v1/ai/:op`; 402 → top-up CTA (`/wallet`) |
| `clip` | `ClipInspector` from the timeline module | — |

Every AI action shows its token estimate before running (`useAiOp` + `AiActionBar`).

## Preview

`components/preview/PreviewPlayer` compiles the document with `@tadvingari/composer`
`buildPreviewDocument` (via `lib/preview/build.ts`) and plays it in `<hyperframes-player>`
(an iframe). The player script and runtime are served from our own origin under
`/hf-runtime/<version>/` — copied from `@tadvingari/composer/node` `previewStaticFiles()` by
`pnpm --filter @tadvingari/web hf-runtime` (also run by `dev` and `build`); nothing is loaded from a CDN.

## Test ids used by E2E

`new-video-upload-input`, `transcribe-run`, `job-progress-transcribe`, `caption-word`,
`word-editor`/`word-input`/`word-save`, `caption-style-<templateId>`, `preview`, `preview-player`,
`play-toggle[data-playing]`, `open-export`, `export-quality-720p`, `export-start`,
`export-progress`, `export-done`, `export-download`, `save-status[data-status]`.
