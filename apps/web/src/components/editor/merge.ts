/*
 * Merging a server-side change (an AI job saved a new project version) into a document the
 * user kept editing while the job ran. Each op owns specific fields; everything else stays local.
 */
import type { AiJobType, ProjectDoc, Track } from '@tadvingari/shared';

/** Server tracks/clips the local document does not have yet are appended (by id). */
function mergeAddedTracks(local: readonly Track[], server: readonly Track[]): Track[] {
  const localIds = new Map(local.map((t) => [t.id, t]));
  const out: Track[] = local.map((t) => {
    const s = server.find((x) => x.id === t.id);
    if (!s) return t;
    const have = new Set(t.clips.map((c) => c.id));
    const added = s.clips.filter((c) => !have.has(c.id));
    return added.length ? { ...t, clips: [...t.clips, ...added].sort((a, b) => a.start - b.start) } : t;
  });
  for (const s of server) if (!localIds.has(s.id)) out.push(s);
  return out;
}

export function mergeServerChange(local: ProjectDoc, server: ProjectDoc, op: AiJobType): ProjectDoc {
  switch (op) {
    case 'transcribe':
    case 'translate': {
      const captions = server.captions ? { ...server.captions, ...(local.captions ? { styleId: local.captions.styleId, position: local.captions.position, fontScale: local.captions.fontScale, enabled: local.captions.enabled } : {}) } : local.captions;
      const merged: ProjectDoc = { ...local, duration: Math.max(local.duration, server.duration) };
      if (captions) merged.captions = { ...captions, ...(local.captions?.highlightColor ? { highlightColor: local.captions.highlightColor } : {}) };
      return merged;
    }
    case 'silence_cut':
      return server.cuts ? { ...local, cuts: server.cuts } : local;
    case 'director':
      return server;
    default:
      return { ...local, tracks: mergeAddedTracks(local.tracks, server.tracks), duration: Math.max(local.duration, server.duration) };
  }
}

/** Ops whose job output may carry a new version of the project the job was run on. */
export const PROJECT_MUTATING_OPS: readonly AiJobType[] = ['transcribe', 'silence_cut', 'translate', 'tts', 'dub', 'director'];
