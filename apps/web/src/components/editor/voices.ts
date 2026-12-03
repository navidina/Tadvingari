/*
 * Voice picker model for the voice-over (TTS) and dubbing tools: voices come from
 * `GET /v1/ai/voices?language=` (cached per language for the page's lifetime). Unit tested.
 */
import type { Language } from '@tadvingari/shared';
import type { EditorApi, VoiceOption } from './api';

const GENDER_FA: Record<VoiceOption['gender'], string> = { female: 'زن', male: 'مرد', neutral: 'خنثی' };

/** «نام (زن)» plus «پیش‌فرض» for the provider default. */
export function voiceLabel(v: VoiceOption): string {
  return `${v.nameFa} (${GENDER_FA[v.gender]})${v.default ? ' — پیش‌فرض' : ''}`;
}

/** Keeps `current` when the list offers it; otherwise the default voice, else the first one. */
export function pickVoice(voices: readonly VoiceOption[], current: string | null): string | null {
  if (current && voices.some((v) => v.id === current)) return current;
  return (voices.find((v) => v.default) ?? voices[0])?.id ?? null;
}

/** Defaults first, then by Persian name. Voices of other languages are dropped. */
export function sortVoices(voices: readonly VoiceOption[], language: Language): VoiceOption[] {
  return voices.filter((v) => v.language === language).sort((a, b) => Number(b.default) - Number(a.default) || a.nameFa.localeCompare(b.nameFa, 'fa'));
}

const cache = new Map<Language, Promise<VoiceOption[]>>();

/** Voices for a language; failed requests are not cached so the next mount retries. */
export function loadVoices(api: Pick<EditorApi, 'listVoices'>, language: Language): Promise<VoiceOption[]> {
  let p = cache.get(language);
  if (!p) {
    const pending = api.listVoices(language).then((r) => sortVoices(r.voices, language));
    pending.catch(() => {
      if (cache.get(language) === pending) cache.delete(language);
    });
    cache.set(language, pending);
    p = pending;
  }
  return p;
}

/** Test hook. */
export function clearVoiceCache(): void {
  cache.clear();
}
