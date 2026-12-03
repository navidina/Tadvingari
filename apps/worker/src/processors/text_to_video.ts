import path from 'node:path';
import {
  distributeWords,
  fetchProductPage,
  generateVideoScript,
  groupWordsIntoSegments,
  normalizePersian,
  scriptNarration,
  summarizeTemplateCatalog,
  type ProductInfo,
  type ScriptScene,
  type TtsResult,
} from '@tadvingari/ai';
import { mixAudio } from '@tadvingari/renderer';
import type { Clip, MotionParamValue, ProjectDoc, Word } from '@tadvingari/shared';
import { ALL_TEMPLATES, getTemplate } from '@tadvingari/templates';
import { storeAsset } from '../lib/assets';
import { ownerPlan, sumUsd, tokensFor } from '../lib/billing';
import { audioClip, imageClip, motionClip, musicTrack, newDoc, pickMusic, track, withTracks } from '../lib/doc';
import { downloadImage } from '../lib/fetch';
import { enqueueFollowUpRender, stableUuid } from '../lib/jobs';
import { mediaDuration, toM4a, writeBytes } from '../lib/media';
import { requireUserId, type JobOwner } from '../lib/owner';
import { createProject, effectiveDuration, loadProject, updateProjectDoc } from '../lib/projects';
import { captionLineChars, withCaptions } from '../lib/timeline';
import type { JobProcessor } from '../types';

/** Product images downloaded per job (best first). */
const MAX_PRODUCT_IMAGES = 4;
/** Breathing room after each scene's narration (s). */
const SCENE_TAIL_SEC = 0.35;
/** Fallback overlay for scenes without a usable template. */
const FALLBACK_OVERLAY = 'motion.title';

interface SceneAudio {
  file: string;
  durationSec: number;
  words: Word[];
  res: TtsResult;
}

interface PlannedScene {
  scene: ScriptScene;
  start: number;
  duration: number;
  audio: SceneAudio;
  imageAssetId: string | null;
}

/** Build the document of a text-to-video script (scenes + images + overlays + voice + captions + music). */
export function scriptToTracks(scenes: readonly PlannedScene[]): { media: Clip[]; scenes: Clip[]; overlays: Clip[] } {
  const media: Clip[] = [];
  const sceneClips: Clip[] = [];
  const overlays: Clip[] = [];
  scenes.forEach((p, i) => {
    const transitionIn = i === 0 ? null : 'fade';
    const def = p.scene.templateId ? getTemplate(p.scene.templateId) : undefined;
    const params: Record<string, MotionParamValue> = { ...p.scene.params };
    if (def?.meta.kind === 'scene') {
      const slot = def.meta.params.find((d) => d.type === 'image' && !params[d.key]);
      if (slot && p.imageAssetId) params[slot.key] = p.imageAssetId;
      sceneClips.push(motionClip({ templateId: def.meta.id, start: p.start, duration: p.duration, params, transitionIn }));
      return;
    }
    if (p.imageAssetId) media.push(imageClip({ assetId: p.imageAssetId, start: p.start, duration: p.duration, transitionIn }));
    if (def?.meta.kind === 'motion') {
      overlays.push(motionClip({ templateId: def.meta.id, start: p.start, duration: p.duration, params, transitionIn }));
    } else if (p.scene.onScreenText || !p.imageAssetId) {
      const title = p.scene.onScreenText || p.scene.voiceover.split(/\s+/).slice(0, 6).join(' ');
      overlays.push(
        motionClip({
          templateId: FALLBACK_OVERLAY,
          start: p.start,
          duration: p.duration,
          params: { title, subtitle: '', position: p.imageAssetId ? 'top' : 'center', backdrop: Boolean(p.imageAssetId) },
        }),
      );
    }
  });
  return { media, scenes: sceneClips, overlays };
}

/**
 * `text_to_video` job: a Persian prompt or a product URL (title/price/images scraped with SSRF
 * guards) → LLM script over the template catalog → per-scene Persian TTS (scene length fitted to
 * the narration) → captions aligned to the TTS word timings → a project with scenes/templates,
 * product images, voice-over, music and captions. Optionally enqueues a render.
 */
export const processTextToVideo: JobProcessor<'text_to_video'> = async (ctx) => {
  const { input, runtime } = ctx;
  const userId = requireUserId(ctx.payload);
  const owner: JobOwner & { userId: string } = { userId, teamId: ctx.payload.teamId ?? null };
  const project = input.projectId ? await loadProject(runtime.db, owner, input.projectId) : null;
  const plan = await ownerPlan(runtime.db, owner, runtime.now());
  // SSRF: product pages/images on private or loopback hosts only with ALLOW_PRIVATE_FETCH (tests).
  const allowPrivate = runtime.env.ALLOW_PRIVATE_FETCH;
  const dir = await ctx.workDir();

  let product: ProductInfo | undefined;
  if (input.productUrl) {
    await ctx.progress(3, 'در حال خواندن صفحهٔ محصول');
    product = await fetchProductPage(input.productUrl, { allowPrivate, signal: ctx.signal });
  }

  await ctx.progress(10, 'در حال نوشتن سناریو');
  const catalog = summarizeTemplateCatalog(
    ALL_TEMPLATES.map((t) => t.meta),
    { aspect: input.aspect, allowPremium: plan.entitlements.premiumTemplates },
  );
  const scripted = await generateVideoScript(
    runtime.ai.llm,
    {
      ...(input.prompt ? { prompt: input.prompt } : {}),
      ...(product ? { product } : {}),
      aspect: input.aspect,
      targetDurationSec: input.targetDurationSec,
      catalog,
    },
    ctx.signal,
  );
  const script = scripted.script;
  if (scripted.warnings.length) ctx.log.info({ warnings: scripted.warnings }, 'video script sanitized');

  // Product images → image assets (best effort; scenes without an image fall back to templates).
  const imageAssets = new Map<number, string>();
  if (product?.images.length) {
    await ctx.progress(25, 'در حال دریافت تصاویر محصول');
    const wanted = [...new Set(script.scenes.map((s) => s.imageIndex).filter((i): i is number => typeof i === 'number'))];
    const indexes = (wanted.length ? wanted : product.images.map((_, i) => i)).slice(0, MAX_PRODUCT_IMAGES);
    for (const idx of indexes) {
      const url = product.images[idx];
      if (!url) continue;
      const img = await downloadImage(url, { allowPrivate, signal: ctx.signal });
      if (!img) continue;
      const file = await writeBytes(dir, `product-${idx}`, img.data, img.mime);
      const asset = await storeAsset(runtime, {
        owner,
        kind: 'image',
        source: 'generated',
        file,
        filename: path.basename(file),
        mime: img.mime,
        meta: { generator: 'product_link', sourceUrl: img.url, productUrl: product.url, jobId: ctx.jobId },
      });
      imageAssets.set(idx, asset.id);
    }
    // Scenes that did not pick an image get the product images in turn (product videos need visuals).
    if (!wanted.length && imageAssets.size) {
      const ids = [...imageAssets.keys()];
      script.scenes.forEach((s, i) => {
        if (!s.templateId || getTemplate(s.templateId)?.meta.kind !== 'scene') s.imageIndex = ids[i % ids.length]!;
      });
    }
  }

  // Narration per scene.
  const ttsCosts: number[] = [];
  const planned: PlannedScene[] = [];
  let cursor = 0;
  for (const [i, scene] of script.scenes.entries()) {
    if (ctx.signal.aborted) break;
    await ctx.progress(30 + Math.round((i / script.scenes.length) * 40), 'در حال صداگذاری صحنه‌ها');
    const text = normalizePersian(scene.voiceover);
    const res = await runtime.ai.tts.synthesize({ text, language: 'fa', ...(input.voice ? { voice: input.voice } : {}) }, ctx.signal);
    ttsCosts.push(res.costUsd);
    const file = await writeBytes(dir, `vo-${i}`, res.audio, res.mime);
    const durationSec = res.durationSec > 0 ? res.durationSec : await mediaDuration(file, ctx.signal);
    const words: Word[] = res.words?.length
      ? res.words.map((w) => ({ text: w.text, start: w.start, end: Math.min(w.end, durationSec) }))
      : distributeWords(text, 0, durationSec);
    const duration = Math.round(Math.max(scene.durationSec, durationSec + SCENE_TAIL_SEC) * 1000) / 1000;
    const imageAssetId = typeof scene.imageIndex === 'number' ? (imageAssets.get(scene.imageIndex) ?? null) : null;
    planned.push({ scene, start: cursor, duration, audio: { file, durationSec, words, res }, imageAssetId });
    cursor += duration;
  }
  ctx.signal.throwIfAborted();
  const total = Math.round(cursor * 1000) / 1000;

  await ctx.progress(72, 'در حال میکس صدا');
  const voiceWav = await mixAudio(
    planned.map((p) => ({ file: p.audio.file, delaySec: p.start })),
    path.join(dir, 'voiceover.wav'),
    { durationSec: total, signal: ctx.signal },
  );
  const voiceM4a = await toM4a(voiceWav, path.join(dir, 'voiceover.m4a'), ctx.signal);
  await ctx.commit(75, 'در حال ذخیرهٔ صدا');
  const voice = await storeAsset(runtime, {
    owner,
    kind: 'audio',
    source: 'generated',
    file: voiceM4a,
    filename: 'voiceover.m4a',
    mime: 'audio/mp4',
    meta: { generator: 'text_to_video', provider: planned[0]?.audio.res.provider ?? null, voice: input.voice ?? null, jobId: ctx.jobId },
  });

  // Captions from the TTS word timings, shifted onto the timeline.
  const words = planned.flatMap((p) => p.audio.words.map((w) => ({ ...w, start: w.start + p.start, end: w.end + p.start })));
  const segments = groupWordsIntoSegments(words, { maxCharsPerLine: captionLineChars(input.aspect) });

  await ctx.progress(85, 'در حال ساخت پروژه');
  const parts = scriptToTracks(planned);
  const tracks = [
    track('video', parts.media),
    track('motion', parts.scenes),
    track('motion', parts.overlays),
    track('audio', [audioClip({ assetId: voice.id, start: 0, duration: Math.min(total, voice.durationSec ?? total), fadeOut: 0.2 })]),
  ];
  if (script.musicMood) {
    const music = await pickMusic(runtime.db, script.musicMood, { allowPremium: plan.entitlements.premiumTemplates, seed: ctx.jobId });
    if (music) tracks.push(musicTrack(music, total, 0.15));
  }
  let doc: ProjectDoc = withTracks(newDoc(input.aspect, '#101018'), tracks);
  doc = { ...doc, duration: total, captions: withCaptions(undefined, segments, script.captionStyleId) };

  let saved: { projectId: string; versionId: string; doc: ProjectDoc };
  if (project) {
    const v = await updateProjectDoc(runtime.db, owner, project.id, 'ساخت ویدیو از متن', (current) => ({ ...doc, brandKitId: current.brandKitId ?? null }));
    saved = { projectId: project.id, ...v };
  } else {
    saved = await createProject(runtime.db, owner, { title: script.title, doc, label: 'ساخت ویدیو از متن', id: stableUuid(`${ctx.jobId}:project`) });
  }

  let renderJobId: string | undefined;
  if (input.autoRender) {
    const r = await enqueueFollowUpRender(runtime, owner, {
      projectId: saved.projectId,
      versionId: saved.versionId,
      durationSec: effectiveDuration(saved.doc),
      parentJobId: ctx.jobId,
      jobId: stableUuid(`${ctx.jobId}:render`),
    });
    if (r.jobId) renderJobId = r.jobId;
    else ctx.log.info({ skipped: r.skipped }, 'auto render skipped');
  }

  const narration = scriptNarration(script);
  const scriptText = [script.title, narration, script.cta, script.hashtags.join(' ')].filter(Boolean).join('\n\n');
  return {
    output: { projectId: saved.projectId, versionId: saved.versionId, script: scriptText, voiceAssetId: voice.id, ...(renderJobId ? { renderJobId } : {}) },
    tokensCharged: await tokensFor(runtime.db, 'text_to_video', { seconds: total }),
    provider: scripted.provider,
    providerCostUsd: sumUsd(scripted.costUsd, ...ttsCosts),
  };
};
