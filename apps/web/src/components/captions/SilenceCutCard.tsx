'use client';

/*
 * Automatic silence cut (non-destructive): the job writes removed ranges into `doc.cuts`; the
 * source file is never modified. The switch removes/restores the ranges instantly (undoable) and
 * only runs the paid detection when no ranges are known yet.
 */
import { useMemo, useState } from 'react';
import { formatDuration, toPersianDigits, type CutRange } from '@tadvingari/shared';
import { totalCutDuration } from '@tadvingari/composer';
import { AiActionBar } from '@/components/editor/AiActionBar';
import { useEditor } from '@/components/editor/editor-context';
import { IconScissors } from '@/components/editor/icons';
import { Card, Segmented, Switch } from '@/components/editor/ui';
import { useAiOp } from '@/components/editor/use-ai-op';
import { MiniWaveform } from './MiniWaveform';
import { mainMediaClip } from './TranscribeCard';

type Sensitivity = 'gentle' | 'normal' | 'tight';
const PRESETS: Record<Sensitivity, { minSilenceSec: number; thresholdDb: number; paddingSec: number; labelFa: string }> = {
  gentle: { minSilenceSec: 1, thresholdDb: -40, paddingSec: 0.2, labelFa: 'ملایم' },
  normal: { minSilenceSec: 0.6, thresholdDb: -35, paddingSec: 0.12, labelFa: 'معمولی' },
  tight: { minSilenceSec: 0.35, thresholdDb: -30, paddingSec: 0.08, labelFa: 'فشرده' },
};

/** Last removed ranges per project, so switching off and on again is free and instant. */
const remembered = new Map<string, CutRange[]>();

export function SilenceCutCard() {
  const { doc, apply, project, assetUrls, playback, canEdit, jobs } = useEditor();
  const cuts = useMemo(() => doc.cuts ?? [], [doc.cuts]);
  if (cuts.length) remembered.set(project.id, cuts);
  const known = remembered.get(project.id) ?? null;
  const [sensitivity, setSensitivity] = useState<Sensitivity>('normal');
  const [wantRun, setWantRun] = useState(false);
  const media = mainMediaClip(doc);
  const preset = PRESETS[sensitivity];
  const body = useMemo(
    () => (media ? { projectId: project.id, minSilenceSec: preset.minSilenceSec, thresholdDb: preset.thresholdDb, paddingSec: preset.paddingSec } : null),
    [media, project.id, preset],
  );
  const op = useAiOp('silence_cut', body, `${project.id}:${sensitivity}:${media?.id ?? ''}`, { flushFirst: true });
  const removed = totalCutDuration(cuts);
  const enabled = cuts.length > 0;
  const showRunner = wantRun || op.running || (!!jobs.silence_cut && !enabled);

  const onToggle = (on: boolean) => {
    if (on) {
      if (known?.length) apply({ ...doc, cuts: known }, 'برش خودکار سکوت');
      else setWantRun(true);
    } else {
      setWantRun(false);
      const next = { ...doc };
      delete next.cuts;
      apply(next, 'بازگرداندن سکوت‌ها');
    }
  };

  if (!media) return null;
  const url = assetUrls[media.assetId]?.url ?? null;
  const clip = media.kind === 'video' || media.kind === 'audio' ? { start: media.start, duration: media.duration, mediaStart: media.mediaStart, speed: media.speed } : { start: 0, duration: doc.duration, mediaStart: 0, speed: 1 };

  return (
    <Card testId="silence-card" className="p-4">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="silence-switch" className="flex items-center gap-2 text-sm font-bold">
            <IconScissors size={18} className="text-fg-muted" />
            حذف خودکار سکوت‌ها
          </label>
          <Switch id="silence-switch" checked={enabled || showRunner} onChange={onToggle} label="حذف خودکار سکوت‌ها" disabled={!canEdit || op.running} />
        </div>
        <p className="text-xs leading-6 text-fg-muted">
          مکث‌ها و سکوت‌ها از خروجی حذف می‌شوند؛ فایل اصلی دست نمی‌خورد و هر وقت بخواهید برمی‌گردند.
          {enabled ? (
            <>
              {' '}
              <span className="font-semibold text-fg" data-testid="silence-summary">
                {toPersianDigits(cuts.length)} بخش، مجموعاً {formatDuration(removed)} حذف شد.
              </span>
            </>
          ) : null}
        </p>
        <MiniWaveform mediaUrl={url} cacheKey={media.assetId} clip={clip} duration={Math.max(doc.duration, clip.start + clip.duration)} cuts={cuts} store={playback} />
        {showRunner && !enabled ? (
          <div className="flex flex-col gap-3 border-t border-border pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-fg-muted">میزان برش</span>
              <Segmented<Sensitivity>
                ariaLabel="میزان برش"
                size="sm"
                value={sensitivity}
                onChange={setSensitivity}
                disabled={op.running}
                options={(Object.keys(PRESETS) as Sensitivity[]).map((k) => ({ value: k, label: PRESETS[k].labelFa }))}
              />
            </div>
            <AiActionBar state={op} labelFa="برش سکوت" runLabel="یافتن و حذف سکوت‌ها" testId="silence" />
          </div>
        ) : null}
      </div>
    </Card>
  );
}
