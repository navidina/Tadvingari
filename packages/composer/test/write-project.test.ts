import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileProjectForRender, projectHash, writeProject } from '../src/node';
import { fullDoc } from './fixtures';

describe('writeProject', () => {
  let dir: string;
  let media: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'tadv-write-'));
    media = join(dir, 'video.mp4');
    writeFileSync(media, 'fake-video');
    writeFileSync(join(dir, 'photo.jpg'), 'fake-jpg');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function project() {
    return compileProjectForRender(fullDoc(), {
      quality: '720p',
      watermark: true,
      resolveAsset: (id) =>
        id === 'asset-music'
          ? { kind: 'url', url: 'https://storage.example.ir/music.mp3', mime: 'audio/mpeg' }
          : { kind: 'file', path: id === 'asset-image' ? join(dir, 'photo.jpg') : media, mime: id === 'asset-image' ? 'image/jpeg' : 'video/mp4' },
    });
  }

  it('writes html, copies static files, links media and downloads url files', async () => {
    const out = join(dir, 'proj');
    const fetched: string[] = [];
    const index = await writeProject(project(), out, {
      fetch: (async (url: string) => {
        fetched.push(url);
        return new Response('ID3-fake-mp3', { status: 200 });
      }) as unknown as typeof fetch,
    });
    expect(index).toBe(join(out, 'index.html'));
    expect(readFileSync(index, 'utf8')).toContain('data-composition-id="tadvingari"');
    expect(lstatSync(join(out, 'assets/a1.mp4')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(out, 'assets/a1.mp4'), 'utf8')).toBe('fake-video');
    expect(lstatSync(join(out, 'gsap.min.js')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(out, 'gsap.min.js'), 'utf8')).toContain('GreenSock');
    expect(existsSync(join(out, 'fonts/Vazirmatn-Bold.woff2'))).toBe(true);
    expect(fetched).toEqual(['https://storage.example.ir/music.mp3']);
    expect(readFileSync(join(out, 'assets/a3.mp3'), 'utf8')).toBe('ID3-fake-mp3');
  });

  it('copies media when asked and fails on missing sources or failed downloads', async () => {
    const p = project();
    const out = join(dir, 'copy');
    await writeProject(p, out, { media: 'copy', fetch: (async () => new Response('x')) as unknown as typeof fetch });
    expect(lstatSync(join(out, 'assets/a1.mp4')).isSymbolicLink()).toBe(false);
    await expect(writeProject(p, join(dir, 'bad'), { fetch: (async () => new Response('no', { status: 404 })) as unknown as typeof fetch })).rejects.toThrow(/download failed \(404\)/);
    const missing = { ...p, files: { ...p.files, 'assets/a1.mp4': { copyFrom: join(dir, 'nope.mp4') } } };
    await expect(writeProject(missing, join(dir, 'missing'), { fetch: (async () => new Response('x')) as unknown as typeof fetch })).rejects.toThrow(/ENOENT/);
  });

  it('refuses paths that escape the project directory', async () => {
    const p = project();
    await expect(writeProject({ ...p, files: { '../evil.txt': 'x' } }, join(dir, 'esc'))).rejects.toThrow(/unsafe project path/);
    await expect(writeProject({ ...p, files: { '/etc/evil': 'x' } }, join(dir, 'esc2'))).rejects.toThrow(/unsafe project path/);
  });

  it('hashes the compiled html deterministically', () => {
    expect(projectHash(project())).toBe(projectHash(project()));
    expect(projectHash(project())).toMatch(/^[0-9a-f]{16}$/);
  });
});
