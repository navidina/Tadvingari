'use client';

/*
 * Live template thumbnail: a tiny `<hyperframes-player>` showing the real template (the same
 * composer output the export uses). Mounted only while visible; parked on a representative frame
 * and played (looped, muted) on hover/focus. Caption styles preview the user's own first caption
 * line when there is one.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { emptyProjectDoc, type Aspect, type CaptionSegment, type MotionParamValue, type ProjectDoc, type TemplateMeta } from '@tadvingari/shared';
import { createQuickVideoDoc, getTemplate } from '@tadvingari/templates';
import { cn } from '@/lib/cn';
import { buildEditorPreview, HF_RUNTIME_SCRIPT, isPlayerElement, loadPlayerScript, type HyperframesPlayerElement } from '@/lib/preview';

const SAMPLE_WORDS = ['همین', 'حالا', 'زیرنویس', 'فارسی', 'بسازید'];

/** A short caption line starting at 0.2 s (the user's first segment re-timed, or a sample). */
export function sampleCaptionSegment(source?: CaptionSegment | null, maxWords = 5): CaptionSegment {
  const words = source?.words.slice(0, maxWords).map((w) => w.text) ?? SAMPLE_WORDS;
  const per = 2.6 / Math.max(1, words.length);
  return {
    id: 'sample',
    start: 0.2,
    end: 0.2 + per * words.length,
    words: words.map((text, i) => ({ text, start: 0.2 + i * per, end: 0.2 + (i + 1) * per })),
  };
}

/** Document used to preview a template in a thumbnail. */
export function thumbnailDoc(meta: TemplateMeta, opts: { aspect: Aspect; sample?: CaptionSegment | null; params?: Record<string, MotionParamValue> }): ProjectDoc {
  if (meta.kind === 'caption') {
    return {
      ...emptyProjectDoc(opts.aspect),
      duration: 3,
      background: '#2a2140',
      captions: {
        styleId: meta.id,
        position: 'center',
        fontScale: 1.15,
        enabled: true,
        segments: [sampleCaptionSegment(opts.sample)],
        ...(opts.params && Object.keys(opts.params).length ? { params: opts.params } : {}),
      },
    };
  }
  const def = getTemplate(meta.id);
  const doc = createQuickVideoDoc(meta.id, { aspect: opts.aspect, ...(opts.params ? { params: opts.params } : {}), duration: Math.min(4, meta.defaultDuration), ...(def ? { templates: [def] } : {}) });
  return { ...doc, background: doc.background === '#000000' ? '#2a2140' : doc.background };
}

export function TemplateThumbnail({
  meta,
  aspect,
  sample,
  className,
  active = false,
  params,
}: {
  meta: TemplateMeta;
  aspect: Aspect;
  sample?: CaptionSegment | null;
  className?: string;
  /** Keep playing (e.g. the selected style). */
  active?: boolean;
  /** Template param overrides (e.g. the project's caption style params). */
  params?: Record<string, MotionParamValue>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const playerRef = useRef<HyperframesPlayerElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [hover, setHover] = useState(false);
  const [ready, setReady] = useState(false);
  // Param edits (colour drags) arrive per input event; rebuild the player once they settle.
  const paramsKey = params && Object.keys(params).length ? JSON.stringify(params) : '';
  const [settledParams, setSettledParams] = useState(paramsKey);
  useEffect(() => {
    if (paramsKey === settledParams) return;
    const t = setTimeout(() => setSettledParams(paramsKey), 350);
    return () => clearTimeout(t);
  }, [paramsKey, settledParams]);
  const html = useMemo(() => {
    if (!visible) return null;
    try {
      const p = settledParams ? (JSON.parse(settledParams) as Record<string, MotionParamValue>) : undefined;
      return buildEditorPreview(thumbnailDoc(meta, { aspect, sample: sample ?? null, ...(p ? { params: p } : {}) }), { assets: {}, watermark: false }).html;
    } catch {
      return null;
    }
  }, [visible, meta, aspect, sample, settledParams]);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setVisible(entries.some((e) => e.isIntersecting)), { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || !html) return;
    let player: HyperframesPlayerElement | null = null;
    let alive = true;
    const onReady = () => {
      setReady(true);
      if (!player) return;
      player.seek(Math.min(1.6, player.duration * 0.6));
    };
    void loadPlayerScript().then(() => {
      if (!alive) return;
      const node = document.createElement('hyperframes-player');
      node.setAttribute('runtime-src', HF_RUNTIME_SCRIPT);
      node.setAttribute('muted', '');
      node.setAttribute('audio-locked', '');
      node.setAttribute('loop', '');
      node.setAttribute('low-power-idle', '');
      node.setAttribute('disable-click-to-play', '');
      node.setAttribute('disable-fullscreen', '');
      node.setAttribute('assets-loading-ui', 'none');
      node.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none';
      if (!isPlayerElement(node)) return;
      player = node;
      playerRef.current = node;
      node.addEventListener('ready', onReady);
      node.setAttribute('srcdoc', html);
      el.appendChild(node);
    });
    return () => {
      alive = false;
      setReady(false);
      if (player) {
        player.removeEventListener('ready', onReady);
        player.remove();
      }
      playerRef.current = null;
    };
  }, [html]);

  useEffect(() => {
    const p = playerRef.current;
    if (!p || !ready) return;
    if (hover || active) p.play();
    else {
      p.pause();
      p.seek(Math.min(1.6, p.duration * 0.6));
    }
  }, [hover, active, ready]);

  const ratio = aspect === '9:16' ? '9 / 16' : aspect === '1:1' ? '1 / 1' : '16 / 9';
  return (
    <div
      ref={box}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      className={cn('relative overflow-hidden rounded-lg bg-[#2a2140]', className)}
      style={{ aspectRatio: ratio }}
      data-ready={ready ? 'true' : 'false'}
    >
      {!ready ? <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-brand-900/60 to-brand-700/40" aria-hidden="true" /> : null}
    </div>
  );
}
