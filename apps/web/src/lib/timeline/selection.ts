import type { ProjectDoc } from '@tadvingari/shared';

/** Click selection: plain click selects one; additive (Shift/Ctrl) toggles membership. */
export function toggleSelection(selection: readonly string[], clipId: string, additive: boolean): string[] {
  if (!additive) return [clipId];
  return selection.includes(clipId) ? selection.filter((id) => id !== clipId) : [...selection, clipId];
}

/** Every clip on unlocked tracks. */
export function selectAllClips(doc: ProjectDoc): string[] {
  return doc.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id));
}

/** Drop ids that no longer exist (after undo, delete …). Returns the same array when unchanged. */
export function pruneSelection(doc: ProjectDoc, selection: readonly string[]): readonly string[] {
  if (selection.length === 0) return selection;
  const ids = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  const kept = selection.filter((id) => ids.has(id));
  return kept.length === selection.length ? selection : kept;
}

/** Clip ids whose time range intersects [from, to] on the given tracks (marquee selection). */
export function clipsInBox(doc: ProjectDoc, trackIds: ReadonlySet<string>, from: number, to: number): string[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  return doc.tracks
    .filter((t) => trackIds.has(t.id) && !t.locked)
    .flatMap((t) => t.clips.filter((c) => c.start < hi && c.start + c.duration > lo).map((c) => c.id));
}
