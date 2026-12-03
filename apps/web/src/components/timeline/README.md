# Timeline (multi-track editor, Phase 2)

Self-contained timeline + clip inspector for the editor shell. All editing logic is pure and lives in
`src/lib/timeline` (functions on `ProjectDoc` from `@tadvingari/shared`, unit-tested with vitest).
The components only translate pointer/keyboard/drag-and-drop input into those operations.

```tsx
import { ClipInspector, Timeline, useTimelineHistory } from '@/components/timeline';

const history = useTimelineHistory(initialDoc);       // or your own undo/redo store
const [selection, setSelection] = useState<string[]>([]);

<Timeline
  doc={history.doc}
  onChange={history.apply}            // (doc, labelFa, { coalesceKey? }) — once per committed edit
  currentTime={time}                  // seconds, from the preview player
  onSeek={player.seek}
  playing={player.playing}
  onTogglePlay={player.toggle}
  selection={selection}
  onSelect={setSelection}
  assets={libraryAssets}              // TimelineAsset[] — labels, thumbnails, media length (trim bounds), drops
  templates={templateMetas}           // TemplateMeta[] — motion labels, template drops, params form
  onUndo={history.undo} onRedo={history.redo} canUndo={history.canUndo} canRedo={history.canRedo}
  onError={toast}                     // optional; Persian messages are also shown in the status line
/>

<ClipInspector doc={history.doc} selection={selection} onChange={history.apply} assets={libraryAssets} templates={templateMetas} />
```

## `<Timeline>` props

| prop | type | notes |
|---|---|---|
| `doc` | `ProjectDoc` | Controlled. Never mutated. |
| `onChange` | `(doc, label: string, options?: { coalesceKey?: string }) => void` | Called **once per committed edit** (drag end, trim end, split, delete, drop…), never during a drag. `label` is Persian (for «واگرد: …»). `coalesceKey` is set for repeated nudges; merge those into one undo step. `doc.duration` is kept equal to the last clip/caption end. |
| `currentTime` | `number` | Playhead (s). The timeline auto-scrolls to follow it while `playing`. |
| `onSeek` | `(t: number) => void` | Ruler click/scrub (frame-quantized), click on empty lane, caption chip, Home/End, ←/→ without selection. |
| `playing`, `onTogglePlay` | `boolean`, `() => void` | Space and the toolbar play button. |
| `selection`, `onSelect` | `readonly string[]`, `(ids: string[]) => void` | Controlled clip selection. Ids that disappear (undo, delete) are pruned via `onSelect`. |
| `assets` | `TimelineAsset[]` | `{ id, kind: 'video'\|'image'\|'audio', nameFa, duration?, thumbnailUrl? }`. `duration` bounds trims and is the default clip length on drop. |
| `templates` | `TemplateMeta[]` | Motion/scene templates (caption templates are not clips and are ignored). |
| `onUndo`, `onRedo`, `canUndo`, `canRedo` | | Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z and toolbar buttons. The timeline owns no history. |
| `onError` | `(messageFa: string) => void` | Rejected operations (locked track, overlap in reject mode, incompatible drop). |
| `readOnly` | `boolean` | Selection/seek only. |
| `keyboard` | `'global' \| 'focus'` | Default `'global'`: shortcuts on `window`, ignored while typing in inputs/textareas/selects. |
| `initialZoom` | `number` | px per second (4–480, default 60). |
| `className` | `string` | Give the timeline a height (e.g. `h-[360px]`); it fills it and scrolls inside. |

The component is a `<section>` with a toolbar, a scroll area (`dir="ltr"`: time flows left→right even
in the RTL UI; track headers on the left next to time 0, their labels stay Persian/RTL) and a status
line. Tracks are displayed front-most on top (`doc.tracks` is z-order, last = front).

## `<ClipInspector>` props

`doc`, `selection`, `onChange` (same signature; text/slider edits pass `coalesceKey` so a burst of
typing is one undo step), `assets?`, `templates?`, `readOnly?`, `onError?`, `className?`.
Shows, for one selected clip: start/duration, speed (0.25×–4×, video/audio), transitions in/out (type +
duration), volume (0–200 %) and audio fades, transform (x/y %, scale, rotation, opacity), fit / Ken
Burns, text content + style (font, size, weight, colour, background, alignment, animation from
`TEXT_ANIMATION_IDS`), and the template params form generated from `TemplateMeta.params`
(text, textarea, number, color, boolean, select, font, image→image assets). Numbers are shown with
Persian digits and accept Persian or ASCII input.

## Drag & drop from the media library / template gallery

```ts
import { setTimelineDragData } from '@/components/timeline';
<li draggable onDragStart={(e) => setTimelineDragData(e.dataTransfer, { type: 'asset', assetId }, 'video')} />
// items: { type: 'asset', assetId } | { type: 'template', templateId } | { type: 'text', text? }
// kind (2nd arg): 'video' | 'image' | 'audio' | 'text' | 'motion' — lets rows validate during dragover
```

Dropping on a compatible, unlocked row inserts there (collision mode applies); dropping on an
incompatible row or on the «new track» zone puts the clip on the front-most compatible track with
room, or creates a new track (audio tracks go to the back of the stack). To add without dragging,
call `createClipFromDragItem` + `insertClip` from `@/lib/timeline` (the playground's «+» buttons do).

## Interactions

- **Move**: drag a clip (multi-selection moves together, keeping track offsets). Snaps (8 px) to the
  playhead, clip edges and caption boundaries; Alt disables snapping temporarily; toolbar magnet
  toggles it. Otherwise positions are frame-quantized (30 fps). Clips move across tracks only to
  compatible kinds (images may go on video tracks).
- **Collision** (toolbar): `push` (default) keeps clips ordered by start and pushes later clips right
  (a clip dropped inside another lands right after it); `reject` refuses overlaps.
- **Trim**: drag the clip edges. Start-trim moves `mediaStart` (by Δ × speed); bounds are the
  neighbours, the source start (`mediaStart ≥ 0`), the source length (`assets[].duration`) and a
  0.1 s minimum. Transitions/fades shrink to fit.
- **Marquee**: drag on an empty lane area to box-select (Shift/Ctrl adds). Click empty area = seek +
  deselect. Shift/Ctrl+click toggles a clip in the selection.
- **Zoom**: toolbar slider/buttons, Ctrl+wheel (anchored at the pointer), `+`/`-`, `\` fits the project.
- **Reorder tracks**: drag the grip (⋮⋮, `data-track-grip`) in a track header up or down; a line shows
  the drop position and pointer-up commits `moveTrack(doc, id, toIndex)` (Escape cancels). With the
  grip focused, ↑/↓ move the track one row. Rows are drawn front-most first, so the helpers in
  `layout.ts` (`trackIndexForRow`, `reorderTargetRow`) map rows to `doc.tracks` indices.
- Rendering is virtualized horizontally (only clips and ruler ticks in the visible window ± 200 px);
  pointer moves are rAF-throttled and drags preview the result of the pure operation without calling
  `onChange` until pointer-up.

## Keyboard shortcuts (physical keys, so they work on the Persian layout)

Space play/pause · S split at playhead (selected clips under the playhead, else every unlocked clip
under it) · Delete/Backspace delete · Shift+Delete ripple delete · Ctrl+Z undo · Ctrl+Y or
Ctrl+Shift+Z redo · Ctrl+D duplicate · Ctrl+A select all · Esc deselect · ←/→ nudge one frame
(Shift: 1 s; seeks when nothing is selected) · `+`/`-` zoom · `\` fit · Home/End seek.

## Pure API (`@/lib/timeline`)

Every operation returns `TimelineResult` = `{ ok: true, doc, created, selection? } | { ok: false,
error: { code, messageFa } }` and never mutates its input (tests deep-freeze documents).
`unwrap(result)` throws `TimelineOpError` for scripted callers.

- Tracks: `addTrack(doc, { kind, index? }, ctx?)`, `removeTrack`, `moveTrack(doc, id, toIndex)`,
  `setTrackFlag(doc, id, 'muted'|'hidden'|'locked', value?)`.
- Clips: `insertClip(doc, { clip, trackId?, collision? }, ctx?)`, `moveClips(doc, { clipIds, deltaTime,
  primaryClipId?, targetTrackId?, collision? })`, `trimClip(doc, { clipId, edge, time }, ctx?)` (+
  `trimBounds`), `splitClips(doc, { time, clipIds? }, ctx?)`, `deleteClips(doc, { clipIds, ripple? })`,
  `duplicateClips(doc, { clipIds, collision? }, ctx?)`, `setClipSpeed(doc, { clipId, speed, collision? })`,
  `setTransition(doc, { clipId, edge: 'in'|'out', transition | null })`, `setClipAudio(doc, { clipId,
  volume?, fadeIn?, fadeOut? })`, `updateClipProps(doc, clipId, patch)`, `setClipTiming(doc, { clipId,
  start?, duration? }, ctx?)`.
- `ctx: TimelineContext = { mediaDuration?(assetId), newId?(prefix) }`.
- Helpers: `collectSnapPoints`, `snapTime`, `snapRange`, `zoomAt`, `fitZoom`, `visibleRange`,
  `ticksInRange`, `formatTimecode` (`۰۱:۰۵.۳`), `resolveShortcut`, `createHistory/pushHistory/undo/redo`,
  `createClipFromAsset/createMotionClip/createTextClip/createClipFromDragItem`, `toggleSelection`,
  `selectAllClips`, `pruneSelection`, `clipsInBox`, `trackDisplayName` («ویدیو ۲»).

## Dev playground and tests

- `/timeline-playground` (route group `(dev)`, `?stress=1` adds a 400-clip track). Disabled in
  production unless the server runs with `TADV_ENABLE_DEV_PAGES=1` (set by `playwright.config.ts`).
- Unit tests: `pnpm --filter @tadvingari/web test` (`src/lib/timeline/__tests__`).
- E2E: `pnpm --filter @tadvingari/web build && pnpm --filter @tadvingari/web e2e e2e/timeline.spec.ts`.
- Screenshots: `docs/screenshots/timeline-*.png` (1440×900).
