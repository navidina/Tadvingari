'use client';

/*
 * Sample video of the landing page and the login aside (public/samples/hero.mp4 + hero.jpg, made
 * by `pnpm --filter @tadvingari/web media`). When the video is missing or cannot play, the poster
 * image is shown instead, and when that is missing too, a drawn placeholder; the page never shows
 * a broken or empty frame.
 */
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

export const HERO_VIDEO_SRC = '/samples/hero.mp4';
export const HERO_POSTER_SRC = '/samples/hero.jpg';

type Stage = 'video' | 'poster' | 'placeholder';

export function HeroVideo({ className, label }: { className?: string; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [stage, setStage] = useState<Stage>('video');

  // A 404 can fire `error` before hydration attaches the handler; check the element once mounted.
  useEffect(() => {
    const v = ref.current;
    if (v && (v.error || v.networkState === HTMLMediaElement.NETWORK_NO_SOURCE)) setStage('poster');
  }, []);

  if (stage === 'video') {
    return (
      <video
        ref={ref}
        src={HERO_VIDEO_SRC}
        poster={HERO_POSTER_SRC}
        autoPlay
        muted
        loop
        playsInline
        preload="metadata"
        onError={() => setStage('poster')}
        className={cn('block aspect-[9/16] w-full object-cover', className)}
        aria-label={label}
        data-testid="hero-video"
      />
    );
  }
  if (stage === 'poster') {
    // eslint-disable-next-line @next/next/no-img-element -- static file that may be absent; next/image would error on it
    return <img src={HERO_POSTER_SRC} alt={label} onError={() => setStage('placeholder')} className={cn('block aspect-[9/16] w-full object-cover', className)} data-testid="hero-poster" />;
  }
  return (
    <div
      role="img"
      aria-label={label}
      data-testid="hero-placeholder"
      className={cn('relative grid aspect-[9/16] w-full place-items-center overflow-hidden bg-gradient-to-b from-[#2a1460] via-[#5617d6] to-[#d96506] text-white', className)}
    >
      <div className="flex flex-col items-center gap-3 px-5 text-center">
        <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold">ریلز نوروزی</span>
        <span className="text-2xl font-black leading-[1.5]">حراج ویژهٔ بهار</span>
      </div>
      <span className="absolute inset-x-5 bottom-8 rounded-lg bg-black/45 px-2 py-1.5 text-center text-sm font-bold">
        زیرنویس فارسی <span className="text-accent-300">خودکار</span>
      </span>
    </div>
  );
}
