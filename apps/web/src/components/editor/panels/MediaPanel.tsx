'use client';

/*
 * Media library: upload (drag & drop, progress), browse by kind, add at the playhead or drag onto
 * the timeline.
 */
import { useMemo, useState } from 'react';
import { formatDuration, type AssetDto } from '@tadvingari/shared';
import { createClipFromAsset } from '@/lib/timeline';
import { setTimelineDragData } from '@/components/timeline';
import { cn } from '@/lib/cn';
import { addClip, timelineContext, toTimelineAsset } from '../doc-actions';
import { useEditor } from '../editor-context';
import { IconMedia, IconMusic, IconPlus } from '../icons';
import { UploadDropzone } from '../UploadDropzone';
import { EmptyState, PanelSection, Segmented, Spinner, useToast } from '../ui';

type Filter = 'all' | 'video' | 'image' | 'audio';
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'همه' },
  { value: 'video', label: 'ویدیو' },
  { value: 'image', label: 'تصویر' },
  { value: 'audio', label: 'صدا' },
];

export function MediaPanel() {
  const { api, teamId, library, libraryLoading, addAssets, canEdit } = useEditor();
  const [filter, setFilter] = useState<Filter>('all');
  const items = useMemo(
    () => library.filter((a) => a.status === 'ready' && (filter === 'all' ? a.kind !== 'font' : filter === 'image' ? a.kind === 'image' || a.kind === 'logo' : a.kind === filter)),
    [library, filter],
  );

  return (
    <div className="flex flex-col gap-5" data-testid="media-panel">
      {canEdit ? (
        <UploadDropzone
          api={api}
          teamId={teamId}
          kinds={['video', 'image', 'audio']}
          multiple
          compact
          title="افزودن فایل به کتابخانه"
          hint="ویدیو، تصویر یا صدا — بکشید و رها کنید."
          onUploaded={(a) => addAssets([a])}
          testId="media-upload"
        />
      ) : null}
      <PanelSection title="کتابخانهٔ من" actions={<Segmented<Filter> ariaLabel="نوع فایل" size="sm" value={filter} onChange={setFilter} options={FILTERS} />}>
        {libraryLoading && !library.length ? (
          <div className="grid place-items-center py-8">
            <Spinner />
          </div>
        ) : items.length ? (
          <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
            {items.map((a) => (
              <MediaItem key={a.id} asset={a} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={<IconMedia size={28} />} title="هنوز فایلی ندارید" body="فایل‌هایی که بارگذاری می‌کنید یا با هوش مصنوعی می‌سازید اینجا نمایش داده می‌شوند." />
        )}
      </PanelSection>
    </div>
  );
}

function MediaItem({ asset }: { asset: AssetDto }) {
  const { doc, apply, playback, library, setSelection, canEdit } = useEditor();
  const toast = useToast();
  const tl = toTimelineAsset(asset);
  const kind = tl?.kind;

  const add = () => {
    if (!tl) return;
    const r = addClip(doc, createClipFromAsset(tl, playback.get().docTime), timelineContext(library));
    if (!r.ok) return toast.show(r.messageFa, 'error');
    apply(r.doc, `افزودن «${asset.filename}»`);
    if (r.clipId) setSelection([r.clipId]);
    toast.show('به خط زمان اضافه شد.', 'success');
  };

  return (
    <li>
      <button
        type="button"
        data-testid="media-item"
        disabled={!canEdit || !tl}
        draggable={canEdit && !!tl}
        onDragStart={(e) => kind && setTimelineDragData(e.dataTransfer, { type: 'asset', assetId: asset.id }, kind)}
        onClick={add}
        title={asset.filename}
        className="group flex w-full flex-col gap-1 rounded-xl p-1 text-start transition hover:bg-surface-muted disabled:opacity-60"
      >
        <div className={cn('relative grid aspect-video w-full place-items-center overflow-hidden rounded-lg bg-surface-muted', kind === 'audio' && 'bg-gradient-to-br from-brand-500/25 to-accent-500/25')}>
          {asset.thumbnailUrl ? (
            <img src={asset.thumbnailUrl} alt="" className="size-full object-cover" loading="lazy" />
          ) : kind === 'audio' ? (
            <IconMusic size={26} className="text-primary" />
          ) : (
            <IconMedia size={26} className="text-fg-muted" />
          )}
          {asset.durationSec ? <span className="absolute bottom-1 start-1 rounded bg-black/60 px-1 text-[10px] text-white tabular-nums">{formatDuration(asset.durationSec)}</span> : null}
          <span className="absolute end-1 top-1 grid size-6 place-items-center rounded-full bg-primary text-white opacity-0 shadow transition group-hover:opacity-100">
            <IconPlus size={14} />
          </span>
        </div>
        <span className="truncate px-0.5 text-[11px]" dir="auto">
          {asset.filename}
        </span>
      </button>
    </li>
  );
}
