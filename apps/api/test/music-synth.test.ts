import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, SAMPLE_MUSIC, schema } from '@tadvingari/db';
import { encodeWav, ensureLibraryAudio, LIBRARY_RECIPES, synthesize, type SynthRecipe } from '../src/services/editor/music-synth';
import { createEditorTestApp, type EditorTestApp, type EditorUser } from './editor-helpers';

/*
 * Original (synthesized) audio for the seeded royalty-free music/SFX library: every seeded track has
 * a recipe, synthesis is deterministic and normalized, and `ensureLibraryAudio` attaches playable
 * system assets so `GET /v1/music` returns a preview URL.
 */

function peak(x: Float32Array): number {
  let p = 0;
  for (const v of x) p = Math.max(p, Math.abs(v));
  return p;
}

function rms(x: Float32Array, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
}

describe('music synthesizer', () => {
  it('has a recipe with the seeded duration for every seeded library track', () => {
    for (const t of SAMPLE_MUSIC) {
      const r = LIBRARY_RECIPES[t.slug!];
      expect(r, t.slug).toBeDefined();
      expect(r!.durationSec).toBe(t.durationSec);
      expect(r!.kind).toBe(t.kind);
    }
  });

  it('is deterministic, full length, normalized to -1 dBFS and not silent', () => {
    const recipe: SynthRecipe = { kind: 'music', style: 'traditional', bpm: 90, durationSec: 6, seed: 'test' };
    const a = synthesize(recipe, 22_050);
    const b = synthesize(recipe, 22_050);
    expect(a.left.length).toBe(6 * 22_050);
    expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(true);
    expect(Math.max(peak(a.left), peak(a.right))).toBeCloseTo(10 ** (-1 / 20), 3);
    // Music in the middle, fades to silence at the very end.
    expect(rms(a.left, 2 * 22_050, 4 * 22_050)).toBeGreaterThan(0.05);
    expect(Math.abs(a.left[a.left.length - 1]!)).toBeLessThan(1e-3);
    const other = synthesize({ ...recipe, seed: 'other' }, 22_050);
    expect(Buffer.from(other.left.buffer).equals(Buffer.from(a.left.buffer))).toBe(false);
  });

  it('renders every sound effect style', () => {
    for (const [slug, r] of Object.entries(LIBRARY_RECIPES)) {
      if (r.kind !== 'sfx') continue;
      const pcm = synthesize(r, 22_050);
      expect(rms(pcm.left), slug).toBeGreaterThan(0.005);
    }
  });

  it('writes a valid 16-bit stereo WAV header', () => {
    const wav = encodeWav(synthesize({ kind: 'sfx', style: 'click', durationSec: 0.3, seed: 'x' }, 8000));
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.subarray(8, 12).toString()).toBe('WAVE');
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.readUInt32LE(24)).toBe(8000);
    expect(wav.readUInt32LE(40)).toBe(Math.floor(0.3 * 8000) * 4);
  });
});

describe('ensureLibraryAudio', () => {
  let t: EditorTestApp;
  let user: EditorUser;

  beforeAll(async () => {
    t = await createEditorTestApp('musicsynth');
    user = await t.createUser();
  }, 60_000);
  afterAll(async () => {
    await t?.close();
  });

  it('attaches synthesized MP3s to tracks without audio, idempotently', async () => {
    const slugs = ['sfx-pop', 'sfx-ding', 'shop-upbeat'];
    const first = await ensureLibraryAudio(t.app, { slugs });
    expect(first.generated.map((g) => g.slug).sort()).toEqual([...slugs].sort());
    const upbeat = first.generated.find((g) => g.slug === 'shop-upbeat')!;
    expect(upbeat.durationSec).toBeGreaterThan(44.5);
    expect(upbeat.durationSec).toBeLessThan(46);

    const [row] = await t.db.select().from(schema.musicTracks).where(eq(schema.musicTracks.slug, 'shop-upbeat'));
    const [asset] = await t.db.select().from(schema.assets).where(eq(schema.assets.id, row!.assetId!));
    expect(asset).toMatchObject({ ownerType: 'system', kind: 'audio', status: 'ready', mime: 'audio/mpeg', storageKey: 'system/music/shop-upbeat.mp3' });

    const again = await ensureLibraryAudio(t.app, { slugs });
    expect(again.generated).toEqual([]);
    expect(again.skipped.sort()).toEqual([...slugs].sort());

    const list = await t.app.inject({ url: '/v1/music?kind=sfx', headers: user.headers });
    expect(list.statusCode, list.body).toBe(200);
    const pop = (list.json().items as { slug: string; previewUrl: string | null }[]).find((m) => m.slug === 'sfx-pop');
    expect(pop?.previewUrl).toBeTruthy();
  }, 60_000);
});
