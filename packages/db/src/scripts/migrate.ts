import { loadEnv } from '@tadvingari/shared';
import { runMigrations } from '../migrate';

const env = loadEnv(process.env);
const safeUrl = env.DATABASE_URL.replace(/:[^:@/]+@/, ':***@');
console.log(`[db] migrating ${safeUrl}`);
await runMigrations(env.DATABASE_URL);
console.log('[db] migrations applied');
