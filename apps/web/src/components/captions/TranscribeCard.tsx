'use client';

import { useMemo, useState } from 'react';
import { formatDuration, LANGUAGE_LABELS_FA, type Language, type ProjectDoc } from '@tadvingari/shared';
import { AiActionBar } from '@/components/editor/AiActionBar';
import { useEditor } from '@/components/editor/editor-context';
import { IconCaptions } from '@/components/editor/icons';
import { Card, Segmented } from '@/components/editor/ui';
import { useAiOp } from '@/components/editor/use-ai-op';

/** First visible video/audio clip of the document (the speech source). */
export function mainMediaClip(doc: ProjectDoc) {
  for (const kind of ['video', 'audio'] as const) {
    for (const t of doc.tracks) {
      if (t.hidden) continue;
      for (const c of t.clips) if (c.kind === kind) return c;
    }
  }
  return null;
}

/**
 * Automatic transcription: shows the token cost for this project's media before running and the
 * live progress (SSE) while the job runs. On success the editor reloads the project's captions.
 */
export function TranscribeCard({ compact = false, rerun = false }: { compact?: boolean; rerun?: boolean }) {
  const { doc, project } = useEditor();
  const [language, setLanguage] = useState<Language>('fa');
  const media = mainMediaClip(doc);
  const body = useMemo(() => (media ? { projectId: project.id, language, applyToProject: true } : null), [media, project.id, language]);
  const op = useAiOp('transcribe', body, `${project.id}:${language}:${media?.id ?? ''}`, { flushFirst: true });

  return (
    <Card testId="transcribe-card" className={compact ? 'p-3' : 'p-5'}>
      <div className="flex flex-col gap-4">
        {!compact ? (
          <div className="flex items-start gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-700 dark:bg-brand-900/50 dark:text-brand-200">
              <IconCaptions size={24} />
            </span>
            <div>
              <h3 className="text-base font-bold">{rerun ? 'زیرنویس دوباره' : 'زیرنویس خودکار فارسی'}</h3>
              <p className="mt-1 text-xs leading-6 text-fg-muted">
                گفتار ویدیو کلمه‌به‌کلمه به متن تبدیل و با زمان‌بندی دقیق روی ویدیو گذاشته می‌شود. غلط‌های املایی رایج هم خودکار اصلاح می‌شوند.
                {rerun ? ' زیرنویس فعلی جایگزین می‌شود.' : ''}
              </p>
            </div>
          </div>
        ) : null}
        {media ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-fg-muted">زبان گفتار</span>
              <Segmented<Language>
                ariaLabel="زبان گفتار"
                size="sm"
                value={language}
                onChange={setLanguage}
                disabled={op.running}
                options={(['fa', 'en', 'ar'] as const).map((l) => ({ value: l, label: LANGUAGE_LABELS_FA[l] }))}
              />
            </div>
            {op.estimate?.seconds ? <p className="-mt-2 text-xs text-fg-muted">طول ویدیو: {formatDuration(op.estimate.seconds)}</p> : null}
            <AiActionBar state={op} labelFa="زیرنویس خودکار" runLabel={rerun ? 'ساخت دوبارهٔ زیرنویس' : 'شروع زیرنویس خودکار'} testId="transcribe" />
          </>
        ) : (
          <p className="rounded-lg bg-surface-muted p-3 text-xs leading-6 text-fg-muted">برای زیرنویس خودکار ابتدا یک ویدیو یا فایل صوتی از بخش «رسانه» به پروژه اضافه کنید.</p>
        )}
      </div>
    </Card>
  );
}
