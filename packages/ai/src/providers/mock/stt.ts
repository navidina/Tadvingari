import { stat } from 'node:fs/promises';
import type { Word } from '@tadvingari/shared';
import { ProviderError } from '../../errors';
import { detectVoiceActivity, type Region } from '../../media/ffmpeg';
import { groupWordsIntoSegments } from '../../text/segment';
import { normalizeTranscriptWords, wordsToText } from '../../text/persian';
import type { SttInput, SttProvider, SttResult } from '../../types';
import { createRng, round, seedFrom } from '../../util';
import { MOCK_SENTENCES } from './corpus';

/**
 * Deterministic offline STT. Measures the audio's energy with ffmpeg (adaptive silencedetect)
 * and places plausible words (≈ 2.6 words/s) only inside voiced regions, so captions line up
 * with real speech/silence in the user's file. Same file → same transcript.
 */
export class MockSttProvider implements SttProvider {
  readonly name = 'mock';

  async transcribe(input: SttInput, signal?: AbortSignal): Promise<SttResult> {
    let durationSec: number;
    let voiced: Region[];
    try {
      const va = await detectVoiceActivity(input.filePath, { signal });
      durationSec = va.durationSec;
      voiced = va.voiced;
    } catch (err) {
      if (signal?.aborted) throw new ProviderError('aborted', { provider: this.name, kind: 'aborted', cause: err });
      if (!input.durationSec) {
        throw new ProviderError(`mock stt: cannot decode ${input.filePath}`, { provider: this.name, kind: 'bad_request', cause: err });
      }
      durationSec = input.durationSec;
      voiced = [{ start: 0, end: durationSec }];
    }
    const size = await stat(input.filePath).then((s) => s.size, () => 0);
    const rng = createRng(seedFrom(`${input.language}|${round(durationSec, 2)}|${size}|${voiced.map((v) => `${round(v.start, 1)}-${round(v.end, 1)}`).join(',')}`));
    const sentences = MOCK_SENTENCES[input.language];
    let sentenceIdx = Math.floor(rng() * sentences.length);
    let tokens = sentences[sentenceIdx]!.split(' ');
    let tokenIdx = 0;
    const raw: Word[] = [];

    const nextToken = (): { text: string; endsSentence: boolean } => {
      if (tokenIdx >= tokens.length) {
        sentenceIdx = (sentenceIdx + 1) % sentences.length;
        tokens = sentences[sentenceIdx]!.split(' ');
        tokenIdx = 0;
      }
      const text = tokens[tokenIdx++]!;
      return { text, endsSentence: tokenIdx >= tokens.length };
    };

    for (const region of voiced) {
      let cursor = region.start + 0.04;
      while (region.end - cursor >= 0.22) {
        const peek = tokens[tokenIdx] ?? sentences[(sentenceIdx + 1) % sentences.length]!.split(' ')[0]!;
        const wordDur = Math.min(0.9, 0.16 + [...peek].length * 0.055) * (0.85 + rng() * 0.3);
        if (cursor + wordDur > region.end) {
          if (region.end - cursor < 0.3) break;
        }
        const { text, endsSentence } = nextToken();
        const end = Math.min(region.end, cursor + wordDur);
        raw.push({ text: endsSentence ? `${text}.` : text, start: round(cursor), end: round(end), confidence: round(0.74 + rng() * 0.25, 2) });
        cursor = end + 0.04 + rng() * 0.1;
      }
      // a pause ends the sentence for readability
      const last = raw.at(-1);
      if (last && last.end > region.start && !/[.؟?!]$/.test(last.text)) last.text += input.language === 'en' ? ',' : '،';
    }
    const lastWord = raw.at(-1);
    if (lastWord && /[,،]$/.test(lastWord.text)) lastWord.text = `${lastWord.text.slice(0, -1)}.`;
    const words = input.language === 'en' ? raw : normalizeTranscriptWords(raw);
    const segments = groupWordsIntoSegments(words);
    return {
      language: input.language,
      durationSec: round(durationSec),
      text: wordsToText(words),
      segments,
      provider: this.name,
      model: 'mock',
      costUsd: 0,
    };
  }
}
