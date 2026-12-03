'use client';

import { useState } from 'react';
import { toPersianDigits } from '@tadvingari/shared';
import { useEditor } from '@/components/editor/editor-context';
import { JobProgress } from '@/components/editor/AiActionBar';
import { Button } from '@/components/editor/ui';
import { CaptionEditor } from './CaptionEditor';
import { SilenceCutCard } from './SilenceCutCard';
import { TranscribeCard } from './TranscribeCard';

/** The MVP caption flow: transcribe → edit captions → optional silence cut. */
export function CaptionsPanel() {
  const { doc, jobs } = useEditor();
  const segments = doc.captions?.segments ?? [];
  const [rerun, setRerun] = useState(false);
  const transcribing = jobs.transcribe && (jobs.transcribe.status === 'queued' || jobs.transcribe.status === 'running');

  if (!segments.length) {
    return (
      <div className="flex flex-col gap-4" data-testid="captions-panel">
        <TranscribeCard />
        <SilenceCutCard />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4" data-testid="captions-panel">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-fg-muted">
          {toPersianDigits(segments.length)} خط · {toPersianDigits(segments.reduce((n, s) => n + s.words.length, 0))} کلمه — روی هر کلمه بزنید تا پخش از همان‌جا شروع شود.
        </p>
        <Button size="sm" variant="ghost" onClick={() => setRerun((v) => !v)} aria-expanded={rerun}>
          {rerun ? 'بستن' : 'زیرنویس دوباره'}
        </Button>
      </div>
      {rerun ? <TranscribeCard rerun /> : transcribing && jobs.transcribe ? <JobProgress job={jobs.transcribe} labelFa="زیرنویس خودکار" /> : null}
      <CaptionEditor />
      <SilenceCutCard />
    </div>
  );
}
