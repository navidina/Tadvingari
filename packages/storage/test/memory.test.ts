import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../src/index';

describe('MemoryStorage', () => {
  it('implements the ObjectStorage contract in memory', async () => {
    const s = createMemoryStorage();
    await s.putObject('a/b.txt', 'سلام', { contentType: 'text/plain' });
    await s.putObject('a/c.bin', Readable.from([Buffer.from([1, 2]), Buffer.from([3])]));
    expect(await s.exists('a/b.txt')).toBe(true);
    expect((await s.stat('a/c.bin'))?.sizeBytes).toBe(3);
    const chunks: Buffer[] = [];
    for await (const c of await s.getObjectStream('a/b.txt')) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('سلام');
    const dir = await mkdtemp(path.join(tmpdir(), 'mem-'));
    const out = await s.downloadToFile('a/b.txt', path.join(dir, 'x/y.txt'));
    expect(await readFile(out, 'utf8')).toBe('سلام');
    await rm(dir, { recursive: true, force: true });
    expect((await s.getSignedUploadUrl('a/d', { contentType: 'video/mp4' })).method).toBe('PUT');
    expect(await s.getSignedDownloadUrl('a/b.txt')).toMatch(/^memory:\/\/download\//);
    await s.deleteObject('a/b.txt');
    expect(await s.exists('a/b.txt')).toBe(false);
    expect(await s.stat('a/b.txt')).toBeNull();
    await expect(s.putObject('../x', 'y')).rejects.toThrow(/unsafe/);
    await expect(s.getObjectStream('missing')).rejects.toThrow(/not found/);
  });
});
