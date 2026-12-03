'use client';

import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import { formatRulerLabel, tickSteps, ticksInRange } from '@/lib/timeline';
import { RULER_HEIGHT } from './layout';

export interface TimeRulerProps {
  pxPerSec: number;
  from: number;
  to: number;
  width: number;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

/** Virtualized time ruler: only ticks inside [from, to] are rendered. LTR, Persian labels. */
function TimeRulerImpl({ pxPerSec, from, to, width, onPointerDown }: TimeRulerProps) {
  const ticks = ticksInRange(from, to, pxPerSec);
  const { major } = tickSteps(pxPerSec);
  return (
    <div
      data-testid="timeline-ruler"
      className="relative h-full cursor-col-resize select-none border-b border-border bg-surface"
      style={{ width, height: RULER_HEIGHT, touchAction: 'none' }}
      onPointerDown={onPointerDown}
    >
      {ticks.map((t) => (
        <div key={t.time} className="absolute bottom-0" style={{ left: t.time * pxPerSec }}>
          <div className={t.major ? 'h-3 w-px bg-fg-muted' : 'h-1.5 w-px bg-border'} />
          {t.major ? (
            <span className="absolute bottom-3 left-1 whitespace-nowrap text-[10px] font-medium leading-none text-fg-muted ltr-nums">
              {formatRulerLabel(t.time, major)}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export const TimeRuler = memo(TimeRulerImpl);
