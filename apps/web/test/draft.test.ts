import { describe, expect, it } from 'vitest';
import { emptyProjectDoc } from '@tadvingari/shared';
import { DRAFT_MAX_AGE_MS, draftKey, saveLocalDraft, takeLocalDraft, type DraftStorage } from '@/components/editor/draft';

function storage(): DraftStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

describe('local editor drafts', () => {
  const doc = { ...emptyProjectDoc('9:16'), duration: 4 };

  it('restores a draft made on the current version once', () => {
    const s = storage();
    expect(saveLocalDraft(s, { projectId: 'p1', baseVersionId: 'v1', doc, savedAt: 1000 })).toBe(true);
    const found = takeLocalDraft(s, 'p1', 'v1', 2000);
    expect(found.kind).toBe('restore');
    if (found.kind === 'restore') expect(found.draft.doc.duration).toBe(4);
    expect(takeLocalDraft(s, 'p1', 'v1', 2000).kind).toBe('none');
  });

  it('reports a draft made on an older version as stale and drops old or corrupt drafts', () => {
    const s = storage();
    saveLocalDraft(s, { projectId: 'p1', baseVersionId: 'v1', doc, savedAt: 1000 });
    expect(takeLocalDraft(s, 'p1', 'v2', 2000).kind).toBe('stale');
    saveLocalDraft(s, { projectId: 'p1', baseVersionId: 'v1', doc, savedAt: 1000 });
    expect(takeLocalDraft(s, 'p1', 'v1', 1000 + DRAFT_MAX_AGE_MS + 1).kind).toBe('none');
    s.map.set(draftKey('p1'), '{not json');
    expect(takeLocalDraft(s, 'p1', 'v1').kind).toBe('none');
    s.map.set(draftKey('p1'), JSON.stringify({ projectId: 'p1', baseVersionId: 'v1', doc: { tracks: 'x' }, savedAt: Date.now() }));
    expect(takeLocalDraft(s, 'p1', 'v1').kind).toBe('none');
    expect(s.map.size).toBe(0);
    expect(takeLocalDraft(null, 'p1', 'v1').kind).toBe('none');
  });
});
