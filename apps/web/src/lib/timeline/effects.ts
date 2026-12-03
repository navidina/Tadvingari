import type { Clip, Transition } from '@tadvingari/shared';
import { TRANSITION_MAX } from './constants';
import { clamp, roundTime } from './time';

function fitTransition(t: Transition | undefined, max: number): Transition | undefined {
  if (!t) return undefined;
  return { ...t, duration: roundTime(clamp(t.duration, 0, Math.min(TRANSITION_MAX, max))) };
}

/**
 * Keep a clip's edge effects inside its (possibly new) duration: transition in+out and audio
 * fades in+out never exceed the clip length. Shrinks the "out" side first, then "in".
 */
export function fitClipEffects<C extends Clip>(clip: C): C {
  let next: C = clip;
  const d = clip.duration;
  if (clip.transitionIn || clip.transitionOut) {
    const tIn = fitTransition(clip.transitionIn, d);
    const inDur = tIn?.duration ?? 0;
    const tOut = fitTransition(clip.transitionOut, Math.max(0, d - inDur));
    next = { ...next };
    if (tIn) next.transitionIn = tIn;
    if (tOut) next.transitionOut = tOut;
  }
  if (next.kind === 'audio') {
    const fadeIn = roundTime(clamp(next.fadeIn, 0, d));
    const fadeOut = roundTime(clamp(next.fadeOut, 0, Math.max(0, d - fadeIn)));
    if (fadeIn !== next.fadeIn || fadeOut !== next.fadeOut) next = { ...next, fadeIn, fadeOut };
  }
  return next;
}
