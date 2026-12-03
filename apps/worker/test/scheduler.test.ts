import { mkdir, readdir, utimes } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { credit, getBalance, reserve } from '@tadvingari/billing';
import { enqueueJob, getQueue, type JobPayload } from '@tadvingari/queue';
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

  it('anonymizes accounts whose deletion grace period ended (account-deletions)', async () => {
    const now = new Date();
    const due = await createUser(h);
    const recent = await createUser(h);
    await h.tdb.db.update(schema.users).set({ deletionRequestedAt: new Date(now.getTime() - 15 * 86_400_000) }).where(eq(schema.users.id, due.id));
    await h.tdb.db.update(schema.users).set({ deletionRequestedAt: new Date(now.getTime() - 2 * 86_400_000) }).where(eq(schema.users.id, recent.id));
    const res = await runMaintenanceTask(at(now), 'account-deletions');
    expect(res.anonymized).toBe(1);
    const status = async (id: string) => (await h.tdb.db.select({ status: schema.users.status }).from(schema.users).where(eq(schema.users.id, id)))[0]!.status;
    expect(await status(due.id)).toBe('deleted');
    expect(await status(recent.id)).toBe('active');
    expect((await runMaintenanceTask(at(now), 'account-deletions')).anonymized).toBe(0);
  });

  it('approves affiliate commissions after the hold period (affiliate-commissions)', async () => {
    const now = new Date();
    const affUser = await createUser(h);
    const buyer = await createUser(h);
    const [aff] = await h.tdb.db.insert(schema.affiliates).values({ userId: affUser.id, displayName: 'همکار', code: `AFF${Date.now()}` }).returning();
    const commission = async (ageDays: number) => {
      const [p] = await h.tdb.db.insert(schema.payments).values({ userId: buyer.id, purpose: 'token_package', gateway: 'mock', amountRial: 1_000_000, status: 'paid' }).returning();
      const [c] = await h.tdb.db
        .insert(schema.affiliateCommissions)
        .values({ affiliateId: aff!.id, paymentId: p!.id, amountRial: 200_000, createdAt: new Date(now.getTime() - ageDays * 86_400_000) })
        .returning();
      return c!.id;
    };
    const old = await commission(15);
    const fresh = await commission(3);
    const res = await runMaintenanceTask(at(now), 'affiliate-commissions');
    expect(res.approved).toBe(1);
    const statusOf = async (id: string) => (await h.tdb.db.select().from(schema.affiliateCommissions).where(eq(schema.affiliateCommissions.id, id)))[0]!.status;
    expect(await statusOf(old)).toBe('approved');
    expect(await statusOf(fresh)).toBe('pending');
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

describe('lost work', () => {
  it('fails jobs whose BullMQ job is gone and releases their tokens (stuck-jobs)', async () => {
    const user = await createUser(h, { tokens: 20 });
    const old = new Date(Date.now() - 3600_000);
    const lostId = randomUUID();
    const r = await reserve(h.tdb.db, { walletId: user.walletId, amount: 5, op: 'tts', jobId: lostId, userId: user.id });
    await h.tdb.db.insert(schema.jobs).values({ id: lostId, type: 'tts', queue: 'ai', status: 'running', userId: user.id, walletId: user.walletId, input: { text: 'سلام' }, reservationId: r.id, tokensReserved: 5, updatedAt: old });
    // Still waiting in BullMQ: left alone.
    const waitingId = randomUUID();
    const payload: JobPayload<'tts'> = { jobId: waitingId, type: 'tts', input: { text: 'سلام' } as never, userId: user.id, teamId: null, projectId: null, walletId: null, reservationId: null, requestedAt: old.toISOString() };
    await h.tdb.db.insert(schema.jobs).values({ id: waitingId, type: 'tts', queue: 'ai', status: 'queued', userId: user.id, input: { text: 'سلام' }, updatedAt: old });
    await enqueueJob(h.redis, payload, { prefix: h.prefix });
    // Recent rows are not touched either.
    const freshId = randomUUID();
    await h.tdb.db.insert(schema.jobs).values({ id: freshId, type: 'tts', queue: 'ai', status: 'running', userId: user.id, input: { text: 'سلام' } });

    const res = await runMaintenanceTask(h.runtime, 'stuck-jobs');
    expect(res.failed).toBe(1);
    const status = async (id: string) => (await h.tdb.db.select({ status: schema.jobs.status }).from(schema.jobs).where(eq(schema.jobs.id, id)))[0]!.status;
    expect(await status(lostId)).toBe('failed');
    expect(await status(waitingId)).toBe('queued');
    expect(await status(freshId)).toBe('running');
    const [rr] = await h.tdb.db.select().from(schema.tokenReservations).where(eq(schema.tokenReservations.id, r.id));
    expect(rr!.status).toBe('released');
    expect((await getBalance(h.tdb.db, user.walletId, { sweep: false })).reserved).toBe(0);
    await getQueue('ai', h.redis, { prefix: h.prefix }).obliterate({ force: true });
  });

  it('fails uploads that were never completed and deletes the staged bytes (stale-uploads)', async () => {
    const user = await createUser(h);
    const old = new Date(Date.now() - 2 * 86_400_000);
    const staged = `uploads/${user.id}/abandoned/${randomUUID()}`;
    await h.storage.putObject(staged, Buffer.from('partial upload'));
    const [a] = await h.tdb.db
      .insert(schema.assets)
      .values({ ownerType: 'user', userId: user.id, kind: 'video', status: 'pending', source: 'upload', storageKey: `assets/${randomUUID()}.mp4`, filename: 'x.mp4', mime: 'video/mp4', sizeBytes: 0, meta: { uploadKey: staged }, updatedAt: old })
      .returning();
    const res = await runMaintenanceTask(h.runtime, 'stale-uploads');
    expect(res.failed).toBeGreaterThanOrEqual(1);
    const [after] = await h.tdb.db.select().from(schema.assets).where(eq(schema.assets.id, a!.id));
    expect(after!.status).toBe('failed');
    expect(await h.storage.exists(staged)).toBe(false);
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
