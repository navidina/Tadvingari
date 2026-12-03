import { PROJECT_LIMITS, type TemplateMeta } from '@tadvingari/shared';
import { describe, expect, it } from 'vitest';
import { unwrap } from '../errors';
import { createClipFromDragItem, createTextClip } from '../factories';
import { canRedo, canUndo, createHistory, pushHistory, redo, redoLabel, undo, undoLabel } from '../history';
import { isEditableTarget, resolveShortcut } from '../keyboard';
import { trackDisplayName } from '../labels';
import { contentDuration } from '../query';
import { clipsInBox, pruneSelection, selectAllClips, toggleSelection } from '../selection';
import { collectSnapPoints, snapRange, snapTime } from '../snap';
import { formatRulerLabel, formatSeconds, formatTimecode, roundTime, snapToFrame } from '../time';
import { addTrack, moveTrack, removeTrack, setTrackFlag } from '../tracks';
import { fitZoom, tickSteps, ticksInRange, visibleRange, zoomAt } from '../viewport';
import { ctx, deepFreeze, doc, fixture } from './fixtures';

describe('tracks', () => {
  it('adds tracks at the front by default or at an index', () => {
    const d = deepFreeze(fixture());
    const r = addTrack(d, { kind: 'motion' }, ctx());
    expect(r.ok && r.created).toEqual(['trk_1']);
    const next = unwrap(r);
    expect(next.tracks.at(-1)).toEqual({ id: 'trk_1', kind: 'motion', clips: [] });
    const at0 = unwrap(addTrack(d, { kind: 'audio', index: 0 }, ctx()));
    expect(at0.tracks[0]!.id).toBe('trk_1');
  });

  it('enforces the track limit', () => {
    const d = doc(Array.from({ length: PROJECT_LIMITS.maxTracks }, (_, i) => ({ id: `t${i}`, kind: 'video' as const, clips: [] })));
    const r = addTrack(d, { kind: 'video' });
    expect(r.ok).toBe(false);
  });

  it('removes tracks (not locked ones) and updates duration', () => {
    const d = fixture();
    const next = unwrap(removeTrack(d, 'a1'));
    expect(next.tracks.map((t) => t.id)).toEqual(['v1', 'i1', 't1']);
    expect(next.duration).toBe(12);
    d.tracks[0] = { ...d.tracks[0]!, locked: true };
    expect(removeTrack(d, 'a1').ok).toBe(false);
    expect(removeTrack(d, 'zz').ok).toBe(false);
  });

  it('reorders tracks', () => {
    const next = unwrap(moveTrack(fixture(), 't1', 0));
    expect(next.tracks.map((t) => t.id)).toEqual(['t1', 'a1', 'v1', 'i1']);
    expect(moveTrack(fixture(), 't1', 3).ok).toBe(false);
  });

  it('toggles and sets flags, omitting false values', () => {
    const d = deepFreeze(fixture());
    const muted = unwrap(setTrackFlag(d, 'a1', 'muted'));
    expect(muted.tracks[0]!.muted).toBe(true);
    const unmuted = unwrap(setTrackFlag(muted, 'a1', 'muted'));
    expect('muted' in unmuted.tracks[0]!).toBe(false);
    expect(setTrackFlag(d, 'a1', 'hidden', false).ok).toBe(false);
    expect(unwrap(setTrackFlag(d, 'v1', 'locked', true)).tracks[1]!.locked).toBe(true);
  });

  it('names tracks per kind with Persian ordinals', () => {
    const d = unwrap(addTrack(fixture(), { kind: 'video' }, ctx()));
    expect(trackDisplayName(d, d.tracks[1]!)).toBe('ویدیو ۱');
    expect(trackDisplayName(d, d.tracks.at(-1)!)).toBe('ویدیو ۲');
  });
});

describe('snapping', () => {
  it('collects sorted unique points from clips, playhead and captions', () => {
    const pts = collectSnapPoints(fixture(), { playhead: 7, excludeClipIds: ['v1c'] });
    const times = pts.map((p) => p.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times).toContain(7);
    expect(times).toContain(2.25); // caption end
    expect(times).not.toContain(12); // excluded v1c end
    expect(pts.find((p) => p.time === 0)!.kind).not.toBe('origin'); // clip-start wins over origin
    const noCaptions = collectSnapPoints(fixture(), { captions: false }).map((p) => p.time);
    expect(noCaptions).not.toContain(2.25);
  });

  it('snaps within the threshold only', () => {
    const pts = collectSnapPoints(fixture(), { playhead: 7 });
    expect(snapTime(7.08, pts, 0.1)).toMatchObject({ time: 7, point: { kind: 'playhead' } });
    expect(snapTime(7.5, pts, 0.1)).toEqual({ time: 7.5, point: null });
    expect(snapTime(1, [], 1)).toEqual({ time: 1, point: null });
  });

  it('snaps a range by its closer edge', () => {
    const pts = collectSnapPoints(fixture(), {});
    // range 7.95–9.95: start is 0.05 from 8 (v1b end) → snaps start
    expect(snapRange(7.95, 2, pts, 0.1)).toMatchObject({ start: 8, edge: 'start' });
    // range 6.03–9.97: end 0.03 from 10 (v1c start), start 0.03 from 6? none at 6 → end
    expect(snapRange(6.03, 3.94, pts, 0.1)).toMatchObject({ start: 6.06, edge: 'end' });
    expect(snapRange(13.5, 1, pts, 0.1)).toEqual({ start: 13.5, point: null, edge: null });
  });
});

describe('viewport', () => {
  it('zooms around an anchor keeping the time under the cursor', () => {
    const view = { pxPerSec: 50, scrollLeft: 100, width: 800 };
    const z = zoomAt(view, 2, 300);
    // anchor time = (100 + 300) / 50 = 8 s → stays at 300 px
    expect((z.scrollLeft + 300) / z.pxPerSec).toBeCloseTo(8);
    expect(z.pxPerSec).toBe(100);
    expect(zoomAt(view, 1000, 0).pxPerSec).toBe(480);
  });

  it('fits a duration in the width', () => {
    expect(fitZoom(10, 1000)).toBeCloseTo(92);
    expect(fitZoom(0, 1000)).toBe(60);
  });

  it('chooses readable tick spacing and lists ticks in range', () => {
    expect(tickSteps(100).major).toBe(1);
    expect(tickSteps(10).major).toBe(10);
    expect(tickSteps(400).major).toBe(0.2);
    const ticks = ticksInRange(0, 2, 100);
    expect(ticks[0]).toEqual({ time: 0, major: true });
    expect(ticks.filter((t) => t.major).map((t) => t.time)).toEqual([0, 1, 2]);
  });

  it('computes the visible window with overscan', () => {
    expect(visibleRange({ pxPerSec: 10, scrollLeft: 1000, width: 500 }, 100)).toEqual({ from: 90, to: 160 });
  });
});

describe('time formatting', () => {
  it('formats mm:ss.f with Persian digits', () => {
    expect(formatTimecode(0)).toBe('۰۰:۰۰.۰');
    expect(formatTimecode(65.34)).toBe('۰۱:۰۵.۳');
    expect(formatTimecode(9.99)).toBe('۰۰:۰۹.۹');
    expect(formatTimecode(3725, { persian: false })).toBe('1:02:05.0');
    expect(formatTimecode(-3, { persian: false })).toBe('00:00.0');
    expect(formatRulerLabel(75, 5)).toBe('۱:۱۵');
    expect(formatRulerLabel(1.5, 0.5)).toBe('۰:۰۱.۵');
    expect(formatSeconds(3.5)).toBe('۳٫۵ ث');
  });

  it('rounds to ms and frames', () => {
    expect(roundTime(0.1 + 0.2)).toBe(0.3);
    expect(snapToFrame(1.02)).toBe(1.033);
    expect(roundTime(-0.0001)).toBe(0);
  });
});

describe('history', () => {
  it('pushes, undoes and redoes with labels', () => {
    let h = createHistory('a');
    h = pushHistory(h, 'b', 'اول');
    h = pushHistory(h, 'c', 'دوم');
    expect(undoLabel(h)).toBe('دوم');
    h = undo(h);
    expect(h.present.value).toBe('b');
    expect(redoLabel(h)).toBe('دوم');
    h = redo(h);
    expect(h.present.value).toBe('c');
    expect(redo(h)).toBe(h);
    h = undo(undo(h));
    expect(h.present.value).toBe('a');
    expect(canUndo(h)).toBe(false);
    h = pushHistory(h, 'x', 'سوم');
    expect(canRedo(h)).toBe(false);
  });

  it('coalesces pushes with the same key inside the window', () => {
    let h = createHistory(0);
    h = pushHistory(h, 1, 'متن', { coalesceKey: 'txt', now: 1000 });
    h = pushHistory(h, 2, 'متن', { coalesceKey: 'txt', now: 1500 });
    h = pushHistory(h, 3, 'متن', { coalesceKey: 'txt', now: 4000 });
    expect(h.past.map((e) => e.value)).toEqual([0, 2]);
    expect(undo(h).present.value).toBe(2);
  });

  it('caps the stack and ignores identical values', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 10; i++) h = pushHistory(h, i, 'x', { limit: 3 });
    expect(h.past.map((e) => e.value)).toEqual([7, 8, 9]);
    expect(pushHistory(h, h.present.value, 'y')).toBe(h);
  });
});

describe('keyboard', () => {
  it('maps physical keys so the Persian layout works', () => {
    expect(resolveShortcut({ key: 'س', code: 'KeyS' })).toEqual({ type: 'split' });
    expect(resolveShortcut({ key: ' ', code: 'Space' })).toEqual({ type: 'play-pause' });
    expect(resolveShortcut({ key: 'ظ', code: 'KeyZ', ctrlKey: true })).toEqual({ type: 'undo' });
    expect(resolveShortcut({ key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true })).toEqual({ type: 'redo' });
    expect(resolveShortcut({ key: 'y', code: 'KeyY', ctrlKey: true })).toEqual({ type: 'redo' });
    expect(resolveShortcut({ key: 'Delete', code: 'Delete' })).toEqual({ type: 'delete', ripple: false });
    expect(resolveShortcut({ key: 'Backspace', code: 'Backspace', shiftKey: true })).toEqual({ type: 'delete', ripple: true });
    expect(resolveShortcut({ key: 'ArrowRight', code: 'ArrowRight' })).toMatchObject({ type: 'nudge' });
    expect(resolveShortcut({ key: 'ArrowLeft', code: 'ArrowLeft', shiftKey: true })).toEqual({ type: 'nudge', delta: -1 });
    expect(resolveShortcut({ key: 'd', code: 'KeyD', ctrlKey: true })).toEqual({ type: 'duplicate' });
    expect(resolveShortcut({ key: 'a', code: 'KeyA', ctrlKey: true })).toEqual({ type: 'select-all' });
    expect(resolveShortcut({ key: 'x', code: 'KeyX' })).toBeNull();
    expect(resolveShortcut({ key: 's', code: 'KeyS', altKey: true })).toBeNull();
  });

  it('detects editable targets without a DOM', () => {
    expect(isEditableTarget(null)).toBe(false);
    const fake = (match: Record<string, unknown>) =>
      ({ closest: (sel: string) => match[sel] ?? null }) as unknown as EventTarget;
    const input = { getAttribute: () => 'number' };
    expect(isEditableTarget(fake({ input }))).toBe(true);
    expect(isEditableTarget(fake({ input: { getAttribute: () => 'checkbox' } }))).toBe(false);
    expect(isEditableTarget(fake({ '[contenteditable="true"], textarea, select': {} }))).toBe(true);
    expect(isEditableTarget(fake({}))).toBe(false);
  });
});

describe('factories and selection', () => {
  const meta: TemplateMeta = {
    id: 'motion.sale',
    kind: 'motion',
    category: 'shop',
    nameFa: 'حراج',
    descriptionFa: '',
    tags: [],
    premium: false,
    aspects: ['9:16'],
    params: [{ key: 'title', labelFa: 'عنوان', type: 'text', default: 'حراج ویژه' }],
    defaultDuration: 4,
  };

  it('creates clips from drag items', () => {
    const sources = { assets: [{ id: 'v', kind: 'video' as const, nameFa: 'ویدیو', duration: 12.3456 }, { id: 'p', kind: 'image' as const, nameFa: 'عکس' }], templates: [meta] };
    expect(createClipFromDragItem({ type: 'asset', assetId: 'v' }, 2, sources, ctx())).toMatchObject({ kind: 'video', start: 2, duration: 12.346, mediaStart: 0, speed: 1 });
    expect(createClipFromDragItem({ type: 'asset', assetId: 'p' }, -1, sources, ctx())).toMatchObject({ kind: 'image', start: 0, duration: 3 });
    expect(createClipFromDragItem({ type: 'template', templateId: 'motion.sale' }, 1, sources, ctx())).toMatchObject({ kind: 'motion', duration: 4, params: { title: 'حراج ویژه' } });
    expect(createClipFromDragItem({ type: 'template', templateId: 'nope' }, 1, sources)).toBeNull();
    expect(createClipFromDragItem({ type: 'asset', assetId: 'nope' }, 1, sources)).toBeNull();
    expect(createClipFromDragItem({ type: 'text', text: 'سلام' }, 1, sources, ctx())).toMatchObject({ kind: 'text', text: 'سلام', animation: 'fade' });
    expect(createTextClip({ start: 0 }, ctx()).text.length).toBeGreaterThan(0);
  });

  it('manages selection', () => {
    expect(toggleSelection(['a'], 'b', false)).toEqual(['b']);
    expect(toggleSelection(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(toggleSelection(['a', 'b'], 'a', true)).toEqual(['b']);
    const d = fixture();
    d.tracks[0] = { ...d.tracks[0]!, locked: true };
    expect(selectAllClips(d)).toEqual(['v1a', 'v1b', 'v1c', 'img1', 'txt1']);
    const sel = ['v1a', 'gone'];
    expect(pruneSelection(d, sel)).toEqual(['v1a']);
    const same = ['v1a'];
    expect(pruneSelection(d, same)).toBe(same);
    expect(clipsInBox(d, new Set(['v1', 'i1']), 3.5, 9)).toEqual(['v1a', 'v1b', 'img1']);
  });

  it('computes content duration including captions', () => {
    const d = doc([], { captions: { styleId: 's', position: 'bottom', fontScale: 1, enabled: true, segments: [{ id: 'x', start: 0, end: 4.5, words: [] }] } });
    expect(contentDuration(d)).toBe(4.5);
  });
});
