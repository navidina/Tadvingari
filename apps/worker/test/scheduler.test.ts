import { mkdir, readdir, utimes } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credit, getBalance } from '@tadvingari/billing';
import { and, eq, schema } from '@tadvingari/db';
import { cleanupTempDirs, MAINTENANCE_TASKS, runMaintenanceTask, startScheduler } from '../src/index';
import type { WorkerRuntimeWithBilling } from '../src/runtime';
import { createHarness, createUser, type Harness } from './helpers';

let h: Harness;

function at(now: Date): WorkerRuntimeWithBilling {
  return Object.assign(Object.create(h.runtime) as WorkerRuntimeWithBilling, { now: () => now });
}

beforeAll(async () => {
  h = await createHarness('wsched');
});

afterAll(async () => {
  await h?.close();
});

describe('maintenance tasks', () => {
  it('expires granted tokens after their expiry (billing-maintenance)', async () => {
    const user = await createUser(h);
    const now = new Date();
    await credit(h.tdb.db, { walletId: user.walletId, amount: 7, source: 'grant', expiresAt: new Date(now.getTime() + 60_000), refType: 'test', refId: 'expiring' });
    expect((await getBalance(h.tdb.db, user.walletId, { sweep: false })).balance).toBe(7);
    const res = await runMaintenanceTask(at(new Date(now.getTime() + 120_000)), 'billing-maintenance');
    expect(res.tokensExpired).toBeGreaterThanOrEqual(7);
    expect((await getBalance(h.tdb.db, user.walletId, { sweep: false })).balance).toBe(0);
  });

  it('issues the free monthly gift once per month (monthly-grants)', async () => {
    const user = await createUser(h);
    const first = await runMaintenanceTask(h.runtime, 'monthly-grants');
    expect(first.owners).toBeGreaterThanOrEqual(1);
    expect(first.failures).toBe(0);
    const bal = await getBalance(h.tdb.db, user.walletId, { sweep: false });
    expect(bal.bySource.grant ?? 0).toBeGreaterThan(0);
    const lots = await h.tdb.db.select().from(schema.tokenLots).where(and(eq(schema.tokenLots.walletId, user.walletId), eq(schema.tokenLots.source, 'grant')));
    expect(lots).toHaveLength(1);
    expect(lots[0]!.expiresAt).toBeTruthy();
    await runMaintenanceTask(h.runtime, 'monthly-grants');
    expect((await getBalance(h.tdb.db, user.walletId, { sweep: false })).balance).toBe(bal.balance);
  });

  it('removes only stale temp directories (temp-cleanup)', async () => {
    const root = path.join(h.dir, 'tmp-root');
    const old = new Date(Date.now() - 8 * 3600_000);
    for (const name of ['tadv-render-old', 'tadv-ai-new', 'other-old']) await mkdir(path.join(root, name), { recursive: true });
    await utimes(path.join(root, 'tadv-render-old'), old, old);
    await utimes(path.join(root, 'other-old'), old, old);
    const removed = await cleanupTempDirs(h.runtime, { tempRoots: [{ dir: root, prefix: 'tadv-' }] });
    expect(removed).toBe(1);
    expect((await readdir(root)).sort()).toEqual(['other-old', 'tadv-ai-new']);
  });
});

describe('scheduler', () => {
  it('registers one repeatable job per task and runs them on the maintenance worker', async () => {
    const root = path.join(h.dir, 'sched-root');
    await mkdir(root, { recursive: true });
    const scheduler = await startScheduler(h.runtime, { tempRoots: [{ dir: root, prefix: 'tadv-' }], every: { 'temp-cleanup': 500 } });
    try {
      const schedulers = await scheduler.queue.getJobSchedulers();
      expect(schedulers.map((s) => s.key ?? s.id).sort()).toEqual([...MAINTENANCE_TASKS].sort());
      // Registering again (another worker process) does not duplicate them.
      const again = await startScheduler(h.runtime, { tempRoots: [{ dir: root, prefix: 'tadv-' }] });
      await again.close();
      expect(await scheduler.queue.getJobSchedulersCount()).toBe(MAINTENANCE_TASKS.length);
      const done = new Promise<string>((resolve) => scheduler.worker.on('completed', (job) => resolve(String(job.data.task))));
      expect(MAINTENANCE_TASKS).toContain(await done);
    } finally {
      await scheduler.worker.close();
      await scheduler.queue.obliterate({ force: true }).catch(() => undefined);
      await scheduler.close();
    }
  });
});
