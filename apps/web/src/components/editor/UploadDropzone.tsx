'use client';

/*
 * Drag & drop / file-picker upload with per-file progress. Checks the video length locally before
 * uploading (MVP: ≤ 3 minutes) so the user is not charged bandwidth for a file that will be refused.
 */
import { useCallback, useId, useRef, useState, type DragEvent } from 'react';
import { formatBytes, formatDuration, type AssetDto, type AssetKind } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { EditorApi } from './api';
import { IconUpload } from './icons';
import { ProgressBar, percentFa } from './ui';
import { kindForFile, MVP_MAX_VIDEO_SECONDS, probeLocalDuration, uploadAsset, type UploadProgress } from './upload';

interface Item {
  key: number;
  name: string;
  progress: UploadProgress | null;
  error: string | null;
}

const KIND_LABELS: Record<AssetKind, string> = { video: 'ویدیو', audio: 'صدا', image: 'تصویر', font: 'قلم', logo: 'لوگو' };
const ACCEPT: Record<'video' | 'audio' | 'image', string> = { video: 'video/*', audio: 'audio/*', image: 'image/*' };

export interface UploadDropzoneProps {
  api: EditorApi;
  teamId?: string | null;
  kinds: readonly ('video' | 'audio' | 'image')[];
  multiple?: boolean;
  /** Longest accepted video/audio (seconds); null = no client-side limit. */
  maxSeconds?: number | null;
  onUploaded(asset: AssetDto): void;
  title?: string;
  hint?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
}

export function UploadDropzone({ api, teamId = null, kinds, multiple = false, maxSeconds = MVP_MAX_VIDEO_SECONDS, onUploaded, title, hint, compact, className, testId = 'upload-dropzone' }: UploadDropzoneProps) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const [over, setOver] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const busy = items.some((i) => !i.error && i.progress?.phase !== 'done');

  const patch = (key: number, p: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i)));

  const handle = useCallback(
    async (files: File[]) => {
      const chosen = multiple ? files : files.slice(0, 1);
      for (const file of chosen) {
        const key = ++seq.current;
        setItems((list) => [...list.filter((i) => !i.error && i.progress?.phase !== 'done'), { key, name: file.name, progress: null, error: null }]);
        const kind = kindForFile(file);
        if (!kind || !(kinds as readonly string[]).includes(kind)) {
          patch(key, { error: `این فایل پشتیبانی نمی‌شود؛ ${kinds.map((k) => KIND_LABELS[k]).join(' یا ')} انتخاب کنید.` });
          continue;
        }
        if (maxSeconds && (kind === 'video' || kind === 'audio')) {
          const d = await probeLocalDuration(file);
          if (d !== null && d > maxSeconds + 0.5) {
            patch(key, { error: `طول این فایل ${formatDuration(d)} است؛ حداکثر ${formatDuration(maxSeconds)} مجاز است.` });
            continue;
          }
        }
        try {
          const asset = await uploadAsset(api, file, { kind, teamId, onProgress: (progress) => patch(key, { progress }) });
          patch(key, { progress: { phase: 'done', fraction: 1, loaded: file.size, total: file.size } });
          onUploaded(asset);
        } catch (err) {
          patch(key, { error: isApiError(err) ? err.messageFa : 'بارگذاری انجام نشد؛ اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.' });
        }
      }
    },
    [api, kinds, maxSeconds, multiple, onUploaded, teamId],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) void handle(files);
  };

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <label
        htmlFor={inputId}
        data-testid={testId}
        onDragOver={(e) => {
          if (Array.from(e.dataTransfer.types).includes('Files')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border-2 border-dashed text-center transition-colors',
          compact ? 'px-3 py-4' : 'px-6 py-10',
          over ? 'border-primary bg-brand-50 dark:bg-brand-950/40' : 'border-border hover:border-primary/60 hover:bg-surface-muted',
        )}
      >
        <span className={cn('grid place-items-center rounded-full bg-brand-100 text-primary dark:bg-brand-900/50', compact ? 'size-9' : 'size-14')}>
          <IconUpload size={compact ? 18 : 26} />
        </span>
        <span className={cn('font-bold', compact ? 'text-sm' : 'text-base')}>{title ?? 'فایل را اینجا رها کنید یا انتخاب کنید'}</span>
        {hint ? <span className="max-w-sm text-xs leading-6 text-fg-muted">{hint}</span> : null}
        <input
          ref={input}
          id={inputId}
          type="file"
          className="sr-only"
          multiple={multiple}
          accept={kinds.map((k) => ACCEPT[k]).join(',')}
          data-testid={`${testId}-input`}
          disabled={busy && !multiple}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) void handle(files);
          }}
        />
      </label>
      {items.length ? (
        <ul className="flex flex-col gap-2" aria-live="polite">
          {items.map((i) => (
            <li key={i.key} className="rounded-lg bg-surface-muted px-3 py-2 text-xs" data-testid="upload-item">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="truncate font-medium" dir="auto">
                  {i.name}
                </span>
                <span className={cn('shrink-0', i.error ? 'text-danger' : 'text-fg-muted')}>{i.error ? 'ناموفق' : phaseLabel(i.progress)}</span>
              </div>
              {i.error ? <p className="leading-6 text-danger">{i.error}</p> : <ProgressBar value={(i.progress?.fraction ?? 0) * 100} tone={i.progress?.phase === 'done' ? 'success' : 'primary'} />}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function phaseLabel(p: UploadProgress | null): string {
  if (!p || p.phase === 'preparing') return 'آماده‌سازی…';
  if (p.phase === 'uploading') return `در حال بارگذاری ${percentFa(p.fraction * 100)} · ${formatBytes(p.loaded)} از ${formatBytes(p.total)}`;
  if (p.phase === 'processing') return 'در حال پردازش…';
  return 'انجام شد';
}
