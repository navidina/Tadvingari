/*
 * Waveform peaks for the mini waveform (silence-cut view). Pure reduction + a browser helper that
 * decodes the media with Web Audio. Peaks are normalized to 0..1 per bucket (max |sample|).
 */

/** Reduce channel data to `buckets` peak values (0..1), mixing channels by max. */
export function computePeaks(channels: readonly Float32Array[], buckets: number): number[] {
  const n = Math.max(1, Math.floor(buckets));
  const length = channels.reduce((m, c) => Math.max(m, c.length), 0);
  const out = new Array<number>(n).fill(0);
  if (!length) return out;
  const per = length / n;
  for (let b = 0; b < n; b++) {
    const from = Math.floor(b * per);
    const to = Math.max(from + 1, Math.floor((b + 1) * per));
    let peak = 0;
    for (const ch of channels) {
      // Stride keeps long files cheap: ~2k samples per bucket are plenty for a peak.
      const step = Math.max(1, Math.floor((to - from) / 2048));
      for (let i = from; i < to && i < ch.length; i += step) {
        const v = Math.abs(ch[i]!);
        if (v > peak) peak = v;
      }
    }
    out[b] = Math.min(1, peak);
  }
  const max = Math.max(...out);
  return max > 0 ? out.map((v) => v / max) : out;
}

/** Fetch + decode an audio/video URL and return its peaks (throws when the browser can't decode it). */
export async function decodePeaks(url: string, buckets: number, signal?: AbortSignal): Promise<{ peaks: number[]; durationSec: number }> {
  const res = await fetch(url, signal ? { signal } : {});
  if (!res.ok) throw new Error(`waveform fetch failed: ${res.status}`);
  const buf = await res.arrayBuffer();
  const Ctx: typeof AudioContext | undefined =
    typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
  if (!Ctx) throw new Error('Web Audio is not available');
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(buf);
    const channels: Float32Array[] = [];
    for (let i = 0; i < audio.numberOfChannels; i++) channels.push(audio.getChannelData(i));
    return { peaks: computePeaks(channels, buckets), durationSec: audio.duration };
  } finally {
    void ctx.close().catch(() => undefined);
  }
}
