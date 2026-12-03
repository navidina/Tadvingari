/*
 * Evaluation dataset on disk:
 *
 *   <dataset>/
 *     manifest.json            optional: { "samples": [{ "id", "audio"?, "durationSec"?, "tags"? }] }
 *     audio/<id>.(wav|mp3|m4a|ogg|opus|flac|webm|mp4)   source clips (only needed by `transcribe`)
 *     refs/<id>.(txt|json|srt|vtt)                      human reference transcripts
 *     hyp/<provider>/<id>.(txt|json|srt|vtt)            one folder per system under test
 *
 * `.json` accepts our `SttResult` shape (`{ text?, segments?: [{ words }] }`), `{ words: [...] }`,
 * or `{ text }`. Word timings (`start`/`end` in seconds) enable the timing-drift metric.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';

export interface TimedWord {
  text: string;
  start: number;
  end: number;
}

export interface Transcript {
  text: string;
  /** Word timings when the source has them. */
  words?: TimedWord[];
}

export interface SampleMeta {
  id: string;
  /** Path relative to the dataset root. */
  audio?: string;
  durationSec?: number;
  /** Free-form labels used for breakdowns, e.g. `{ "noise": "high", "accent": "isfahani" }`. */
  tags: Record<string, string>;
}

export interface Dataset {
  root: string;
  samples: SampleMeta[];
  refs: Map<string, Transcript>;
  /** provider → sample id → transcript */
  hyps: Map<string, Map<string, Transcript>>;
}

export const TRANSCRIPT_EXTENSIONS = ['.txt', '.json', '.srt', '.vtt'] as const;
export const AUDIO_EXTENSIONS = ['.wav', '.mp3', '.m4a', '.ogg', '.opus', '.flac', '.webm', '.mp4', '.aac'] as const;

const CUE_TIMING_RE = /^(?:\d{1,2}:)?\d{2}:\d{2}[,.]\d{1,3}\s*-->/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toWord(v: unknown): TimedWord | null {
  if (!isRecord(v)) return null;
  const text = typeof v.text === 'string' ? v.text : typeof v.word === 'string' ? v.word : null;
  if (text === null) return null;
  const start = Number(v.start);
  const end = Number(v.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return { text: text.trim(), start, end };
}

/** Parse a JSON transcript (our SttResult, `{words}`, `{segments:[{words}|{text}]}` or `{text}`). */
export function parseJsonTranscript(raw: string, source = 'json'): Transcript {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(`${source}: invalid JSON (${(err as Error).message})`);
  }
  if (!isRecord(data)) throw new Error(`${source}: expected a JSON object`);
  let words: TimedWord[] = [];
  if (Array.isArray(data.words)) {
    words = data.words.map(toWord).filter((w): w is TimedWord => w !== null);
  } else if (Array.isArray(data.segments)) {
    for (const seg of data.segments) {
      if (isRecord(seg) && Array.isArray(seg.words)) words.push(...seg.words.map(toWord).filter((w): w is TimedWord => w !== null));
    }
  }
  let text: string;
  if (typeof data.text === 'string') text = data.text;
  else if (words.length > 0) text = words.map((w) => w.text).join(' ');
  else if (Array.isArray(data.segments)) {
    text = data.segments
      .map((s) => (isRecord(s) && typeof s.text === 'string' ? s.text : ''))
      .filter(Boolean)
      .join(' ');
  } else throw new Error(`${source}: no "text", "words" or "segments"`);
  return words.length > 0 ? { text, words } : { text };
}

/** Parse SRT/WebVTT into plain text (cue order preserved; cue timing is not word timing). */
export function parseSubtitleTranscript(raw: string): Transcript {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const text: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (t === '' || t === 'WEBVTT' || /^\d+$/.test(t) || CUE_TIMING_RE.test(t) || /^(NOTE|STYLE|REGION)\b/.test(t)) continue;
    text.push(t.replace(/<[^>]+>/g, ''));
  }
  return { text: text.join(' ') };
}

export async function readTranscriptFile(path: string): Promise<Transcript> {
  const raw = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
  const ext = extname(path).toLowerCase();
  if (ext === '.json') return parseJsonTranscript(raw, path);
  if (ext === '.srt' || ext === '.vtt') return parseSubtitleTranscript(raw);
  return { text: raw };
}

async function isDir(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );
}

/** Map of id → file path for transcript files in a directory (one file per id). */
async function transcriptFiles(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!(await isDir(dir))) return out;
  const entries = (await readdir(dir)).sort();
  for (const name of entries) {
    const ext = extname(name).toLowerCase();
    if (!(TRANSCRIPT_EXTENSIONS as readonly string[]).includes(ext)) continue;
    const id = basename(name, extname(name));
    const prev = out.get(id);
    if (prev) throw new Error(`duplicate transcript for "${id}" in ${dir}: ${basename(prev)} and ${name}`);
    out.set(id, join(dir, name));
  }
  return out;
}

function parseManifest(raw: string, path: string): SampleMeta[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(`${path}: invalid JSON (${(err as Error).message})`);
  }
  const list = isRecord(data) && Array.isArray(data.samples) ? data.samples : Array.isArray(data) ? data : null;
  if (!list) throw new Error(`${path}: expected { "samples": [...] }`);
  const seen = new Set<string>();
  return list.map((item, i) => {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim() === '') throw new Error(`${path}: samples[${i}] needs a string "id"`);
    if (seen.has(item.id)) throw new Error(`${path}: duplicate sample id "${item.id}"`);
    seen.add(item.id);
    const tags: Record<string, string> = {};
    if (isRecord(item.tags)) for (const [k, v] of Object.entries(item.tags)) if (v !== null && v !== undefined) tags[k] = String(v);
    const meta: SampleMeta = { id: item.id, tags };
    if (typeof item.audio === 'string') meta.audio = item.audio;
    if (typeof item.durationSec === 'number' && Number.isFinite(item.durationSec)) meta.durationSec = item.durationSec;
    return meta;
  });
}

/** List audio files under `<root>/audio` as id → relative path. */
export async function discoverAudio(root: string): Promise<Map<string, string>> {
  const dir = join(root, 'audio');
  const out = new Map<string, string>();
  if (!(await isDir(dir))) return out;
  for (const name of (await readdir(dir)).sort()) {
    if ((AUDIO_EXTENSIONS as readonly string[]).includes(extname(name).toLowerCase())) out.set(basename(name, extname(name)), join('audio', name));
  }
  return out;
}

export interface LoadDatasetOptions {
  /** Only load these provider folders (default: every folder under `hyp/`). */
  providers?: readonly string[];
}

/** Load references, hypotheses and sample metadata from a dataset folder. */
export async function loadDataset(root: string, options: LoadDatasetOptions = {}): Promise<Dataset> {
  const refFiles = await transcriptFiles(join(root, 'refs'));
  if (refFiles.size === 0) throw new Error(`no reference transcripts found in ${join(root, 'refs')}`);

  const manifestPath = join(root, 'manifest.json');
  const audio = await discoverAudio(root);
  let samples: SampleMeta[];
  const manifestRaw = await readFile(manifestPath, 'utf8').catch(() => null);
  if (manifestRaw !== null) {
    samples = parseManifest(manifestRaw, manifestPath);
    const missing = samples.filter((s) => !refFiles.has(s.id)).map((s) => s.id);
    if (missing.length > 0) throw new Error(`manifest samples without a reference transcript: ${missing.join(', ')}`);
  } else {
    samples = [...refFiles.keys()].map((id) => ({ id, tags: {} }));
  }
  for (const s of samples) if (!s.audio && audio.has(s.id)) s.audio = audio.get(s.id)!;

  const refs = new Map<string, Transcript>();
  for (const s of samples) refs.set(s.id, await readTranscriptFile(refFiles.get(s.id)!));

  const hyps = new Map<string, Map<string, Transcript>>();
  const hypRoot = join(root, 'hyp');
  const providerNames = options.providers ?? ((await isDir(hypRoot)) ? (await readdir(hypRoot)).sort() : []);
  for (const provider of providerNames) {
    const dir = join(hypRoot, provider);
    if (!(await isDir(dir))) {
      if (options.providers) throw new Error(`provider folder not found: ${dir}`);
      continue;
    }
    const files = await transcriptFiles(dir);
    const map = new Map<string, Transcript>();
    for (const s of samples) {
      const f = files.get(s.id);
      if (f) map.set(s.id, await readTranscriptFile(f));
    }
    hyps.set(provider, map);
  }
  return { root, samples, refs, hyps };
}
