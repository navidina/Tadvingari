import { projectDocSchema, type ProjectDoc, type VideoClip, type AudioClip } from '@tadvingari/shared';
import { describe, expect, it } from 'vitest';
import {
  deleteClips,
  duplicateClips,
  insertClip,
  moveClips,
  setClipAudio,
  setClipSpeed,
  setClipTiming,
  setTransition,
  splitClips,
  trimBounds,
  trimClip,
  updateClipProps,
} from '../clips';
import { unwrap, type TimelineResult } from '../errors';
import { audio, clip, ctx, deepFreeze, doc, fixture, image, text, trackClipIds, video } from './fixtures';

function expectError(r: TimelineResult, code: string) {
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error.code).toBe(code);
    expect(r.error.messageFa.length).toBeGreaterThan(0);
  }
}

function valid(d: ProjectDoc) {
  expect(() => projectDocSchema.parse(d)).not.toThrow();
  return d;
}

describe('immutability', () => {
  it('never mutates the input document (deep-frozen) for every operation', () => {
    const d = deepFreeze(fixture());
    const snapshot = JSON.stringify(d);
    const c = ctx();
    const results = [
      moveClips(d, { clipIds: ['v1a'], deltaTime: 1.5 }),
      moveClips(d, { clipIds: ['img1'], deltaTime: 0, targetTrackId: 'v1', primaryClipId: 'img1' }),
      trimClip(d, { clipId: 'v1a', edge: 'start', time: 0.5 }, c),
      trimClip(d, { clipId: 'v1c', edge: 'end', time: 13 }, c),
      splitClips(d, { time: 2 }, c),
      deleteClips(d, { clipIds: ['v1a'], ripple: true }),
      duplicateClips(d, { clipIds: ['v1a', 'img1'] }, c),
      setClipSpeed(d, { clipId: 'v1b', speed: 0.5 }),
      setTransition(d, { clipId: 'v1a', edge: 'in', transition: { type: 'fade', duration: 0.5 } }),
      setClipAudio(d, { clipId: 'music', volume: 0.5, fadeIn: 1 }),
      updateClipProps(d, 'txt1', { text: 'تازه', style: { color: '#f00' }, transform: { x: 10 } }),
      insertClip(d, { clip: video('new', 3, 2) }, c),
      setClipTiming(d, { clipId: 'txt1', start: 5, duration: 4 }, c),
    ];
    for (const r of results) {
      expect(r.ok).toBe(true);
      if (r.ok) valid(r.doc);
    }
    expect(JSON.stringify(d)).toBe(snapshot);
  });

  it('shares untouched tracks structurally', () => {
    const d = fixture();
    const next = unwrap(moveClips(d, { clipIds: ['txt1'], deltaTime: 1 }));
    expect(next.tracks[0]).toBe(d.tracks[0]);
    expect(next.tracks[1]).toBe(d.tracks[1]);
    expect(next.tracks[3]).not.toBe(d.tracks[3]);
  });
});

describe('insertClip', () => {
  it('uses the front-most compatible track with room', () => {
    const d = fixture();
    const r = insertClip(d, { clip: video('nv', 8, 2) }, ctx());
    expect(r.ok && r.created).toEqual(['nv']);
    const next = unwrap(r);
    expect(trackClipIds(next, 'v1')).toEqual(['v1a', 'v1b', 'nv', 'v1c']);
  });

  it('places images on an image track first and creates a new track when nothing is free', () => {
    const d = fixture();
    const r = insertClip(d, { clip: image('ni', 3, 2) }, ctx());
    // i1 is busy 2–5 and v1 is busy 0–8 → new image track at the front
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.created).toEqual(['ni', 'trk_1']);
    const last = r.doc.tracks[r.doc.tracks.length - 1]!;
    expect(last).toMatchObject({ id: 'trk_1', kind: 'image' });
    expect(last.clips.map((c) => c.id)).toEqual(['ni']);
  });

  it('puts new audio tracks at the back of the stack', () => {
    const d = fixture();
    const r = insertClip(d, { clip: audio('voice', 2, 3) }, ctx());
    const next = unwrap(r);
    expect(next.tracks[0]!.kind).toBe('audio');
    expect(next.tracks[0]!.clips[0]!.id).toBe('voice');
  });

  it('rejects incompatible or locked target tracks', () => {
    const d = fixture();
    expectError(insertClip(d, { clip: audio('x', 0, 1), trackId: 'v1' }), 'INCOMPATIBLE_TRACK');
    const locked = doc([{ id: 'v', kind: 'video', clips: [], locked: true }]);
    expectError(insertClip(locked, { clip: video('x', 0, 1), trackId: 'v' }), 'TRACK_LOCKED');
  });

  it('pushes or rejects on overlap when a track is given', () => {
    const d = fixture();
    const pushed = unwrap(insertClip(d, { clip: video('nv', 4, 1), trackId: 'v1' }));
    // nv inserted at 4 (same start as v1b, inserted first) → v1b pushed to 5–9, v1c pushed to 9? no: v1c at 10 stays
    expect(clip(pushed, 'nv').start).toBe(4);
    expect(clip(pushed, 'v1b').start).toBe(5);
    expect(clip(pushed, 'v1c').start).toBe(10);
    expectError(insertClip(d, { clip: video('nv', 4, 1), trackId: 'v1', collision: 'reject' }), 'OVERLAP');
  });

  it('updates the document duration', () => {
    const next = unwrap(insertClip(fixture(), { clip: text('late', 30, 5) }));
    expect(next.duration).toBe(35);
  });
});

describe('moveClips', () => {
  it('moves a clip in time and clamps at 0', () => {
    const d = fixture();
    expect(clip(unwrap(moveClips(d, { clipIds: ['txt1'], deltaTime: 2.5 })), 'txt1').start).toBe(3.5);
    expect(clip(unwrap(moveClips(d, { clipIds: ['txt1'], deltaTime: -10 })), 'txt1').start).toBe(0);
  });

  it('returns NOTHING_TO_DO for a zero move', () => {
    expectError(moveClips(fixture(), { clipIds: ['v1a'], deltaTime: 0 }), 'NOTHING_TO_DO');
    expectError(moveClips(fixture(), { clipIds: ['v1a'], deltaTime: -1 }), 'NOTHING_TO_DO');
  });

  it('moves across compatible tracks (image → video) and refuses incompatible ones', () => {
    const d = fixture();
    const next = unwrap(moveClips(d, { clipIds: ['img1'], deltaTime: 6.5, primaryClipId: 'img1', targetTrackId: 'v1' }));
    expect(clip(next, 'img1')).toMatchObject({ trackId: 'v1', start: 8.5 });
    expect(trackClipIds(next, 'i1')).toEqual([]);
    expectError(moveClips(d, { clipIds: ['txt1'], deltaTime: 0, targetTrackId: 'v1' }), 'INCOMPATIBLE_TRACK');
    expectError(moveClips(d, { clipIds: ['v1a'], deltaTime: 0, targetTrackId: 'i1' }), 'INCOMPATIBLE_TRACK');
  });

  it('push mode: dropping inside a clip lands after it and pushes later clips', () => {
    const d = fixture();
    // move v1c (2 s) to 5 → lands inside v1b (4–8) → placed at 8–10, nothing else to push
    const next = unwrap(moveClips(d, { clipIds: ['v1c'], deltaTime: -5 }));
    expect(clip(next, 'v1c').start).toBe(8);
    // move v1a (0–4) to 3.9: v1a sorted before v1b (start 3.9 < 4) → v1b pushed to 7.9, v1c (10) stays? 7.9+4=11.9 > 10 → pushed to 11.9
    const next2 = unwrap(moveClips(d, { clipIds: ['v1a'], deltaTime: 3.9 }));
    expect(clip(next2, 'v1a').start).toBe(3.9);
    expect(clip(next2, 'v1b').start).toBe(7.9);
    expect(clip(next2, 'v1c').start).toBe(11.9);
    expect(next2.duration).toBe(20);
  });

  it('reject mode refuses overlaps but allows touching edges', () => {
    const d = fixture();
    expectError(moveClips(d, { clipIds: ['v1c'], deltaTime: -3, collision: 'reject' }), 'OVERLAP');
    const ok = unwrap(moveClips(d, { clipIds: ['v1c'], deltaTime: -2, collision: 'reject' }));
    expect(clip(ok, 'v1c').start).toBe(8);
  });

  it('moves a multi-selection together, keeping the track offset', () => {
    const d = doc([
      { id: 'v1', kind: 'video', clips: [video('a', 0, 2)] },
      { id: 'v2', kind: 'video', clips: [video('b', 1, 2)] },
      { id: 'v3', kind: 'video', clips: [] },
    ]);
    const next = unwrap(moveClips(d, { clipIds: ['a', 'b'], deltaTime: 3, primaryClipId: 'a', targetTrackId: 'v2' }));
    expect(clip(next, 'a')).toMatchObject({ trackId: 'v2', start: 3 });
    expect(clip(next, 'b')).toMatchObject({ trackId: 'v3', start: 4 });
    // offset that pushes a clip beyond the last track fails
    expectError(moveClips(d, { clipIds: ['a', 'b'], deltaTime: 0, primaryClipId: 'a', targetTrackId: 'v3' }), 'INCOMPATIBLE_TRACK');
  });

  it('clamps a group so the earliest clip stops at 0', () => {
    const d = doc([{ id: 'v1', kind: 'video', clips: [video('a', 1, 1), video('b', 5, 1)] }]);
    const next = unwrap(moveClips(d, { clipIds: ['a', 'b'], deltaTime: -3 }));
    expect(clip(next, 'a').start).toBe(0);
    expect(clip(next, 'b').start).toBe(4);
  });

  it('respects locked source and target tracks', () => {
    const d = fixture();
    d.tracks[1] = { ...d.tracks[1]!, locked: true };
    expectError(moveClips(d, { clipIds: ['v1a'], deltaTime: 1 }), 'TRACK_LOCKED');
    expectError(moveClips(d, { clipIds: ['img1'], deltaTime: 0, targetTrackId: 'v1' }), 'TRACK_LOCKED');
  });

  it('fails with NOT_FOUND for unknown ids', () => {
    expectError(moveClips(fixture(), { clipIds: ['nope'], deltaTime: 1 }), 'NOT_FOUND');
  });
});

describe('trimClip', () => {
  it('trimming the start advances mediaStart by delta × speed', () => {
    const d = fixture();
    const next = unwrap(trimClip(d, { clipId: 'v1b', edge: 'start', time: 5 }, ctx()));
    expect(clip(next, 'v1b')).toMatchObject({ start: 5, duration: 3, mediaStart: 7 });
  });

  it('extending the start is limited by mediaStart and by the previous clip', () => {
    const d = fixture();
    // v1a: start 0, mediaStart 1 → cannot go below 0 anyway
    // v1c: start 10, mediaStart 0 → cannot extend left at all (media starts at 0)
    expectError(trimClip(d, { clipId: 'v1c', edge: 'start', time: 9 }, ctx()), 'NOTHING_TO_DO');
    // v1b: start 4, mediaStart 6 → previous clip ends at 4
    expectError(trimClip(d, { clipId: 'v1b', edge: 'start', time: 2 }, ctx()), 'NOTHING_TO_DO');
    const d2 = doc([{ id: 'v', kind: 'video', clips: [video('x', 5, 2, { mediaStart: 2, speed: 2 })] }]);
    // mediaStart 2 at speed 2 → can extend left by 1 s
    const n2 = unwrap(trimClip(d2, { clipId: 'x', edge: 'start', time: 0 }, ctx()));
    expect(clip(n2, 'x')).toMatchObject({ start: 4, duration: 3, mediaStart: 0 });
  });

  it('end edge respects the next clip and the media length', () => {
    const d = fixture();
    // v1b would grow into v1c at 10
    expect(clip(unwrap(trimClip(d, { clipId: 'v1b', edge: 'end', time: 15 }, ctx())), 'v1b').duration).toBe(6);
    // v1c: media 30 s, mediaStart 0 → end ≤ 10 + 30
    expect(clip(unwrap(trimClip(d, { clipId: 'v1c', edge: 'end', time: 100 }, ctx())), 'v1c').duration).toBe(30);
    // unknown media length → only neighbours limit
    expect(clip(unwrap(trimClip(d, { clipId: 'v1c', edge: 'end', time: 100 }, {})), 'v1c').duration).toBe(90);
  });

  it('never goes below the minimum duration', () => {
    const d = fixture();
    const next = unwrap(trimClip(d, { clipId: 'txt1', edge: 'end', time: 0 }));
    expect(clip(next, 'txt1').duration).toBe(0.1);
    const next2 = unwrap(trimClip(d, { clipId: 'txt1', edge: 'start', time: 99 }));
    expect(clip(next2, 'txt1')).toMatchObject({ start: 2.9, duration: 0.1 });
  });

  it('shrinks transitions and fades that no longer fit', () => {
    const d = doc([{ id: 'a', kind: 'audio', clips: [audio('m', 0, 10, { fadeIn: 3, fadeOut: 3 })] }]);
    const next = unwrap(trimClip(d, { clipId: 'm', edge: 'end', time: 4 }, ctx()));
    expect(clip(next, 'm')).toMatchObject({ duration: 4, fadeIn: 3, fadeOut: 1 });
    const d2 = doc([{ id: 'v', kind: 'video', clips: [video('x', 0, 4, { transitionIn: { type: 'fade', duration: 2 }, transitionOut: { type: 'zoom', duration: 2 } })] }]);
    const n2 = unwrap(trimClip(d2, { clipId: 'x', edge: 'end', time: 3 }, ctx()));
    expect(clip(n2, 'x')).toMatchObject({ transitionIn: { duration: 2 }, transitionOut: { duration: 1 } });
  });

  it('exposes the trim bounds for UI clamping', () => {
    expect(trimBounds(fixture(), 'v1b', 'end', ctx())).toEqual({ min: 4.1, max: 10 });
    expect(trimBounds(fixture(), 'v1b', 'start', ctx())).toEqual({ min: 4, max: 7.9 });
  });

  it('refuses locked tracks', () => {
    const d = fixture();
    d.tracks[3] = { ...d.tracks[3]!, locked: true };
    expectError(trimClip(d, { clipId: 'txt1', edge: 'end', time: 2.5 }), 'TRACK_LOCKED');
  });
});

describe('splitClips', () => {
  it('splits every unlocked clip under the playhead by default', () => {
    const d = fixture();
    const r = splitClips(d, { time: 2.5 }, ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // music (0–20), v1a (0–4), img1 (2–5), txt1 (1–3)
    expect(r.created).toHaveLength(4);
    const right = r.doc.tracks[1]!.clips[1] as VideoClip;
    expect(right).toMatchObject({ start: 2.5, duration: 1.5, mediaStart: 3.5 });
    expect(clip(r.doc, 'v1a')).toMatchObject({ start: 0, duration: 2.5, mediaStart: 1 });
    expect(r.selection).toEqual(r.created);
    valid(r.doc);
  });

  it('splits only the given clips and moves transitions/fades to the outer edges', () => {
    const d = doc([
      { id: 'a', kind: 'audio', clips: [audio('m', 0, 10, { fadeIn: 1, fadeOut: 2, speed: 2, transitionIn: { type: 'fade', duration: 1 }, transitionOut: { type: 'fade', duration: 1 } })] },
      { id: 'v', kind: 'video', clips: [video('x', 0, 10)] },
    ]);
    const r = splitClips(d, { time: 4, clipIds: ['m'] }, ctx());
    const next = unwrap(r);
    expect(trackClipIds(next, 'v')).toEqual(['x']);
    const [left, right] = next.tracks[0]!.clips as AudioClip[];
    expect(left).toMatchObject({ duration: 4, fadeIn: 1, fadeOut: 0, transitionIn: { type: 'fade' } });
    expect(left!.transitionOut).toBeUndefined();
    expect(right).toMatchObject({ start: 4, duration: 6, mediaStart: 8, fadeIn: 0, fadeOut: 2, transitionOut: { type: 'fade' } });
    expect(right!.transitionIn).toBeUndefined();
  });

  it('does not split at a clip edge or too close to it', () => {
    const d = fixture();
    expectError(splitClips(d, { time: 4, clipIds: ['v1a', 'v1b'] }), 'NOT_SPLITTABLE');
    expectError(splitClips(d, { time: 3.95, clipIds: ['v1a'] }), 'NOT_SPLITTABLE');
    expectError(splitClips(d, { time: 50 }), 'NOT_SPLITTABLE');
  });

  it('skips locked tracks and reports TRACK_LOCKED when only locked clips were hit', () => {
    const d = doc([{ id: 'v', kind: 'video', locked: true, clips: [video('x', 0, 10)] }]);
    expectError(splitClips(d, { time: 5 }), 'TRACK_LOCKED');
  });
});

describe('deleteClips', () => {
  it('deletes without moving other clips', () => {
    const next = unwrap(deleteClips(fixture(), { clipIds: ['v1b'] }));
    expect(trackClipIds(next, 'v1')).toEqual(['v1a', 'v1c']);
    expect(clip(next, 'v1c').start).toBe(10);
  });

  it('ripple delete closes the gap on the same track only', () => {
    const next = unwrap(deleteClips(fixture(), { clipIds: ['v1a'], ripple: true }));
    expect(clip(next, 'v1b').start).toBe(0);
    expect(clip(next, 'v1c').start).toBe(6);
    expect(clip(next, 'img1').start).toBe(2);
    const next2 = unwrap(deleteClips(fixture(), { clipIds: ['v1a', 'v1b'], ripple: true }));
    expect(clip(next2, 'v1c').start).toBe(2);
  });

  it('updates duration and refuses locked tracks', () => {
    const d = doc([{ id: 'v', kind: 'video', clips: [video('x', 0, 3), video('y', 3, 3)] }]);
    expect(unwrap(deleteClips(d, { clipIds: ['y'] })).duration).toBe(3);
    const locked = doc([{ id: 'v', kind: 'video', locked: true, clips: [video('x', 0, 3)] }]);
    expectError(deleteClips(locked, { clipIds: ['x'] }), 'TRACK_LOCKED');
    expectError(deleteClips(d, { clipIds: [] }), 'NOT_FOUND');
  });
});

describe('duplicateClips', () => {
  it('places the copy right after the original with a new id and pushes later clips', () => {
    const d = fixture();
    const r = duplicateClips(d, { clipIds: ['v1a'] }, ctx());
    const next = unwrap(r);
    expect(r.ok && r.created).toEqual(['clp_1']);
    expect(clip(next, 'clp_1')).toMatchObject({ start: 4, duration: 4, mediaStart: 1, assetId: 'vid' });
    expect(clip(next, 'v1b').start).toBe(8);
    expect(clip(next, 'v1c').start).toBe(12);
  });

  it('keeps the relative layout of a multi-selection', () => {
    const next = unwrap(duplicateClips(fixture(), { clipIds: ['txt1', 'img1'] }, ctx()));
    // group 1–5 → offset 4
    expect(clip(next, 'clp_1')).toMatchObject({ kind: 'text', start: 5 });
    expect(clip(next, 'clp_2')).toMatchObject({ kind: 'image', start: 6 });
  });

  it('deep-copies nested objects', () => {
    const d = fixture();
    const next = unwrap(duplicateClips(d, { clipIds: ['txt1'] }, ctx()));
    const a = next.tracks[3]!.clips[0]!;
    const b = next.tracks[3]!.clips[1]!;
    expect(a.kind === 'text' && b.kind === 'text' && a.style !== b.style).toBe(true);
  });
});

describe('setClipSpeed', () => {
  it('keeps the source span: 2× halves, 0.5× doubles the duration', () => {
    const d = fixture();
    expect(clip(unwrap(setClipSpeed(d, { clipId: 'v1a', speed: 2 })), 'v1a')).toMatchObject({ speed: 2, duration: 2 });
    const slow = unwrap(setClipSpeed(d, { clipId: 'v1b', speed: 0.5 }));
    expect(clip(slow, 'v1b')).toMatchObject({ speed: 0.5, duration: 8 });
    // v1b now 4–12, pushes v1c (10) to 12
    expect(clip(slow, 'v1c').start).toBe(12);
  });

  it('rejects in reject mode, out-of-range speeds and non-media clips', () => {
    const d = fixture();
    expectError(setClipSpeed(d, { clipId: 'v1b', speed: 0.5, collision: 'reject' }), 'OVERLAP');
    expectError(setClipSpeed(d, { clipId: 'v1b', speed: 5 }), 'OUT_OF_RANGE');
    expectError(setClipSpeed(d, { clipId: 'v1b', speed: 0.2 }), 'OUT_OF_RANGE');
    expectError(setClipSpeed(d, { clipId: 'txt1', speed: 2 }), 'UNSUPPORTED');
    expectError(setClipSpeed(d, { clipId: 'v1b', speed: 1 }), 'NOTHING_TO_DO');
  });

  it('supports the full 0.25×–4× range', () => {
    const d = doc([{ id: 'a', kind: 'audio', clips: [audio('m', 0, 4)] }]);
    expect(clip(unwrap(setClipSpeed(d, { clipId: 'm', speed: 4 })), 'm').duration).toBe(1);
    expect(clip(unwrap(setClipSpeed(d, { clipId: 'm', speed: 0.25 })), 'm').duration).toBe(16);
  });
});

describe('transitions, audio and props', () => {
  it('sets, clamps and clears transitions', () => {
    const d = fixture();
    const a = unwrap(setTransition(d, { clipId: 'txt1', edge: 'in', transition: { type: 'fade', duration: 1.5 } }));
    expect(clip(a, 'txt1').transitionIn).toEqual({ type: 'fade', duration: 1.5 });
    const b = unwrap(setTransition(a, { clipId: 'txt1', edge: 'out', transition: { type: 'zoom', duration: 5 } }));
    expect(clip(b, 'txt1').transitionOut).toEqual({ type: 'zoom', duration: 0.5 });
    const c = unwrap(setTransition(b, { clipId: 'txt1', edge: 'in', transition: { type: 'none', duration: 1 } }));
    expect(clip(c, 'txt1').transitionIn).toBeUndefined();
    expectError(setTransition(c, { clipId: 'txt1', edge: 'in', transition: null }), 'NOTHING_TO_DO');
  });

  it('sets volume (0–2) and fades (audio only)', () => {
    const d = fixture();
    const a = unwrap(setClipAudio(d, { clipId: 'music', volume: 3, fadeIn: 2, fadeOut: 25 }));
    expect(clip(a, 'music')).toMatchObject({ volume: 2, fadeIn: 2, fadeOut: 18 });
    const v = unwrap(setClipAudio(d, { clipId: 'v1a', volume: 0 }));
    expect(clip(v, 'v1a')).toMatchObject({ volume: 0 });
    expectError(setClipAudio(d, { clipId: 'v1a', fadeIn: 1 }), 'UNSUPPORTED');
    expectError(setClipAudio(d, { clipId: 'txt1', volume: 1 }), 'UNSUPPORTED');
    expectError(setClipAudio(d, { clipId: 'music', volume: -1 }), 'OUT_OF_RANGE');
  });

  it('updates inspector props per kind', () => {
    const d = fixture();
    const a = unwrap(updateClipProps(d, 'v1a', { transform: { scale: 1.5, opacity: 4 }, fit: 'contain' }));
    expect(clip(a, 'v1a')).toMatchObject({ fit: 'contain', transform: { x: 50, y: 50, scale: 1.5, opacity: 1 } });
    const t = unwrap(updateClipProps(d, 'txt1', { text: 'درود', style: { fontSize: 90 }, animation: 'pop' }));
    expect(clip(t, 'txt1')).toMatchObject({ text: 'درود', animation: 'pop', style: { fontSize: 90, fontFamily: 'Vazirmatn' } });
    expectError(updateClipProps(d, 'music', { transform: { x: 1 } }), 'UNSUPPORTED');
    expectError(updateClipProps(d, 'v1a', { text: 'x' }), 'UNSUPPORTED');
    expectError(updateClipProps(d, 'v1a', { params: { a: 1 } }), 'UNSUPPORTED');
  });

  it('sets timing from the inspector', () => {
    const d = fixture();
    const a = unwrap(setClipTiming(d, { clipId: 'txt1', start: 6, duration: 4 }, ctx()));
    expect(clip(a, 'txt1')).toMatchObject({ start: 6, duration: 4 });
    // media clip duration is clamped like a trim (next clip at 10)
    const b = unwrap(setClipTiming(d, { clipId: 'v1b', duration: 20 }, ctx()));
    expect(clip(b, 'v1b').duration).toBe(6);
    expectError(setClipTiming(d, { clipId: 'v1c', start: 5 }, ctx()), 'OVERLAP');
    expectError(setClipTiming(d, { clipId: 'txt1', duration: 0 }, ctx()), 'TOO_SHORT');
    expectError(setClipTiming(d, { clipId: 'txt1', start: 1, duration: 2 }, ctx()), 'NOTHING_TO_DO');
  });
});
