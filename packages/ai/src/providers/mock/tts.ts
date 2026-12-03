import type { Language } from '@tadvingari/shared';
import { encodeWav } from '../../media/encode';
import { normalizePersian } from '../../text/persian';
import type { TtsInput, TtsProvider, TtsResult, TtsVoice } from '../../types';
import { clamp, createRng, round, seedFrom } from '../../util';

export const MOCK_VOICES: TtsVoice[] = [
  { id: 'fa-mina', nameFa: 'مینا', language: 'fa', gender: 'female' },
  { id: 'fa-arash', nameFa: 'آرش', language: 'fa', gender: 'male' },
  { id: 'fa-sara', nameFa: 'سارا', language: 'fa', gender: 'female' },
  { id: 'fa-dariush', nameFa: 'داریوش', language: 'fa', gender: 'male' },
  { id: 'fa-nava', nameFa: 'نوا', language: 'fa', gender: 'neutral' },
  { id: 'en-emma', nameFa: 'اِما (انگلیسی)', language: 'en', gender: 'female' },
  { id: 'en-james', nameFa: 'جیمز (انگلیسی)', language: 'en', gender: 'male' },
  { id: 'ar-layla', nameFa: 'لیلا (عربی)', language: 'ar', gender: 'female' },
  { id: 'ar-omar', nameFa: 'عمر (عربی)', language: 'ar', gender: 'male' },
];

/** Per-voice pitch variation so voices of the same gender sound different. */
const VOICE_PITCH_FACTOR: Record<string, number> = { 'fa-sara': 1.12, 'fa-dariush': 0.88 };

const SAMPLE_RATE = 24_000;
/** Characters spoken per second at speed 1 (Persian ≈ 14 incl. spaces). */
const CHARS_PER_SEC: Record<Language, number> = { fa: 14, en: 15, ar: 13 };

/**
 * Deterministic offline TTS: synthesizes a real 16-bit WAV whose length follows the text length
 * (speaking rate × speed). Each word becomes voiced syllable bursts (harmonic tone with a
 * per-voice pitch) separated by short gaps and longer pauses after punctuation; word timings
 * are returned for auto-captions.
 */
export class MockTtsProvider implements TtsProvider {
  readonly name = 'mock';

  listVoices(language?: Language): TtsVoice[] {
    return MOCK_VOICES.filter((v) => !language || v.language === language);
  }

  async synthesize(input: TtsInput): Promise<TtsResult> {
    const text = input.language === 'fa' ? normalizePersian(input.text) : input.text.trim();
    const voice = MOCK_VOICES.find((v) => v.id === input.voice) ?? this.listVoices(input.language)[0] ?? MOCK_VOICES[0]!;
    const speed = clamp(input.speed ?? 1, 0.5, 2);
    const cps = CHARS_PER_SEC[input.language] * speed;
    const tokens = text.split(/\s+/).filter(Boolean);
    const rng = createRng(seedFrom(`${voice.id}|${text}`));
    const pitch = (voice.gender === 'male' ? 118 : voice.gender === 'female' ? 205 : 160) * (VOICE_PITCH_FACTOR[voice.id] ?? 1);

    // timeline
    const words: { text: string; start: number; end: number }[] = [];
    let t = 0.15;
    for (const tok of tokens) {
      const dur = Math.max(0.12, ([...tok].length + 0.6) / cps);
      words.push({ text: tok, start: round(t), end: round(t + dur) });
      t += dur + 0.06 / speed;
      if (/[.!؟?…]$/.test(tok)) t += 0.35 / speed;
      else if (/[،,؛;:]$/.test(tok)) t += 0.18 / speed;
    }
    const durationSec = round(Math.max(0.5, t + 0.15));
    const total = Math.ceil(durationSec * SAMPLE_RATE);
    const samples = new Int16Array(total);

    for (const w of words) {
      const syllables = Math.max(1, Math.round([...w.text].length / 2.4));
      const wStart = w.start * SAMPLE_RATE;
      const wLen = (w.end - w.start) * SAMPLE_RATE;
      const sylLen = wLen / syllables;
      for (let s = 0; s < syllables; s++) {
        const f0 = pitch * (0.9 + rng() * 0.25);
        const amp = 0.28 + rng() * 0.12;
        const from = Math.floor(wStart + s * sylLen);
        const len = Math.floor(sylLen * 0.88);
        for (let i = 0; i < len && from + i < total; i++) {
          const env = Math.sin((Math.PI * i) / len); // half-sine envelope
          const ph = (2 * Math.PI * f0 * i) / SAMPLE_RATE;
          const v = Math.sin(ph) * 0.6 + Math.sin(2 * ph) * 0.25 + Math.sin(3 * ph) * 0.1 + (rng() - 0.5) * 0.05;
          samples[from + i] = Math.round(clamp(v * env * amp, -1, 1) * 32767);
        }
      }
    }
    return {
      audio: encodeWav(samples, SAMPLE_RATE),
      mime: 'audio/wav',
      durationSec,
      words,
      characters: [...text].length,
      provider: this.name,
      model: voice.id,
      costUsd: 0,
    };
  }
}
