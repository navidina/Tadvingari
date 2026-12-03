import { credit, debit, getBalance, getOrCreateWallet, type WalletOwner } from '@tadvingari/billing';
import { and, asc, desc, eq, gte, ilike, isNull, lt, or, schema, sql, type DbOrTx, type SQL } from '@tadvingari/db';
import { AppError, normalizeIranMobile, toEnglishDigits } from '@tadvingari/shared';
import { writeAudit } from './audit';

/*
 * Admin console helpers: user search, manual token adjustments (ledger type 'adjust' + audit log),
 * and the job queue overview.
 */

export interface AdjustTokensInput {
  owner: WalletOwner;
  /** Signed: > 0 credits, < 0 debits. */
  amount: number;
  reason: string;
  adminId: string;
  expiresInDays?: number | null;
  idempotencyKey?: string;
  ip?: string | null;
  now: Date;
}

export async function adjustTokens(db: DbOrTx, input: AdjustTokensInput) {
  if (!Number.isInteger(input.amount) || input.amount === 0) throw new AppError('VALIDATION_ERROR', { messageFa: 'مقدار باید عدد صحیح غیرصفر باشد.' });
  const wallet = await getOrCreateWallet(db, input.owner);
  const descriptionFa = `اصلاح دستی: ${input.reason}`;
  const meta = { reason: input.reason, adminId: input.adminId };
  const idempotencyKey = input.idempotencyKey ? `admin-adjust:${input.idempotencyKey}` : undefined;
  let transactionId: string;
  let duplicate: boolean;
  if (input.amount > 0) {
    const r = await credit(db, {
      walletId: wallet.id,
      amount: input.amount,
      source: 'adjust',
      txType: 'adjust',
      expiresAt: input.expiresInDays ? new Date(input.now.getTime() + input.expiresInDays * 86_400_000) : null,
      refType: 'admin_adjust',
      descriptionFa,
      createdById: input.adminId,
      meta,
      idempotencyKey,
      now: input.now,
    });
    transactionId = r.transactionId;
    duplicate = r.duplicate;
  } else {
    const r = await debit(db, {
      walletId: wallet.id,
      amount: -input.amount,
      txType: 'adjust',
      refType: 'admin_adjust',
      descriptionFa,
      createdById: input.adminId,
      meta,
      idempotencyKey,
      now: input.now,
    });
    transactionId = r.transactionId;
    duplicate = r.duplicate;
  }
  if (!duplicate) {
    await writeAudit(db, {
      actorType: 'admin',
      actorId: input.adminId,
      action: 'wallet.adjust',
      targetType: input.owner.type === 'user' ? 'user' : 'team',
      targetId: input.owner.type === 'user' ? input.owner.userId : input.owner.teamId,
      meta: { walletId: wallet.id, amount: input.amount, reason: input.reason, transactionId },
      ip: input.ip ?? null,
    });
  }
  const balance = await getBalance(db, wallet.id, { now: input.now });
  return { walletId: wallet.id, transactionId, duplicate, balance: balance.balance, available: balance.available };
}

export interface UserSearchFilter {
  q?: string;
  status?: 'active' | 'suspended' | 'deleted';
  role?: 'user' | 'admin';
  plan?: 'free' | 'pro' | 'business';
  limit: number;
  before?: Date;
}

export async function searchUsers(db: DbOrTx, f: UserSearchFilter) {
  const u = schema.users;
  const conds: (SQL | undefined)[] = [
    f.status ? eq(u.status, f.status) : undefined,
    f.role ? eq(u.role, f.role) : undefined,
    f.plan ? eq(u.plan, f.plan) : undefined,
    f.before ? lt(u.createdAt, f.before) : undefined,
  ];
  if (f.q) {
    const q = toEnglishDigits(f.q.trim());
    const phone = normalizeIranMobile(q);
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conds.push(
      or(
        phone ? eq(u.phone, phone) : ilike(u.phone, like),
        ilike(u.name, like),
        ilike(u.email, like),
        /^[0-9a-f-]{36}$/i.test(q) ? eq(u.id, q) : undefined,
        eq(u.referralCode, q.toUpperCase()),
      ),
    );
  }
  const rows = await db
    .select({
      user: u,
      balance: schema.wallets.balance,
      reserved: schema.wallets.reserved,
    })
    .from(u)
    .leftJoin(schema.wallets, eq(schema.wallets.userId, u.id))
    .where(and(...conds))
    .orderBy(desc(u.createdAt))
    .limit(f.limit);
  return rows.map(({ user, balance, reserved }) => ({
    id: user.id,
    phone: user.phone,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    plan: user.plan,
    referralCode: user.referralCode,
    tokens: balance === null ? null : { balance, reserved: reserved ?? 0 },
    deletionRequestedAt: user.deletionRequestedAt?.toISOString() ?? null,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  }));
}

export async function jobsOverview(db: DbOrTx, now: Date, hours: number) {
  const from = new Date(now.getTime() - hours * 3600_000);
  const j = schema.jobs;
  const byTypeStatus = await db
    .select({
      type: j.type,
      queued: sql<number>`count(*) FILTER (WHERE ${j.status} = 'queued')::int`,
      running: sql<number>`count(*) FILTER (WHERE ${j.status} = 'running')::int`,
      awaitingConfirmation: sql<number>`count(*) FILTER (WHERE ${j.status} = 'awaiting_confirmation')::int`,
      succeeded: sql<number>`count(*) FILTER (WHERE ${j.status} = 'succeeded')::int`,
      failed: sql<number>`count(*) FILTER (WHERE ${j.status} = 'failed')::int`,
      canceled: sql<number>`count(*) FILTER (WHERE ${j.status} = 'canceled')::int`,
      avgDurationSec: sql<number | null>`avg(extract(epoch FROM (${j.finishedAt} - ${j.startedAt}))) FILTER (WHERE ${j.status} = 'succeeded')::float8`,
      avgWaitSec: sql<number | null>`avg(extract(epoch FROM (${j.startedAt} - ${j.createdAt}))) FILTER (WHERE ${j.startedAt} IS NOT NULL)::float8`,
      tokensCharged: sql<number>`coalesce(sum(${j.tokensCharged}), 0)::int`,
      providerCostUsd: sql<number>`coalesce(sum(${j.providerCostUsd}), 0)::float8`,
    })
    .from(j)
    .where(gte(j.createdAt, from))
    .groupBy(j.type)
    .orderBy(asc(j.type));
  // Backlog is "now", not windowed.
  const [backlog] = await db
    .select({
      queued: sql<number>`count(*) FILTER (WHERE ${j.status} = 'queued')::int`,
      running: sql<number>`count(*) FILTER (WHERE ${j.status} = 'running')::int`,
      oldestQueuedAt: sql<Date | null>`min(${j.createdAt}) FILTER (WHERE ${j.status} = 'queued')`,
    })
    .from(j)
    .where(sql`${j.status} IN ('queued', 'running')`);
  const recentFailures = await db
    .select({ id: j.id, type: j.type, error: j.error, userId: j.userId, teamId: j.teamId, attempts: j.attempts, finishedAt: j.finishedAt })
    .from(j)
    .where(and(eq(j.status, 'failed'), gte(j.createdAt, from)))
    .orderBy(desc(j.finishedAt))
    .limit(20);
  const totals = byTypeStatus.reduce(
    (acc, r) => {
      acc.succeeded += r.succeeded;
      acc.failed += r.failed;
      return acc;
    },
    { succeeded: 0, failed: 0 },
  );
  const oldest = backlog?.oldestQueuedAt ? new Date(backlog.oldestQueuedAt) : null;
  return {
    windowHours: hours,
    from: from.toISOString(),
    to: now.toISOString(),
    byType: byTypeStatus.map((r) => ({
      ...r,
      avgDurationSec: r.avgDurationSec === null ? null : Math.round(r.avgDurationSec * 10) / 10,
      avgWaitSec: r.avgWaitSec === null ? null : Math.round(r.avgWaitSec * 10) / 10,
      failureRate: r.succeeded + r.failed > 0 ? Math.round((r.failed / (r.succeeded + r.failed)) * 1000) / 1000 : null,
    })),
    failureRate: totals.succeeded + totals.failed > 0 ? Math.round((totals.failed / (totals.succeeded + totals.failed)) * 1000) / 1000 : null,
    backlog: {
      queued: backlog?.queued ?? 0,
      running: backlog?.running ?? 0,
      oldestQueuedAt: oldest?.toISOString() ?? null,
      oldestQueuedAgeSec: oldest ? Math.max(0, Math.round((now.getTime() - oldest.getTime()) / 1000)) : null,
    },
    recentFailures: recentFailures.map((r) => ({ ...r, finishedAt: r.finishedAt?.toISOString() ?? null })),
  };
}

export async function userDetail(db: DbOrTx, userId: string, now: Date) {
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  if (!user) throw new AppError('NOT_FOUND', { messageFa: 'کاربر پیدا نشد.' });
  const wallet = await getOrCreateWallet(db, { type: 'user', userId });
  const balance = await getBalance(db, wallet.id, { now });
  const teams = await db
    .select({ id: schema.teams.id, name: schema.teams.name, role: schema.teamMembers.role, plan: schema.teams.plan })
    .from(schema.teamMembers)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
    .where(and(eq(schema.teamMembers.userId, userId), isNull(schema.teams.deletedAt)));
  const [payments] = await db
    .select({ count: sql<number>`count(*) FILTER (WHERE ${schema.payments.status} = 'paid')::int`, totalRial: sql<number>`coalesce(sum(${schema.payments.amountRial}) FILTER (WHERE ${schema.payments.status} = 'paid'), 0)::float8` })
    .from(schema.payments)
    .where(eq(schema.payments.userId, userId));
  const recentJobs = await db
    .select({ id: schema.jobs.id, type: schema.jobs.type, status: schema.jobs.status, tokensCharged: schema.jobs.tokensCharged, createdAt: schema.jobs.createdAt })
    .from(schema.jobs)
    .where(eq(schema.jobs.userId, userId))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(20);
  return {
    user: {
      id: user.id,
      phone: user.phone,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      plan: user.plan,
      referralCode: user.referralCode,
      referredById: user.referredById,
      legalInfo: user.legalInfo ?? null,
      deletionRequestedAt: user.deletionRequestedAt?.toISOString() ?? null,
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      createdAt: user.createdAt.toISOString(),
    },
    wallet: { id: wallet.id, balance: balance.balance, reserved: balance.reserved, available: balance.available, bySource: balance.bySource },
    teams,
    payments: { count: payments?.count ?? 0, totalRial: payments?.totalRial ?? 0 },
    recentJobs: recentJobs.map((j) => ({ ...j, createdAt: j.createdAt.toISOString() })),
  };
}
