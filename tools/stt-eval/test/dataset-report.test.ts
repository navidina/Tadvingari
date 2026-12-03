import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/cli';
import { loadDataset, parseJsonTranscript, parseSubtitleTranscript } from '../src/dataset';
import { evaluate } from '../src/metrics';
import { faNumber, faPercent, renderMarkdownReport } from '../src/report';
import { createSttProvider, transcribeDataset } from '../src/transcribe';

const FIXTURE = fileURLToPath(new URL('../fixtures/sample-dataset', import.meta.url));

describe('transcript parsers', () => {
  it('parses SttResult-like JSON with segments', () => {
    const t = parseJsonTranscript(JSON.stringify({ segments: [{ words: [{ text: 'سلام', start: 0, end: 0.4 }, { word: 'دنیا', start: 0.5, end: 1 }] }] }));
    expect(t.text).toBe('سلام دنیا');
    expect(t.words).toHaveLength(2);
  });

  it('rejects JSON without text', () => {
    expect(() => parseJsonTranscript('{"foo":1}')).toThrow(/no "text"/);
    expect(() => parseJsonTranscript('[')).toThrow(/invalid JSON/);
  });

  it('parses SRT and VTT cues into text', () => {
    expect(parseSubtitleTranscript('1\n00:00:00,000 --> 00:00:01,000\nسلام\n\n2\n00:00:01,000 --> 00:00:02,000\n<i>دنیا</i>\n').text).toBe('سلام دنیا');
    expect(parseSubtitleTranscript('WEBVTT\n\n00:00.000 --> 00:01.000\nسلام\n').text).toBe('سلام');
  });
});

describe('fixture dataset', () => {
  it('loads manifest, refs and both providers', async () => {
    const ds = await loadDataset(FIXTURE);
    expect(ds.samples.map((s) => s.id)).toEqual(['s01-studio', 's02-street', 's03-mashhadi', 's04-prices']);
    expect([...ds.hyps.keys()]).toEqual(['vendor-a', 'whisper-large-v3']);
    expect(ds.hyps.get('vendor-a')!.has('s04-prices')).toBe(false);
    expect(ds.refs.get('s04-prices')!.words).toHaveLength(7);
  });

  it('scores the fixture and renders a Persian report', async () => {
    const result = evaluate(await loadDataset(FIXTURE), { bootstrap: 100 });
    const whisper = result.providers.find((p) => p.provider === 'whisper-large-v3')!;
    // s01 is a pure orthography difference → 0 errors; s04 "۱۲۰" vs "صد و بیست" → 0 errors.
    const s01 = result.scores.find((s) => s.id === 's01-studio' && s.provider === 'whisper-large-v3')!;
    const s04 = result.scores.find((s) => s.id === 's04-prices' && s.provider === 'whisper-large-v3')!;
    expect(s01.wer).toBe(0);
    expect(s04.wer).toBe(0);
    expect(s04.timing?.matchedWords).toBe(9);
    expect(whisper.timing).not.toBeNull();
    const vendor = result.providers.find((p) => p.provider === 'vendor-a')!;
    expect(vendor.missing).toBe(1);

    const md = renderMarkdownReport(result, { date: '2026-12-03' });
    expect(md).toContain('# گزارش ارزیابی گفتار به متن فارسی');
    expect(md).toContain('## رتبه‌بندی');
    expect(md).toContain('whisper-large-v3');
    expect(md).toContain('### accent');
    expect(md).toContain('ندارد');
    expect(md).not.toMatch(/\bNaN\b|undefined/);
  });

  it('formats Persian numbers', () => {
    expect(faPercent(0.1234)).toBe('۱۲٫۳٪');
    expect(faNumber(1234567)).toBe('۱٬۲۳۴٬۵۶۷');
    expect(faNumber(2.5, 1)).toBe('۲٫۵');
  });
});

describe('CLI', () => {
  let work: string;
  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), 'stt-eval-'));
  });
  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  it('score writes markdown and json', async () => {
    const out = join(work, 'report.md');
    const json = join(work, 'result.json');
    const code = await main(['score', '--data', FIXTURE, '--out', out, '--json', json, '--bootstrap', '50']);
    expect(code).toBe(0);
    expect(await readFile(out, 'utf8')).toContain('مقایسهٔ دوبه‌دو');
    const parsed = JSON.parse(await readFile(json, 'utf8')) as { providers: unknown[] };
    expect(parsed.providers).toHaveLength(2);
  });

  it('rejects unknown commands and bad options', async () => {
    await expect(main(['frobnicate', '--data', FIXTURE])).rejects.toThrow(/unknown command/);
    await expect(main(['score', '--data', FIXTURE, '--zwnj', 'nope'])).rejects.toThrow(/--zwnj/);
    await expect(main(['transcribe', '--data', FIXTURE, '--provider', 'acme'])).rejects.toThrow(/--provider/);
  });

  it('transcribe runs the mock provider over real audio and the result is scoreable', async () => {
    const ds = join(work, 'ds');
    await cp(FIXTURE, ds, { recursive: true });
    const wav = join(ds, 'audio', 's01-studio.wav');
    await rm(join(ds, 'audio'), { recursive: true, force: true });
    execFileSync('mkdir', ['-p', join(ds, 'audio')]);
    // 2 s tone + 0.5 s silence + 1.5 s tone: the mock STT emits Persian words in voiced regions.
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2',
      '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono:d=0.5',
      '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1.5',
      '-filter_complex', '[0][1][2]concat=n=3:v=0:a=1,aresample=16000', '-ac', '1', wav,
    ]);
    const loaded = await loadDataset(ds, { providers: [] });
    expect(loaded.samples.find((s) => s.id === 's01-studio')!.audio).toBe(join('audio', 's01-studio.wav'));
    const summary = await transcribeDataset(loaded, createSttProvider({ kind: 'mock' }), { label: 'mock' });
    expect(summary.done).toBe(1);
    expect(summary.failed).toEqual([]);
    expect(summary.noAudio).toEqual(['s02-street', 's03-mashhadi', 's04-prices']);
    const again = await transcribeDataset(loaded, createSttProvider({ kind: 'mock' }), { label: 'mock' });
    expect(again.skipped).toBe(1);
    const hyp = JSON.parse(await readFile(join(ds, 'hyp', 'mock', 's01-studio.json'), 'utf8')) as { text: string; words: unknown[] };
    expect(hyp.text.length).toBeGreaterThan(0);
    expect(hyp.words.length).toBeGreaterThan(0);
    const result = evaluate(await loadDataset(ds, { providers: ['mock'] }), { bootstrap: 0 });
    expect(result.providers[0]!.missing).toBe(3);
  });

  it('createSttProvider validates required URLs', () => {
    expect(() => createSttProvider({ kind: 'whisper-service' })).toThrow(/--url/);
    expect(() => createSttProvider({ kind: 'openai-compatible' })).toThrow(/--url/);
    expect(createSttProvider({ kind: 'whisper-service', url: 'http://localhost:1' }).name).toBe('whisper-service');
  });

  it('rejects unsafe labels', async () => {
    const loaded = await loadDataset(FIXTURE, { providers: [] });
    await expect(transcribeDataset(loaded, createSttProvider({ kind: 'mock' }), { label: '../x' })).rejects.toThrow(/invalid label/);
    await writeFile(join(work, 'noop'), '');
  });
});
