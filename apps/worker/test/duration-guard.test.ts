import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { balanceOf, createHarness, createJob, createUser, makeVideo, reservationRow, run, uploadAsset, type Harness, type TestUser } from './helpers';

/*
 * Under-declared media length: the API reserves from the stored asset duration (the container
 * header). A file whose mvhd/mdhd claim 1 s but that holds minutes of audio must not get minutes
 * of STT / translation / TTS for the price of one: the worker measures the real length and
 * refuses (nothing charged) before any paid provider call.
 */

let h: Harness;
let user: TestUser;
let forged: string;
const REAL_SEC = 150;

function forgeHeader(src: string, dest: string): void {
  const data = Buffer.from(readFileSync(src));
  for (const tag of ['mvhd', 'mdhd']) {
    for (let i = data.indexOf(tag); i >= 0; i = data.indexOf(tag, i + 4)) {
      const base = i + 8;
      if (data[i + 4] === 0) data.writeUInt32BE(data.readUInt32BE(base + 8), base + 12);
      else data.writeBigUInt64BE(BigInt(data.readUInt32BE(base + 16)), base + 20);
    }
  }
  writeFileSync(dest, data);
}

beforeAll(async () => {
  h = await createHarness('wdur');
  user = await createUser(h, { tokens: 100 });
  const real = await makeVideo(h, 'long-talk', REAL_SEC, [], { width: 160, height: 90 });
  forged = path.join(h.dir, 'forged.mp4');
  forgeHeader(real, forged);
}, 120_000);

afterAll(async () => {
  await h?.close();
});

describe('under-declared duration', () => {
  for (const type of ['transcribe', 'dub'] as const) {
    it(`${type}: a forged 1 s header over ${REAL_SEC} s of audio is refused before provider spend`, async () => {
      const asset = await uploadAsset(h, user, forged, 'video', 'video/mp4');
      expect(asset.durationSec ?? 0).toBeLessThan(2);
      const before = await balanceOf(h, user.walletId);
      const input = type === 'transcribe' ? { assetId: asset.id, language: 'fa' } : { assetId: asset.id, sourceLanguage: 'fa', targetLanguage: 'en' };
      const job = await createJob(h, user, type, input, { estimate: { seconds: asset.durationSec ?? 1 } });
      const res = await run(h, job.payload);
      expect(res.row.status).toBe('failed');
      expect(res.row.error).toMatchObject({ code: 'UNSUPPORTED_MEDIA', details: { reason: 'duration_mismatch' } });
      expect(res.row.providerCostUsd ?? 0).toBe(0);
      expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
      expect((await balanceOf(h, user.walletId)).available).toBe(before.available);
    });
  }
});
