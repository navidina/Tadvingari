import { grossMarginReport, readPricingConfig, PRICING_KEYS } from '@tadvingari/billing';
import { sql, type DbOrTx, type SQL } from '@tadvingari/db';
import { TARGET_AI_GROSS_MARGIN } from '@tadvingari/shared';

/*
 * Product KPIs exactly as defined in docs/product/kpis.md (Tehran time, weeks start on Saturday,
 * "real user" = role 'user' + status 'active', activity = any non-page_view event or job
 * creation), evaluated at an explicit `now` so results are reproducible and testable.
 */

export const KPI_TARGETS = {
  waitlist_size: { phase0: 500, phase1: 5_000, phase2: 20_000, phase3: 60_000 },
  wau: { phase0: null, phase1: 1_000, phase2: 4_000, phase3: 12_000 },
  weekly_exported_videos: { phase0: null, phase1: 2_000, phase2: 10_000, phase3: 40_000 },
  week2_retention_pct: { phase0: null, phase1: 30, phase2: 35, phase3: 40 },
  paying_users: { phase0: 10, phase1: 50, phase2: '5% WAU', phase3: '6% WAU' },
  ai_gross_margin: { phase0: null, phase1: null, phase2: 0.6, phase3: 0.65 },
  business_customers: { phase0: null, phase1: null, phase2: 5, phase3: 20 },
} as const;

type Row = Record<string, unknown>;

async function rows<T extends Row>(db: DbOrTx, query: SQL): Promise<T[]> {
  const res = await db.execute(query);
  return (res as unknown as { rows: T[] }).rows;
}

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Saturday-based Tehran week start of a timestamptz expression, as 'YYYY-MM-DD'. */
function weekStart(col: SQL): SQL {
  return sql`to_char((date_trunc('week', (${col} AT TIME ZONE 'Asia/Tehran') + interval '2 days') - interval '2 days')::date, 'YYYY-MM-DD')`;
}

function ts(d: Date): SQL {
  return sql`${d.toISOString()}::timestamptz`;
}

export interface WeeklyExportRow {
  weekStart: string;
  exportedVideos: number;
  exportedInApp: number;
  exportedViaApi: number;
  renderJobs: number;
  exportingUsers: number;
}

/** kpi: weekly_exported_videos (north star). Unique project versions rendered successfully per week. */
export async function weeklyExportedVideos(db: DbOrTx, now: Date, weeks = 12): Promise<WeeklyExportRow[]> {
  const from = new Date(now.getTime() - weeks * 7 * 86_400_000);
  const r = await rows(
    db,
    sql`
    WITH renders AS (
      SELECT j.user_id, j.api_key_id,
        coalesce(j.project_id::text, '') || ':' || coalesce(j.input->>'versionId', j.id::text) AS export_key,
        ${weekStart(sql`j.finished_at`)} AS week_start
      FROM jobs j
      WHERE j.type = 'render' AND j.status = 'succeeded'
        AND j.finished_at >= ${ts(from)} AND j.finished_at <= ${ts(now)}
    )
    SELECT week_start,
      count(DISTINCT export_key) AS exported_videos,
      count(DISTINCT export_key) FILTER (WHERE api_key_id IS NULL) AS exported_in_app,
      count(DISTINCT export_key) FILTER (WHERE api_key_id IS NOT NULL) AS exported_via_api,
      count(*) AS render_jobs,
      count(DISTINCT user_id) AS exporting_users
    FROM renders GROUP BY week_start ORDER BY week_start`,
  );
  return r.map((x) => ({
    weekStart: String(x.week_start),
    exportedVideos: num(x.exported_videos),
    exportedInApp: num(x.exported_in_app),
    exportedViaApi: num(x.exported_via_api),
    renderJobs: num(x.render_jobs),
    exportingUsers: num(x.exporting_users),
  }));
}

/** Week start (YYYY-MM-DD, Tehran, Saturday) of a JS date. */
export async function tehranWeekStart(db: DbOrTx, d: Date): Promise<string> {
  const [r] = await rows(db, sql`SELECT ${weekStart(ts(d))} AS w`);
  return String(r!.w);
}

function activityCte(from: Date, now: Date, withTs: boolean): SQL {
  return withTs
    ? sql`
      SELECT e.user_id, e.ts FROM analytics_events e
      WHERE e.user_id IS NOT NULL AND e.event <> 'page_view' AND e.ts >= ${ts(from)} AND e.ts <= ${ts(now)}
      UNION ALL
      SELECT j.user_id, j.created_at FROM jobs j
      WHERE j.user_id IS NOT NULL AND j.created_at >= ${ts(from)} AND j.created_at <= ${ts(now)}`
    : sql`
      SELECT e.user_id FROM analytics_events e
      WHERE e.user_id IS NOT NULL AND e.event <> 'page_view' AND e.ts >= ${ts(from)} AND e.ts <= ${ts(now)}
      UNION
      SELECT j.user_id FROM jobs j
      WHERE j.user_id IS NOT NULL AND j.created_at >= ${ts(from)} AND j.created_at <= ${ts(now)}`;
}

/** kpi: wau — distinct real users active in the last 7 days. */
export async function wau(db: DbOrTx, now: Date): Promise<number> {
  const from = new Date(now.getTime() - 7 * 86_400_000);
  const [r] = await rows(
    db,
    sql`WITH activity AS (${activityCte(from, now, false)})
      SELECT count(*) AS wau FROM activity a JOIN users u ON u.id = a.user_id
      WHERE u.role = 'user' AND u.status = 'active'`,
  );
  return num(r?.wau);
}

/** kpi: wau_weekly — active real users per Tehran week. */
export async function wauWeekly(db: DbOrTx, now: Date, weeks = 12): Promise<{ weekStart: string; activeUsers: number }[]> {
  const from = new Date(now.getTime() - weeks * 7 * 86_400_000);
  const r = await rows(
    db,
    sql`WITH activity AS (${activityCte(from, now, true)})
      SELECT ${weekStart(sql`a.ts`)} AS week_start, count(DISTINCT a.user_id) AS active_users
      FROM activity a JOIN users u ON u.id = a.user_id
      WHERE u.role = 'user' AND u.status = 'active'
      GROUP BY 1 ORDER BY 1`,
  );
  return r.map((x) => ({ weekStart: String(x.week_start), activeUsers: num(x.active_users) }));
}

export interface RetentionCohort {
  cohortWeek: string;
  signups: number;
  retainedWeek2: number;
  week2RetentionPct: number;
}

/** kpi: week2_retention — share of a signup cohort active on days 7–13 after signing up (complete cohorts only). */
export async function week2Retention(db: DbOrTx, now: Date, weeks = 14): Promise<RetentionCohort[]> {
  const from = new Date(now.getTime() - weeks * 7 * 86_400_000);
  const until = new Date(now.getTime() - 14 * 86_400_000);
  const r = await rows(
    db,
    sql`
    WITH cohort AS (
      SELECT u.id AS user_id, u.created_at, ${weekStart(sql`u.created_at`)} AS cohort_week
      FROM users u
      WHERE u.role = 'user' AND u.created_at >= ${ts(from)} AND u.created_at < ${ts(until)}
    ),
    activity AS (${activityCte(from, now, true)}),
    retained AS (
      SELECT c.user_id, c.cohort_week,
        EXISTS (SELECT 1 FROM activity a WHERE a.user_id = c.user_id
          AND a.ts >= c.created_at + interval '7 days' AND a.ts < c.created_at + interval '14 days') AS active_week2
      FROM cohort c
    )
    SELECT cohort_week, count(*) AS signups,
      count(*) FILTER (WHERE active_week2) AS retained_week2,
      round(100.0 * count(*) FILTER (WHERE active_week2) / count(*), 1)::float8 AS pct
    FROM retained GROUP BY cohort_week ORDER BY cohort_week`,
  );
  return r.map((x) => ({ cohortWeek: String(x.cohort_week), signups: num(x.signups), retainedWeek2: num(x.retained_week2), week2RetentionPct: num(x.pct) }));
}

export interface PayingUsersKpi {
  payingUsers: number;
  wau: number;
  payingPctOfWau: number | null;
}

/** kpi: paying_users — paid in the last 30 days or holds an active subscription (personal or as team owner). */
export async function payingUsers(db: DbOrTx, now: Date): Promise<PayingUsersKpi> {
  const from30 = new Date(now.getTime() - 30 * 86_400_000);
  const from7 = new Date(now.getTime() - 7 * 86_400_000);
  const [r] = await rows(
    db,
    sql`
    WITH payers AS (
      SELECT p.user_id FROM payments p
      WHERE p.status = 'paid' AND p.paid_at >= ${ts(from30)} AND p.paid_at <= ${ts(now)} AND p.user_id IS NOT NULL
      UNION
      SELECT s.user_id FROM subscriptions s
      WHERE s.owner_type = 'user' AND s.status IN ('active', 'past_due') AND s.current_period_end > ${ts(now)} AND s.current_period_start <= ${ts(now)}
      UNION
      SELECT tm.user_id FROM subscriptions s
      JOIN team_members tm ON tm.team_id = s.team_id AND tm.role = 'owner'
      WHERE s.owner_type = 'team' AND s.status IN ('active', 'past_due') AND s.current_period_end > ${ts(now)} AND s.current_period_start <= ${ts(now)}
    ),
    real_payers AS (
      SELECT p.user_id FROM payers p JOIN users u ON u.id = p.user_id WHERE u.role = 'user' AND u.status = 'active'
    ),
    active AS (${activityCte(from7, now, false)}),
    w AS (SELECT count(*) AS n FROM active a JOIN users u ON u.id = a.user_id WHERE u.role = 'user' AND u.status = 'active')
    SELECT (SELECT count(*) FROM real_payers) AS paying_users, (SELECT n FROM w) AS wau,
      round(100.0 * (SELECT count(*) FROM real_payers) / nullif((SELECT n FROM w), 0), 1)::float8 AS pct`,
  );
  return { payingUsers: num(r?.paying_users), wau: num(r?.wau), payingPctOfWau: numOrNull(r?.pct) };
}

export interface CashMarginKpi {
  revenueRial: number;
  providerCostRial: number;
  cashGrossMargin: number | null;
}

/** kpi: ai_gross_margin_cash — pre-VAT package/subscription sales vs all AI provider cost, last 30 days. */
export async function aiGrossMarginCash(db: DbOrTx, now: Date): Promise<CashMarginKpi> {
  const from = new Date(now.getTime() - 30 * 86_400_000);
  const cfg = await readPricingConfig(db);
  const fxRaw = cfg.get(PRICING_KEYS.fxRate);
  const fx = typeof fxRaw === 'number' ? fxRaw : Number(fxRaw ?? 0);
  const [r] = await rows(
    db,
    sql`
    SELECT
      (SELECT coalesce(sum(i.subtotal_rial), 0) FROM payments p JOIN invoices i ON i.payment_id = p.id
        WHERE p.status = 'paid' AND p.purpose IN ('token_package', 'subscription') AND p.paid_at >= ${ts(from)} AND p.paid_at <= ${ts(now)})::float8 AS revenue,
      (SELECT coalesce(sum(j.provider_cost_usd), 0) FROM jobs j
        WHERE j.type <> 'render' AND j.finished_at >= ${ts(from)} AND j.finished_at <= ${ts(now)})::float8 AS cost_usd`,
  );
  const revenueRial = num(r?.revenue);
  const providerCostRial = Math.round(num(r?.cost_usd) * (Number.isFinite(fx) ? fx : 0));
  return { revenueRial, providerCostRial, cashGrossMargin: revenueRial > 0 ? Math.round((1 - providerCostRial / revenueRial) * 10_000) / 10_000 : null };
}

/** kpi: business_customers — accounts with an active business subscription; teams using the render API (30 d). */
export async function businessCustomers(db: DbOrTx, now: Date): Promise<{ businessCustomers: number; apiActiveTeams: number }> {
  const from = new Date(now.getTime() - 30 * 86_400_000);
  const [r] = await rows(
    db,
    sql`
    WITH active_business AS (
      SELECT 'team:' || s.team_id::text AS account FROM subscriptions s
      WHERE s.plan_id = 'business' AND s.owner_type = 'team' AND s.status IN ('active', 'past_due') AND s.current_period_end > ${ts(now)} AND s.current_period_start <= ${ts(now)}
      UNION
      SELECT 'user:' || s.user_id::text FROM subscriptions s
      WHERE s.plan_id = 'business' AND s.owner_type = 'user' AND s.status IN ('active', 'past_due') AND s.current_period_end > ${ts(now)} AND s.current_period_start <= ${ts(now)}
    )
    SELECT (SELECT count(*) FROM active_business) AS business_customers,
      (SELECT count(DISTINCT j.team_id) FROM jobs j
        WHERE j.api_key_id IS NOT NULL AND j.type = 'render' AND j.status = 'succeeded'
          AND j.finished_at >= ${ts(from)} AND j.finished_at <= ${ts(now)}) AS api_active_teams`,
  );
  return { businessCustomers: num(r?.business_customers), apiActiveTeams: num(r?.api_active_teams) };
}

export interface WaitlistKpi {
  waitlistEntries: number;
  waitlistLast7d: number;
  registeredUsers: number;
  waitlistConverted: number;
  /** Ticked «آماده‌ام پیش‌خرید کنم» (gate 0 → 1: 10 ready to pre-buy). */
  presaleIntent: number;
  bySource: { source: string; entries: number; last7d: number }[];
}

/** kpi: waitlist_size + waitlist_by_source. */
export async function waitlistKpi(db: DbOrTx, now: Date): Promise<WaitlistKpi> {
  const from7 = new Date(now.getTime() - 7 * 86_400_000);
  const [r] = await rows(
    db,
    sql`SELECT
      (SELECT count(*) FROM waitlist_entries WHERE created_at <= ${ts(now)}) AS entries,
      (SELECT count(*) FROM waitlist_entries WHERE created_at >= ${ts(from7)} AND created_at <= ${ts(now)}) AS last7d,
      (SELECT count(*) FROM users WHERE role = 'user' AND status <> 'deleted' AND created_at <= ${ts(now)}) AS registered,
      (SELECT count(*) FROM waitlist_entries w WHERE EXISTS (SELECT 1 FROM users u WHERE u.phone = w.phone)) AS converted,
      (SELECT count(*) FROM waitlist_entries WHERE presale AND created_at <= ${ts(now)}) AS presale`,
  );
  const bySource = await rows(
    db,
    sql`SELECT coalesce(nullif(w.source, ''), w.utm->>'utm_source', 'direct') AS source, count(*) AS entries,
        count(*) FILTER (WHERE w.created_at >= ${ts(from7)}) AS last7d
      FROM waitlist_entries w WHERE w.created_at <= ${ts(now)} GROUP BY 1 ORDER BY entries DESC, source`,
  );
  return {
    waitlistEntries: num(r?.entries),
    waitlistLast7d: num(r?.last7d),
    registeredUsers: num(r?.registered),
    waitlistConverted: num(r?.converted),
    presaleIntent: num(r?.presale),
    bySource: bySource.map((x) => ({ source: String(x.source), entries: num(x.entries), last7d: num(x.last7d) })),
  };
}

/** Auxiliary: activation funnel of the last 30 days' signups. */
export async function activationFunnel(db: DbOrTx, now: Date) {
  const from = new Date(now.getTime() - 30 * 86_400_000);
  const [r] = await rows(
    db,
    sql`
    WITH signups AS (SELECT u.id, u.created_at FROM users u WHERE u.role = 'user' AND u.created_at >= ${ts(from)} AND u.created_at <= ${ts(now)})
    SELECT count(*) AS signups,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM analytics_events e WHERE e.user_id = s.id AND e.event = 'asset_uploaded')) AS uploaded,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jobs j WHERE j.user_id = s.id AND j.type = 'transcribe' AND j.status = 'succeeded')) AS transcribed,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jobs j WHERE j.user_id = s.id AND j.type = 'render' AND j.status = 'succeeded')) AS exported,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jobs j WHERE j.user_id = s.id AND j.type = 'render' AND j.status = 'succeeded'
        AND j.finished_at < s.created_at + interval '1 day')) AS exported_first_day
    FROM signups s`,
  );
  return {
    signups: num(r?.signups),
    uploaded: num(r?.uploaded),
    transcribed: num(r?.transcribed),
    exported: num(r?.exported),
    exportedFirstDay: num(r?.exported_first_day),
  };
}

export interface KpiReport {
  asOf: string;
  currentWeekStart: string;
  weeklyExportedVideos: { series: WeeklyExportRow[]; lastCompleteWeek: WeeklyExportRow | null; currentWeek: WeeklyExportRow | null };
  wau: number;
  wauWeekly: { weekStart: string; activeUsers: number }[];
  week2Retention: { cohorts: RetentionCohort[]; latest: RetentionCohort | null };
  payingUsers: PayingUsersKpi;
  aiGrossMargin: {
    margin: number;
    revenueRial: number;
    costRial: number;
    jobs: number;
    tokensCharged: number;
    providerCostUsd: number;
    target: number;
    meetsTarget: boolean;
    byType: { type: string; jobs: number; tokensCharged: number; providerCostUsd: number; revenueRial: number; costRial: number; margin: number; meetsTarget: boolean }[];
    cash: CashMarginKpi;
  };
  businessCustomers: { businessCustomers: number; apiActiveTeams: number };
  waitlist: WaitlistKpi;
  activationFunnel30d: Awaited<ReturnType<typeof activationFunnel>>;
  targets: typeof KPI_TARGETS;
}

/** All roadmap KPIs at `now`. */
export async function computeKpis(db: DbOrTx, now: Date): Promise<KpiReport> {
  const [series, currentWeekStart, activeUsers, wauSeries, cohorts, paying, margin, cash, business, waitlist, funnel] = await Promise.all([
    weeklyExportedVideos(db, now),
    tehranWeekStart(db, now),
    wau(db, now),
    wauWeekly(db, now),
    week2Retention(db, now),
    payingUsers(db, now),
    grossMarginReport(db, { from: new Date(now.getTime() - 30 * 86_400_000), to: new Date(now.getTime() + 1) }),
    aiGrossMarginCash(db, now),
    businessCustomers(db, now),
    waitlistKpi(db, now),
    activationFunnel(db, now),
  ]);
  const currentWeek = series.find((s) => s.weekStart === currentWeekStart) ?? null;
  const complete = series.filter((s) => s.weekStart < currentWeekStart);
  return {
    asOf: now.toISOString(),
    currentWeekStart,
    weeklyExportedVideos: { series, lastCompleteWeek: complete[complete.length - 1] ?? null, currentWeek },
    wau: activeUsers,
    wauWeekly: wauSeries,
    week2Retention: { cohorts, latest: cohorts[cohorts.length - 1] ?? null },
    payingUsers: paying,
    aiGrossMargin: {
      margin: Math.round(margin.margin * 10_000) / 10_000,
      revenueRial: margin.revenueRial,
      costRial: margin.costRial,
      jobs: margin.jobs,
      tokensCharged: margin.tokensCharged,
      providerCostUsd: margin.providerCostUsd,
      target: TARGET_AI_GROSS_MARGIN,
      meetsTarget: margin.meetsTarget,
      byType: margin.byType.map((b) => ({ ...b, margin: Math.round(b.margin * 10_000) / 10_000 })),
      cash,
    },
    businessCustomers: business,
    waitlist,
    activationFunnel30d: funnel,
    targets: KPI_TARGETS,
  };
}
