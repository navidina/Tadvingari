import { loadEnv } from '@tadvingari/shared';
import { closeDb, createDb } from '../client';
import { seedDatabase } from '../seed';

const env = loadEnv(process.env);
const force = process.argv.includes('--force');
const db = createDb(env.DATABASE_URL, { max: 1, applicationName: 'tadvingari-seed' });
try {
  const result = await seedDatabase(db, {
    force,
    adminPhone: env.ADMIN_PHONES.split(',')[0]?.trim() || '09120000000',
    vatPercent: env.VAT_PERCENT,
    pricing: {
      fxRate: env.FX_RATE_RIAL_PER_USD,
      fxBuffer: env.FX_RATE_BUFFER,
      margin: env.TOKEN_MARGIN,
      costUsdPerToken: env.TOKEN_COST_USD,
    },
  });
  console.log(`[db] seed done (admin user ${result.adminUserId}, token price ${result.tokenPriceRial} Rial)${force ? ' [force]' : ''}`);
} finally {
  await closeDb(db);
}
