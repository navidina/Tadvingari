import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoiceOption } from './api';
import { clearVoiceCache, loadVoices, pickVoice, sortVoices, voiceLabel } from './voices';

const v = (id: string, extra: Partial<VoiceOption> = {}): VoiceOption => ({ id, nameFa: id, language: 'fa', gender: 'female', default: false, ...extra });

describe('voice picker model', () => {
  beforeEach(() => clearVoiceCache());

  it('labels voices in Persian with gender and the default marker', () => {
    expect(voiceLabel(v('x', { nameFa: 'نگار', default: true }))).toBe('نگار (زن) — پیش‌فرض');
    expect(voiceLabel(v('y', { nameFa: 'آرش', gender: 'male' }))).toBe('آرش (مرد)');
  });

  it('keeps the current voice if offered, else the default, else the first', () => {
    const list = [v('a'), v('b', { default: true }), v('c')];
    expect(pickVoice(list, 'c')).toBe('c');
    expect(pickVoice(list, 'gone')).toBe('b');
    expect(pickVoice(list, null)).toBe('b');
    expect(pickVoice([v('a'), v('c')], null)).toBe('a');
    expect(pickVoice([], 'a')).toBe(null);
  });

  it('sorts the default first and drops other languages', () => {
    const sorted = sortVoices([v('ب', { nameFa: 'ب' }), v('en', { language: 'en' }), v('آ', { nameFa: 'آ' }), v('d', { nameFa: 'ی', default: true })], 'fa');
    expect(sorted.map((x) => x.id)).toEqual(['d', 'آ', 'ب']);
  });

  it('loads once per language and retries after a failure', async () => {
    const listVoices = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ voices: [v('a', { default: true }), v('en1', { language: 'en' })] });
    const api = { listVoices };
    await expect(loadVoices(api, 'fa')).rejects.toThrow('offline');
    expect((await loadVoices(api, 'fa')).map((x) => x.id)).toEqual(['a']);
    await loadVoices(api, 'fa');
    expect(listVoices).toHaveBeenCalledTimes(2);
    expect(listVoices).toHaveBeenLastCalledWith('fa');
  });
});
