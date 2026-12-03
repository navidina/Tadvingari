/*
 * Typed view of the `<hyperframes-player>` web component (registered by
 * `/hf-runtime/<v>/hyperframes-player.global.js`) and a loader for its script.
 */
import { HF_PLAYER_SCRIPT } from './constants';

export interface HyperframesPlayerElement extends HTMLElement {
  play(): void;
  pause(): void;
  seek(t: number, opts?: { keepPlaying?: boolean }): void;
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  readonly ready: boolean;
  muted: boolean;
  loop: boolean;
  playbackRate: number;
  readonly iframeElement: HTMLIFrameElement | null;
}

export interface PlayerReadyDetail {
  duration: number;
  compositionWidth: number;
  compositionHeight: number;
}

export interface PlayerTimeDetail {
  currentTime: number;
}

let loading: Promise<void> | null = null;

/** Load the player script once (resolves when `<hyperframes-player>` is defined). */
export function loadPlayerScript(src: string = HF_PLAYER_SCRIPT): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (customElements.get('hyperframes-player')) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-hf-player]`);
    const script = existing ?? document.createElement('script');
    const fail = () => {
      loading = null;
      reject(new Error('player script failed to load'));
    };
    script.addEventListener('error', fail, { once: true });
    if (!existing) {
      script.src = src;
      script.async = true;
      script.dataset.hfPlayer = '1';
      document.head.appendChild(script);
    }
    customElements.whenDefined('hyperframes-player').then(() => resolve(), fail);
  });
  return loading;
}

export function isPlayerElement(el: Element | null): el is HyperframesPlayerElement {
  return !!el && el.tagName.toLowerCase() === 'hyperframes-player' && typeof (el as Partial<HyperframesPlayerElement>).seek === 'function';
}
