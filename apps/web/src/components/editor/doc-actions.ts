/*
 * Document helpers for the editor panels: library asset → timeline asset, timeline context from
 * the library, and thin wrappers over the pure timeline operations that return Persian errors.
 */
import type { AssetDto, Clip, ProjectDoc } from '@tadvingari/shared';
import { deleteClips, findClip, insertClip, updateClipProps, type ClipPropsPatch, type TimelineAsset, type TimelineContext } from '@/lib/timeline';

export function toTimelineAsset(a: Pick<AssetDto, 'id' | 'kind' | 'filename' | 'durationSec' | 'thumbnailUrl'>): TimelineAsset | null {
  const kind = a.kind === 'logo' ? 'image' : a.kind;
  if (kind !== 'video' && kind !== 'image' && kind !== 'audio') return null;
  return { id: a.id, kind, nameFa: a.filename, duration: a.durationSec, thumbnailUrl: a.thumbnailUrl };
}

export function timelineContext(library: readonly Pick<AssetDto, 'id' | 'durationSec'>[], extra: Readonly<Record<string, number | null | undefined>> = {}): TimelineContext {
  return { mediaDuration: (id) => extra[id] ?? library.find((a) => a.id === id)?.durationSec ?? null };
}

export type DocResult = { ok: true; doc: ProjectDoc; clipId?: string } | { ok: false; messageFa: string };

/** Insert `clip` at its own `start` on the front-most compatible free track (later clips are pushed). */
export function addClip(doc: ProjectDoc, clip: Clip, ctx?: TimelineContext): DocResult {
  const r = insertClip(doc, { clip }, ctx);
  return r.ok ? { ok: true, doc: r.doc, clipId: clip.id } : { ok: false, messageFa: r.error.messageFa };
}

export function patchClip(doc: ProjectDoc, clipId: string, patch: ClipPropsPatch): DocResult {
  const r = updateClipProps(doc, clipId, patch);
  return r.ok ? { ok: true, doc: r.doc, clipId } : { ok: false, messageFa: r.error.messageFa };
}

export function removeClip(doc: ProjectDoc, clipId: string): DocResult {
  const r = deleteClips(doc, { clipIds: [clipId] });
  return r.ok ? { ok: true, doc: r.doc } : { ok: false, messageFa: r.error.messageFa };
}

export function getClip(doc: ProjectDoc, clipId: string | undefined | null): Clip | null {
  if (!clipId) return null;
  return findClip(doc, clipId)?.clip ?? null;
}

/** `<input type=color>` accepts only #rrggbb. */
export function toHex(color: string | null | undefined, fallback: string): string {
  if (!color) return fallback;
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  const rgb = /^rgba?\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(color);
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((v) => Math.min(255, Number(v)).toString(16).padStart(2, '0')).join('')}`;
  return fallback;
}
