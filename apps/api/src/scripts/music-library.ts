/*
 * Fill the royalty-free library with the product's own synthesized music and SFX (see
 * services/editor/music-synth.ts). Idempotent; run after `pnpm db:seed`:
 *
 *   pnpm --filter @tadvingari/api music:library [--force] [--only nowruz-spring,sfx-pop]
 */
import { parseArgs } from 'node:util';
import { closeDb, createDb } from '@tadvingari/db';
import { envList, loadEnv } from '@tadvingari/shared';
import { createStorage } from '@tadvingari/storage';
import { ensureLibraryAudio } from '../services/editor/music-synth';

const { values } = parseArgs({ options: { force: { type: 'boolean' }, only: { type: 'string' } } });
const env = loadEnv(process.env);
const db = createDb(env.DATABASE_URL, { applicationName: 'tadvingari-music-library' });
try {
  const res = await ensureLibraryAudio(
    { db, storage: createStorage(env), now: () => new Date() },
    { force: values.force ?? false, ...(values.only ? { slugs: envList(values.only) } : {}), log: (m) => console.log(m) },
  );
  console.log(`generated ${res.generated.length}, already present ${res.skipped.length}`);
} finally {
  await closeDb(db);
}
