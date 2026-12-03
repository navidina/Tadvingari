import { generateDirectorPlan, summarizeTemplateCatalog, type DirectorAssetRef, type DirectorPlan } from '@tadvingari/ai';
import { AppError, type Clip, type ProjectDoc } from '@tadvingari/shared';
import { ALL_TEMPLATES, getTemplate } from '@tadvingari/templates';
import { loadAssets, type AssetRow } from '../lib/assets';
import { ownerPlan, tokensFor } from '../lib/billing';
import { resolveBrandKit } from '../lib/brand';
import type { DbOrTx } from '@tadvingari/db';
import { audioClip, imageClip, motionClip, musicTrack, newDoc, pickMusic, track, videoClip, withTracks } from '../lib/doc';
import { requireUserId, type JobOwner } from '../lib/owner';
import { stableUuid } from '../lib/jobs';
import { createProject, loadProject, loadVersion, updateProjectDoc } from '../lib/projects';
import type { JobProcessor } from '../types';

function assetRef(a: AssetRow): DirectorAssetRef | null {
  if (a.kind !== 'video' && a.kind !== 'image' && a.kind !== 'audio' && a.kind !== 'logo') return null;
  return { id: a.id, kind: a.kind, name: a.filename, ...(a.durationSec ? { durationSec: a.durationSec } : {}) };
}

/**
 * Turn a sanitized director plan into clips. Full-frame scene templates go on a motion track; a
 * scene that names the user's image fills the template's empty image param, a scene that names
 * footage shows the footage full-frame instead of the (opaque) scene. Motion overlays sit on a top
 * track with any named footage/image underneath. Audio assets play from the scene start.
 */
export function planToTracks(plan: DirectorPlan, assets: ReadonlyMap<string, AssetRow>): { media: Clip[]; scenes: Clip[]; overlays: Clip[]; audio: Clip[] } {
  const media: Clip[] = [];
  const scenes: Clip[] = [];
  const overlays: Clip[] = [];
  const audio: Clip[] = [];
  for (const s of plan.scenes) {
    const def = getTemplate(s.templateId);
    if (!def) continue;
    const asset = s.assetId ? assets.get(s.assetId) : undefined;
    const transitionIn = s.transitionIn ?? null;
    const params = { ...s.params };
    if (asset?.kind === 'audio') {
      audio.push(audioClip({ assetId: asset.id, start: s.start, duration: Math.min(s.duration, asset.durationSec ?? s.duration), fadeOut: 0.3 }));
    } else if (asset?.kind === 'video') {
      const duration = Math.min(s.duration, asset.durationSec ?? s.duration);
      media.push(videoClip({ assetId: asset.id, start: s.start, duration, volume: 0.6, transitionIn }));
      if (def.meta.kind === 'scene') continue;
    } else if (asset && (asset.kind === 'image' || asset.kind === 'logo')) {
      const slot = def.meta.params.find((p) => p.type === 'image' && !params[p.key]);
      if (def.meta.kind === 'scene' && slot) params[slot.key] = asset.id;
      else media.push(imageClip({ assetId: asset.id, start: s.start, duration: s.duration, transitionIn, fit: asset.kind === 'logo' ? 'contain' : 'cover' }));
    }
    const clip = motionClip({ templateId: s.templateId, start: s.start, duration: s.duration, params, transitionIn });
    (def.meta.kind === 'scene' ? scenes : overlays).push(clip);
  }
  return { media, scenes, overlays, audio };
}

/** Build a full document from a sanitized plan (z-order: footage, scenes, overlays; then audio, music). */
export async function planToDoc(
  db: DbOrTx,
  plan: DirectorPlan,
  opts: { aspect: ProjectDoc['aspect']; durationSec: number; assets: ReadonlyMap<string, AssetRow>; allowPremiumMusic: boolean; brandKitId?: string | null; seed: string },
): Promise<ProjectDoc> {
  const parts = planToTracks(plan, opts.assets);
  const tracks = [track('video', parts.media), track('motion', parts.scenes), track('motion', parts.overlays), track('audio', parts.audio)];
  if (plan.musicMood) {
    const music = await pickMusic(db, plan.musicMood, { allowPremium: opts.allowPremiumMusic, seed: opts.seed });
    if (music) tracks.push(musicTrack(music, opts.durationSec, parts.audio.length ? 0.15 : 0.35));
  }
  const doc = withTracks(newDoc(opts.aspect, /^#[0-9a-f]{3,8}$/i.test(plan.background) ? plan.background : '#000000'), tracks);
  return { ...doc, duration: opts.durationSec, ...(opts.brandKitId ? { brandKitId: opts.brandKitId } : {}) };
}

/**
 * `director` job ("Smart Director"): the LLM composes a video from the template catalog (only
 * templates the plan allows, the user's assets by id, brand colors), the plan is validated with
 * zod and sanitized (unknown templates/assets dropped, timings clamped), turned into a ProjectDoc
 * and saved as a new project (or a new version of `projectId`).
 */
export const processDirector: JobProcessor<'director'> = async (ctx) => {
  const { input, runtime } = ctx;
  const userId = requireUserId(ctx.payload);
  const owner: JobOwner & { userId: string } = { userId, teamId: ctx.payload.teamId ?? null };
  const project = input.projectId ? await loadProject(runtime.db, owner, input.projectId) : null;
  const assets = await loadAssets(runtime.db, owner, input.assetIds);
  const plan = await ownerPlan(runtime.db, owner, runtime.now());

  let brandKitId: string | null = null;
  if (project) brandKitId = (await loadVersion(runtime.db, project)).doc.brandKitId ?? null;
  const brand = await resolveBrandKit(runtime.db, owner, brandKitId);

  const catalog = summarizeTemplateCatalog(
    ALL_TEMPLATES.map((t) => t.meta),
    { aspect: input.aspect, allowPremium: plan.entitlements.premiumTemplates },
  );
  if (!catalog.some((c) => c.kind !== 'caption')) throw new AppError('INTERNAL', { messageFa: 'قالبی برای این نسبت تصویر پیدا نشد.' });
  await ctx.progress(10, 'کارگردان هوشمند در حال طراحی ویدیو است');
  const refs = [...assets.values()].map(assetRef).filter((r): r is DirectorAssetRef => r !== null);
  const res = await generateDirectorPlan(
    runtime.ai.llm,
    {
      brief: input.prompt,
      aspect: input.aspect,
      targetDurationSec: input.targetDurationSec,
      catalog,
      assets: refs,
      ...(brand ? { brand: { name: brand.kit.name, colors: brand.brand.colors } } : {}),
    },
    ctx.signal,
  );
  if (res.warnings.length) ctx.log.info({ warnings: res.warnings }, 'director plan sanitized');

  await ctx.commit(70, 'در حال ساخت پروژه');
  const doc = await planToDoc(runtime.db, res.plan, {
    aspect: input.aspect,
    durationSec: res.durationSec,
    assets,
    allowPremiumMusic: plan.entitlements.premiumTemplates,
    brandKitId: brand ? brand.kit.id : null,
    seed: ctx.jobId,
  });

  let saved: { projectId: string; versionId: string; doc: ProjectDoc };
  if (project) {
    const v = await updateProjectDoc(runtime.db, owner, project.id, 'کارگردان هوشمند', (current) => ({
      ...doc,
      captions: current.captions,
      brandKitId: current.brandKitId ?? doc.brandKitId ?? null,
    }));
    saved = { projectId: project.id, ...v };
  } else {
    saved = await createProject(runtime.db, owner, { title: res.plan.title, doc, label: 'کارگردان هوشمند', id: stableUuid(`${ctx.jobId}:project`) });
  }

  return {
    output: { projectId: saved.projectId, versionId: saved.versionId, doc: saved.doc },
    tokensCharged: await tokensFor(runtime.db, 'director'),
    provider: res.provider,
    providerCostUsd: res.costUsd,
  };
};
