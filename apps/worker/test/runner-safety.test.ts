import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getRenderQuota, holdRenderQuota } from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { AppError } from '@tadvingari/shared';
import { onQueueJobFailed, processors, renderTimeoutMs, runJob, shutdownWorkers, type ProcessorRegistry } from '../src/index';
import { balanceOf, createHarness, createJob, createUser, fakeJob, reservationRow, type Harness, type TestUser } from './helpers';

/*
 * Billing safety of the job runner: commit point (no cancel-refund once outputs are stored),
 * settle retries / re-delivered finished jobs (never a refund for a delivered result), jobs
 * BullMQ gave up on outside the runner (stalled), and the render-quota hold.
 */

let h: Harness;
let user: TestUser;

beforeAll(async () => {
  h = await createHarness('wsafety');
  user = await createUser(h, { tokens: 100 });
});

afterAll(async () => {
  await h?.close();
});

async function jobRow(id: string) {
  const [row] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, id));
  return row!;
}

const registry = (over: Partial<ProcessorRegistry>): ProcessorRegistry => ({ ...processors, ...over }) as ProcessorRegistry;

describe('commit point', () => {
  it('marks the job finalizing at commit; a cancel that landed before the commit stops the job before any output', async () => {
    let sawFinalizing: unknown;
    const job = await createJob(h, user, 'tts', { text: 'سلام' }, { reserved: 3 });
    const ok = await runJob(
      h.runtime,
      fakeJob(job.payload),
      registry({
        tts: async (ctx) => {
          await ctx.commit(50, 'ذخیره');
          sawFinalizing = ((await jobRow(ctx.jobId)).input as Record<string, unknown>).finalizing;
          return { output: { assetId: 'x', durationSec: 1 }, tokensCharged: 3 };
        },
      }),
    );
    expect(ok).toBe('succeeded');
    expect(sawFinalizing).toBe(true);
    expect((await reservationRow(h, job.reservationId!)).status).toBe('settled');

    let stored = false;
    const canceled = await createJob(h, user, 'tts', { text: 'سلام' }, { reserved: 3 });
    const outcome = await runJob(
      h.runtime,
      fakeJob(canceled.payload),
      registry({
        tts: async (ctx) => {
          // The user canceled while the provider call ran (before the commit point).
          await h.tdb.db.update(schema.jobs).set({ status: 'canceled' }).where(eq(schema.jobs.id, ctx.jobId));
          await ctx.commit(50);
          stored = true;
          return { output: { assetId: 'x', durationSec: 1 }, tokensCharged: 3 };
        },
      }),
    );
    expect(outcome).toBe('canceled');
    expect(stored).toBe(false);
    expect((await reservationRow(h, canceled.reservationId!)).status).toBe('released');
  });
});

describe('settle never turns into a refund', () => {
  it('retries a transient settle failure', async () => {
    const job = await createJob(h, user, 'tts', { text: 'سلام' }, { reserved: 4 });
    const real = h.runtime.billing.settle;
    let calls = 0;
    h.runtime.billing.settle = async (...args) => {
      calls += 1;
      if (calls === 1) throw new Error('connection terminated unexpectedly');
      return real(...args);
    };
    try {
      const outcome = await runJob(h.runtime, fakeJob(job.payload), registry({ tts: async () => ({ output: { assetId: 'a', durationSec: 1 }, tokensCharged: 4 }) }));
      expect(outcome).toBe('succeeded');
    } finally {
      h.runtime.billing.settle = real;
    }
    expect(calls).toBe(2);
    expect((await reservationRow(h, job.reservationId!)).status).toBe('settled');
  });

  it('a job re-delivered after it succeeded settles its recorded charge', async () => {
    const job = await createJob(h, user, 'tts', { text: 'سلام' }, { reserved: 4 });
    const before = await balanceOf(h, user.walletId);
    // Crash between markSucceeded and settle: the row is done, the reservation still active.
    await h.tdb.db.update(schema.jobs).set({ status: 'succeeded', tokensCharged: 3, output: { assetId: 'a' } }).where(eq(schema.jobs.id, job.payload.jobId));
    const outcome = await runJob(h.runtime, fakeJob(job.payload, 3, 1), registry({ tts: async () => { throw new Error('must not run'); } }));
    expect(outcome).toBe('skipped');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('settled');
    const after = await balanceOf(h, user.walletId);
    expect(after.balance).toBe(before.balance - 3);
    expect(after.reserved).toBe(before.reserved - 4);
  });
});

describe('jobs BullMQ gave up on', () => {
  it('a job that stalled past the limit is failed and its reservation released', async () => {
    const job = await createJob(h, user, 'tts', { text: 'سلام' }, { reserved: 2 });
    await h.tdb.db.update(schema.jobs).set({ status: 'running' }).where(eq(schema.jobs.id, job.payload.jobId));
    const err = new Error('job stalled more than allowable limit');
    expect(await onQueueJobFailed(h.runtime, fakeJob(job.payload, 3, 1), err)).toBe(true);
    const row = await jobRow(job.payload.jobId);
    expect(row.status).toBe('failed');
    expect(row.finishedAt).toBeInstanceOf(Date);
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    // Idempotent; and a job runJob already finished is left alone.
    expect(await onQueueJobFailed(h.runtime, fakeJob(job.payload, 3, 1), err)).toBe(false);
    // A non-final failure (retries left) is not touched.
    const retry = await createJob(h, user, 'tts', { text: 'سلام' }, { reserved: 2 });
    expect(await onQueueJobFailed(h.runtime, fakeJob(retry.payload, 3, 1), new AppError('SERVICE_UNAVAILABLE'))).toBe(false);
    expect((await jobRow(retry.payload.jobId)).status).toBe('queued');
  });
});

describe('render quota hold', () => {
  it('is refunded when the render fails for good', async () => {
    const u = await createUser(h);
    const hold = await holdRenderQuota(h.tdb.db, { userId: u.id, seconds: 30 });
    expect((await getRenderQuota(h.tdb.db, u.id)).usedSec).toBe(30);
    const job = await createJob(h, u, 'render', { projectId: '00000000-0000-4000-8000-000000000000', quality: '720p', watermark: true, renderQuota: hold }, { reserved: 0 });
    const outcome = await runJob(h.runtime, fakeJob(job.payload), registry({ render: async () => { throw new AppError('VALIDATION_ERROR'); } })).catch(() => 'threw');
    expect(outcome).toBe('threw');
    expect((await jobRow(job.payload.jobId)).status).toBe('failed');
    expect((await getRenderQuota(h.tdb.db, u.id)).usedSec).toBe(0);
  });
});

describe('render timeout', () => {
  it('scales with the output length and quality instead of a fixed limit', () => {
    const env = { RENDER_TIMEOUT_SEC: 30 * 60 };
    // Short renders keep the configured floor.
    expect(renderTimeoutMs(env, 30, '720p')).toBe(30 * 60 * 1000);
    // A 60-minute 1080p export can never finish inside 30 minutes of headless capture.
    expect(renderTimeoutMs(env, 3600, '1080p')).toBeGreaterThan(3600 * 1000 * 4);
    expect(renderTimeoutMs(env, 3600, '1080p')).toBeGreaterThan(renderTimeoutMs(env, 3600, '720p'));
  });
});

describe('worker shutdown', () => {
  it('gives running jobs their grace period at once, not after a long maintenance task', async () => {
    const t0 = Date.now();
    let jobsCloseAt = -1;
    let schedulerTimeout: number | undefined;
    await shutdownWorkers(
      {
        // A monthly-grants run over every user is still in progress.
        scheduler: { close: async (o) => { schedulerTimeout = o?.timeoutMs; await new Promise((r) => setTimeout(r, 800)); } },
        running: { close: async () => { jobsCloseAt = Date.now() - t0; } },
        log: { warn: () => undefined },
      },
      { graceMs: 30_000, schedulerTimeoutMs: 10_000 },
    );
    expect(jobsCloseAt).toBeGreaterThanOrEqual(0);
    expect(jobsCloseAt).toBeLessThan(200);
    expect(schedulerTimeout).toBe(10_000);
  });
});
