import { describe, expect, it } from 'vitest';
import { emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { moveTrack } from '@/lib/timeline';
import { reorderIndicatorY, reorderTargetRow, ROW_HEIGHT, trackIndexForRow } from './layout';

const doc = (): ProjectDoc => ({
  ...emptyProjectDoc('9:16'),
  tracks: (['audio', 'video', 'text'] as const).map((kind, i) => ({ id: `t${i}`, kind, clips: [] })),
});

describe('track reorder geometry', () => {
  it('maps display rows (front-most first) to doc.tracks indexes and back', () => {
    expect([0, 1, 2].map((r) => trackIndexForRow(r, 3))).toEqual([2, 1, 0]);
    for (let i = 0; i < 3; i++) expect(trackIndexForRow(trackIndexForRow(i, 3), 3)).toBe(i);
  });

  it('clamps the target row to the track rows (caption row above, new-track zone below)', () => {
    expect(reorderTargetRow(-1, 3)).toBe(0);
    expect(reorderTargetRow(1, 3)).toBe(1);
    expect(reorderTargetRow(3, 3)).toBe(2);
    expect(reorderTargetRow(99, 3)).toBe(2);
  });

  it('draws the insertion line above the target when moving up, below it when moving down', () => {
    expect(reorderIndicatorY(2, 0)).toBe(0);
    expect(reorderIndicatorY(0, 2)).toBe(3 * ROW_HEIGHT);
    expect(reorderIndicatorY(1, 2)).toBe(3 * ROW_HEIGHT);
  });

  it('dragging the front row to the bottom row moves the track to the back of the stack', () => {
    const d = doc();
    const fromRow = 0; // t2 (text) is front-most
    const toRow = reorderTargetRow(5, d.tracks.length);
    const r = moveTrack(d, d.tracks[trackIndexForRow(fromRow, 3)]!.id, trackIndexForRow(toRow, 3));
    expect(r.ok && r.doc.tracks.map((t) => t.id)).toEqual(['t2', 't0', 't1']);
  });
});
