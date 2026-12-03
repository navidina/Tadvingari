import path from 'node:path';
import { normalizePersian } from '@tadvingari/ai';
import { createId } from '@tadvingari/shared';
import { storeAsset } from '../lib/assets';
import { tokensFor } from '../lib/billing';
import { toM4a, writeBytes } from '../lib/media';
import { ownerOf } from '../lib/owner';
import { loadProject, updateProjectDoc } from '../lib/projects';
import type { JobProcessor } from '../types';

/**
 * `tts` job: synthesize speech (Persian text normalized first) through the router, store it as an
 * AAC audio asset and — with `projectId` — add it on a new voice-over audio track starting at 0.
 * Charged per started minute of produced audio.
 */
export const processTts: JobProcessor<'tts'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  const project = input.projectId ? await loadProject(runtime.db, owner, input.projectId) : null;
  const text = input.language === 'fa' ? normalizePersian(input.text) : input.text.trim();
  await ctx.progress(5, 'در حال ساخت صدا');
  const res = await runtime.ai.tts.synthesize({ text, language: input.language, voice: input.voice, speed: input.speed }, ctx.signal);
  await ctx.progress(70, 'در حال ذخیرهٔ صدا');
  const dir = await ctx.workDir();
  const raw = await writeBytes(dir, 'tts-raw', res.audio, res.mime);
  const m4a = await toM4a(raw, path.join(dir, 'voiceover.m4a'), ctx.signal);
  await ctx.commit(75, 'در حال ذخیرهٔ صدا');
  const asset = await storeAsset(runtime, {
    owner,
    kind: 'audio',
    source: 'generated',
    file: m4a,
    filename: 'voiceover.m4a',
    mime: 'audio/mp4',
    meta: { generator: 'tts', provider: res.provider, model: res.model, voice: input.voice ?? null, language: input.language, characters: res.characters, jobId: ctx.jobId },
  });
  const durationSec = asset.durationSec ?? res.durationSec;

  let versionId: string | undefined;
  if (project) {
    await ctx.progress(90, 'در حال افزودن صدا به پروژه');
    const saved = await updateProjectDoc(runtime.db, owner, project.id, 'صداگذاری', (doc) => ({
      ...doc,
      duration: Math.max(doc.duration, durationSec),
      tracks: [
        ...doc.tracks,
        {
          id: createId('trk'),
          kind: 'audio',
          // A voice-over is independent of the footage: silence cuts must not chop it.
          clips: [{ id: createId('clip'), kind: 'audio', assetId: asset.id, start: 0, duration: durationSec, mediaStart: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0.1, ignoreCuts: true }],
        },
      ],
    }));
    versionId = saved.versionId;
  }

  return {
    output: { assetId: asset.id, durationSec, ...(versionId ? { versionId } : {}) },
    tokensCharged: await tokensFor(runtime.db, 'tts', { seconds: durationSec }),
    provider: res.provider,
    providerCostUsd: res.costUsd,
  };
};
