'use client';

/*
 * Royalty-free music & sound-effects library (`GET /v1/music`): search, listen, add at the playhead
 * or drag onto the timeline. Background music is fitted to the video and ducked under speech.
 */
import { useEffect, useRef, useState } from 'react';
import { formatDuration, toPersianDigits } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { createClipFromAsset } from '@/lib/timeline';
import { setTimelineDragData } from '@/components/timeline';
import { cn } from '@/lib/cn';
import type { MusicTrack } from '../api';
import { addClip, timelineContext } from '../doc-actions';
import { useEditor } from '../editor-context';
import { IconMusic, IconPause, IconPlay, IconPlus, IconSearch } from '../icons';
import { Button, EmptyState, inputClass, Segmented, Spinner, useToast } from '../ui';

type Kind = 'music' | 'sfx';

export function MusicPanel() {
  const { api, doc, apply, playback, library, setSelection, canEdit, teamId } = useEditor();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>('music');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<MusicTrack[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let alive = true;
    setItems(null);
    setError(null);
    const t = setTimeout(() => {
      api
        .listMusic({ kind, ...(q.trim() ? { q: q.trim() } : {}) }, { teamId })
        .then((r) => alive && setItems(r.items))
        .catch((err) => alive && setError(isApiError(err) ? err.messageFa : 'فهرست موسیقی دریافت نشد.'));
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [api, kind, q, teamId]);

  useEffect(() => () => audio.current?.pause(), []);

  const toggle = (t: MusicTrack) => {
    if (!t.previewUrl) return;
    if (playing === t.id) {
      audio.current?.pause();
      setPlaying(null);
      return;
    }
    audio.current?.pause();
    const el = new Audio(t.previewUrl);
    el.volume = 0.8;
    el.onended = () => setPlaying(null);
    void el.play().catch(() => setPlaying(null));
    audio.current = el;
    setPlaying(t.id);
  };

  const add = (t: MusicTrack) => {
    if (t.locked) {
      toast.show('این قطعه ویژهٔ پلن حرفه‌ای است.', 'info', { label: 'ارتقای پلن', href: '/billing' });
      return;
    }
    if (!t.assetId) return;
    const start = playback.get().docTime;
    const clip = createClipFromAsset({ id: t.assetId, kind: 'audio', nameFa: t.titleFa ?? t.title, duration: t.durationSec }, start);
    // Background music: trim to the video, quieter than speech.
    const end = Math.max(doc.duration, start + 1);
    const fitted = kind === 'music' && clip.kind === 'audio' ? { ...clip, duration: Math.min(clip.duration, Math.max(0.5, end - start)), volume: 0.35, fadeIn: 0.5, fadeOut: 1 } : clip;
    const r = addClip(doc, fitted, timelineContext(library, { [t.assetId]: t.durationSec }));
    if (!r.ok) return toast.show(r.messageFa, 'error');
    apply(r.doc, `افزودن «${t.titleFa ?? t.title}»`);
    if (r.clipId) setSelection([r.clipId]);
    toast.show(kind === 'music' ? 'موسیقی زمینه اضافه شد؛ صدای آن کمتر از گفتار تنظیم شد.' : 'جلوهٔ صوتی اضافه شد.', 'success');
  };

  return (
    <div className="flex flex-col gap-4" data-testid="music-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<Kind>
          ariaLabel="نوع صدا"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'music', label: 'موسیقی' },
            { value: 'sfx', label: 'جلوهٔ صوتی' },
          ]}
        />
      </div>
      <label className="relative block">
        <span className="sr-only">جست‌وجو</span>
        <IconSearch size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-fg-muted" />
        <input className={cn(inputClass, 'ps-9')} placeholder="جست‌وجو: شاد، آرام، حماسی…" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {error ? (
        <p className="rounded-lg bg-danger/10 p-3 text-xs text-danger">{error}</p>
      ) : items === null ? (
        <div className="grid place-items-center py-8">
          <Spinner />
        </div>
      ) : items.length === 0 ? (
        <EmptyState icon={<IconMusic size={28} />} title="چیزی پیدا نشد" body="عبارت دیگری را جست‌وجو کنید." />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((t) => (
            <li
              key={t.id}
              className="flex items-center gap-3 py-2.5"
              draggable={canEdit && !t.locked && !!t.assetId}
              onDragStart={(e) => t.assetId && setTimelineDragData(e.dataTransfer, { type: 'asset', assetId: t.assetId }, 'audio')}
              data-testid="music-item"
            >
              <Button size="icon-sm" variant="secondary" aria-label={playing === t.id ? 'توقف' : 'شنیدن'} onClick={() => toggle(t)} disabled={!t.previewUrl}>
                {playing === t.id ? <IconPause size={16} /> : <IconPlay size={16} />}
              </Button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {t.titleFa ?? t.title}
                  {t.premium ? <span className="ms-1.5 rounded-full bg-accent-500 px-1.5 py-0.5 align-middle text-[10px] font-bold text-white">حرفه‌ای</span> : null}
                </p>
                <p className="truncate text-[11px] text-fg-muted">
                  {[t.moodLabelFa, t.bpm ? `${toPersianDigits(t.bpm)} ضرب` : null, t.durationSec ? formatDuration(t.durationSec) : null].filter(Boolean).join(' · ')}
                </p>
              </div>
              <Button size="icon-sm" variant="ghost" aria-label={`افزودن ${t.titleFa ?? t.title}`} disabled={!canEdit || !t.assetId} onClick={() => add(t)}>
                <IconPlus size={18} />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] leading-5 text-fg-muted">همهٔ قطعه‌ها مجوز استفادهٔ تجاری در ویدیوهای شما را دارند.</p>
    </div>
  );
}
