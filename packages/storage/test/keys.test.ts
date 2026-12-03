import { describe, expect, it } from 'vitest';
import { assetOriginalKey, assetThumbnailKey, createStorage, isSafeKey, ownerKey, renderOutputKey } from '../src/index';

describe('storage keys', () => {
  it('builds stable keys', () => {
    expect(ownerKey({ userId: 'u1' })).toBe('u-u1');
    expect(ownerKey({ userId: 'u1', teamId: 't1' })).toBe('t-t1');
    expect(assetOriginalKey('u-u1', 'a1', 'My Clip.MOV')).toBe('assets/u-u1/a1/original.mov');
    expect(assetOriginalKey('u-u1', 'a1', 'noext')).toBe('assets/u-u1/a1/original.bin');
    expect(assetThumbnailKey('u-u1', 'a1')).toBe('assets/u-u1/a1/thumb.jpg');
    expect(renderOutputKey('t-t1', 'j1')).toBe('renders/t-t1/j1.mp4');
  });
  it('rejects unsafe keys', () => {
    expect(isSafeKey('assets/u-1/a/original.mp4')).toBe(true);
    for (const k of ['', '/etc/passwd', 'a/../b', 'a//b', 'a\\b', './a']) expect(isSafeKey(k)).toBe(false);
  });
  it('exports createStorage', () => {
    expect(typeof createStorage).toBe('function');
  });
});
