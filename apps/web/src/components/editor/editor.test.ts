import { describe, expect, it, vi } from 'vitest';
import { emptyProjectDoc, type JobProgressEvent, type ProjectDoc } from '@tadvingari/shared';
import { createMotionClip, createTextClip, sequentialIds } from '@/lib/timeline';
import { getTemplate } from '@tadvingari/templates';
import type { EditorApi, JobView } from './api';
import { addClip, getClip, patchClip, removeClip, timelineContext, toHex, toTimelineAsset } from './doc-actions';
import { jobEventsPath, MAX_STREAM_RENEWALS, parseProgressData, watchJob, type JobSnapshot } from './jobs';
import { mergeServerChange } from './merge';
import { guessMime, kindForFile } from './upload';

const ctx = { newId: sequentialIds() };

function withVideo(): ProjectDoc {
  const doc = emptyProjectDoc('9:16');
  const r = addClip(doc, { id: 'v1', kind: 'video', assetId: 'a1', start: 0, duration: 8, mediaStart: 0, speed: 1, volume: 1, fit: 'cover', transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 } }, ctx);
  if (!r.ok) throw new Error(r.messageFa);
  return r.doc;
}

describe('doc-actions', () => {
  it('adds a text clip at the playhead on a new front track and updates the duration', () => {
    const base = withVideo();
    const r = addClip(base, createTextClip({ start: 6, text: 'سلام', duration: 4 }, ctx), ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.tracks).toHaveLength(2);
    expect(r.doc.tracks[1]!.kind).toBe('text');
    expect(r.doc.duration).toBe(10);
    expect(getClip(r.doc, r.clipId)?.kind).toBe('text');
    expect(base.tracks).toHaveLength(1);
  });

  it('patches motion params and rejects props of another clip kind with a Persian message', () => {
    const meta = getTemplate('motion.title')!.meta;
    const added = addClip(withVideo(), createMotionClip(meta, 1, ctx), ctx);
    if (!added.ok) throw new Error(added.messageFa);
    const id = added.clipId!;
    const key = meta.params[0]!.key;
    const p = patchClip(added.doc, id, { params: { [key]: 'عنوان تازه' } });
    expect(p.ok).toBe(true);
    if (p.ok) expect((getClip(p.doc, id) as { params: Record<string, unknown> }).params[key]).toBe('عنوان تازه');
    const bad = patchClip(added.doc, id, { text: 'x' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.messageFa).toMatch(/[؀-ۿ]/);
  });

  it('removes a clip and reports unknown ids', () => {
    const doc = withVideo();
    const r = removeClip(doc, 'v1');
    expect(r.ok && getClip(r.doc, 'v1')).toBe(null);
    expect(removeClip(doc, 'nope').ok).toBe(false);
  });

  it('maps library assets to timeline assets and media lengths', () => {
    expect(toTimelineAsset({ id: 'l', kind: 'logo', filename: 'logo.png', durationSec: null, thumbnailUrl: null })?.kind).toBe('image');
    expect(toTimelineAsset({ id: 'f', kind: 'font', filename: 'x.ttf', durationSec: null, thumbnailUrl: null })).toBe(null);
    const c = timelineContext([{ id: 'a', durationSec: 12 }], { b: 3 });
    expect(c.mediaDuration!('a')).toBe(12);
    expect(c.mediaDuration!('b')).toBe(3);
    expect(c.mediaDuration!('z')).toBe(null);
  });

  it('normalizes colours for <input type=color>', () => {
    expect(toHex('#FFD400', '#000000')).toBe('#ffd400');
    expect(toHex('#abc', '#000000')).toBe('#aabbcc');
    expect(toHex('rgba(0,0,0,0.55)', '#ffffff')).toBe('#000000');
    expect(toHex('red', '#123456')).toBe('#123456');
    expect(toHex(null, '#123456')).toBe('#123456');
  });
});

describe('mergeServerChange', () => {
  const words = [{ text: 'سلام', start: 0, end: 0.5 }];
  it('takes new captions from a transcription but keeps the local style', () => {
    const local: ProjectDoc = { ...withVideo(), captions: { styleId: 'caption.neon', position: 'top', fontScale: 1.4, enabled: true, highlightColor: '#ff0000', segments: [] } };
    const server: ProjectDoc = { ...withVideo(), captions: { styleId: 'caption.karaoke', position: 'bottom', fontScale: 1, enabled: true, segments: [{ id: 's1', start: 0, end: 0.5, words }] } };
    const merged = mergeServerChange(local, server, 'transcribe');
    expect(merged.captions?.segments).toHaveLength(1);
    expect(merged.captions?.styleId).toBe('caption.neon');
    expect(merged.captions?.position).toBe('top');
    expect(merged.captions?.highlightColor).toBe('#ff0000');
  });

  it('appends tracks a voice-over job added without dropping local edits', () => {
    const local = withVideo();
    const textAdded = addClip(local, createTextClip({ start: 1 }, ctx), ctx);
    if (!textAdded.ok) throw new Error();
    const server: ProjectDoc = { ...local, tracks: [...local.tracks, { id: 'trk-vo', kind: 'audio', clips: [{ id: 'vo', kind: 'audio', assetId: 'tts', start: 0, duration: 5, mediaStart: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0 }] }] };
    const merged = mergeServerChange(textAdded.doc, server, 'tts');
    expect(merged.tracks.some((t) => t.id === 'trk-vo')).toBe(true);
    expect(merged.tracks.some((t) => t.clips.some((c) => c.kind === 'text'))).toBe(true);
  });

  it('uses only the cut ranges of a silence-cut job', () => {
    const local = withVideo();
    const merged = mergeServerChange(local, { ...local, cuts: [{ start: 1, end: 2 }] }, 'silence_cut');
    expect(merged.cuts).toEqual([{ start: 1, end: 2 }]);
    expect(merged.tracks).toBe(local.tracks);
  });
});

describe('upload helpers', () => {
  it('detects the asset kind from MIME type or extension', () => {
    expect(kindForFile({ type: 'video/mp4', name: 'a.mp4' })).toBe('video');
    expect(kindForFile({ type: '', name: 'voice.M4A' })).toBe('audio');
    expect(kindForFile({ type: '', name: 'photo.jpeg' })).toBe('image');
    expect(kindForFile({ type: 'application/pdf', name: 'doc.pdf' })).toBe(null);
    expect(guessMime('clip.mov')).toBe('video/quicktime');
    expect(guessMime('noext')).toBe('application/octet-stream');
  });
});

describe('job watching', () => {
  const event = (p: Partial<JobProgressEvent>): string => JSON.stringify({ jobId: 'j1', type: 'transcribe', status: 'running', progress: 10, ts: 1, ...p });

  it('parses progress events and ignores garbage', () => {
    expect(parseProgressData(event({ progress: 40 }))?.progress).toBe(40);
    expect(parseProgressData('not json')).toBe(null);
    expect(parseProgressData('{"jobId":1}')).toBe(null);
  });

  class FakeEventSource {
    static last: FakeEventSource | null = null;
    onmessage: ((ev: MessageEvent<string>) => void) | null = null;
    onerror: (() => void) | null = null;
    readyState = 1;
    closed = false;
    constructor(readonly url: string) {
      FakeEventSource.last = this;
    }
    close() {
      this.closed = true;
      this.readyState = 2;
    }
    emit(data: string) {
      this.onmessage?.({ data } as MessageEvent<string>);
    }
  }

  let tokens = 0;
  function fakeApi(getJob: () => Promise<{ job: JobView }>): EditorApi {
    return {
      client: { url: (p: string) => `http://api.test${p}` },
      streamToken: vi.fn(async () => ({ streamToken: `st${++tokens}`, expiresAt: '', url: `/v1/jobs/j1/events?streamToken=st${tokens}` })),
      getJob,
    } as unknown as EditorApi;
  }

  it('follows SSE, never moves progress backwards and stops after the terminal event', async () => {
    const updates: JobSnapshot[] = [];
    const done = vi.fn();
    const stop = watchJob(fakeApi(() => Promise.reject(new Error('unused'))), 'j1', { onUpdate: (s) => updates.push(s), onDone: done, eventSource: FakeEventSource as unknown as typeof EventSource });
    await vi.waitFor(() => expect(FakeEventSource.last).not.toBe(null));
    const es = FakeEventSource.last!;
    expect(es.url).toMatch(/^http:\/\/api\.test\/v1\/jobs\/j1\/events\?streamToken=st\d+$/);
    expect(es.url).not.toMatch(/[?&]token=/);
    es.emit(event({ progress: 50 }));
    es.emit(event({ progress: 30 }));
    es.emit(event({ status: 'succeeded', progress: 100, output: { transcriptId: 'x', language: 'fa', durationSec: 1, segments: [] } }));
    es.emit(event({ progress: 60 }));
    expect(updates.map((u) => u.progress)).toEqual([50, 100]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(es.closed).toBe(true);
    stop();
  });

  it('falls back to polling when the stream keeps failing', async () => {
    FakeEventSource.last = null;
    let calls = 0;
    const job = (status: JobView['status'], progress: number) => ({ job: { id: 'j1', status, progress, output: null, error: null } as unknown as JobView });
    const getJob = vi.fn(async () => (++calls < 2 ? job('running', 70) : job('failed', 70)));
    const done = vi.fn();
    watchJob(fakeApi(getJob), 'j1', { onUpdate: () => undefined, onDone: done, pollMs: 5, eventSource: FakeEventSource as unknown as typeof EventSource });
    await vi.waitFor(() => expect(FakeEventSource.last).not.toBe(null));
    for (let i = 0; i < 3; i++) FakeEventSource.last!.onerror?.();
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(done.mock.calls[0]![0].status).toBe('failed');
  });

  it('builds the events URL from the job-scoped stream token only', () => {
    expect(jobEventsPath('j 1', 'a+b/c')).toBe('/v1/jobs/j%201/events?streamToken=a%2Bb%2Fc');
  });

  it('re-mints the stream token when the server closes the stream early (expired token)', async () => {
    FakeEventSource.last = null;
    const api = fakeApi(() => Promise.reject(new Error('unused')));
    const updates: JobSnapshot[] = [];
    const done = vi.fn();
    watchJob(api, 'j1', { onUpdate: (s) => updates.push(s), onDone: done, eventSource: FakeEventSource as unknown as typeof EventSource });
    await vi.waitFor(() => expect(FakeEventSource.last).not.toBe(null));
    const first = FakeEventSource.last!;
    first.emit(event({ progress: 20 }));
    first.readyState = 2; // server answered 401 / closed the stream
    first.onerror?.();
    await vi.waitFor(() => expect(FakeEventSource.last).not.toBe(first));
    const second = FakeEventSource.last!;
    expect(api.streamToken).toHaveBeenCalledTimes(2);
    expect(second.url).not.toBe(first.url);
    expect(first.closed).toBe(true);
    second.emit(event({ status: 'succeeded', progress: 100 }));
    expect(updates.map((u) => u.progress)).toEqual([20, 100]);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('polls after the renewals are used up', async () => {
    FakeEventSource.last = null;
    const getJob = vi.fn(async () => ({ job: { id: 'j1', status: 'succeeded', progress: 100, output: null, error: null } as unknown as JobView }));
    const api = fakeApi(getJob);
    const done = vi.fn();
    watchJob(api, 'j1', { onUpdate: () => undefined, onDone: done, pollMs: 5, eventSource: FakeEventSource as unknown as typeof EventSource });
    for (let i = 0; i <= MAX_STREAM_RENEWALS; i++) {
      await vi.waitFor(() => expect(api.streamToken).toHaveBeenCalledTimes(i + 1));
      await vi.waitFor(() => expect(FakeEventSource.last).not.toBe(null));
      const es = FakeEventSource.last!;
      FakeEventSource.last = null;
      es.readyState = 2;
      es.onerror?.();
    }
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(api.streamToken).toHaveBeenCalledTimes(MAX_STREAM_RENEWALS + 1);
    expect(getJob).toHaveBeenCalled();
  });
});
