import { schema, type DbOrTx } from '@tadvingari/db';
import { ANALYTICS_EVENTS, type AnalyticsEventName } from '@tadvingari/shared';

/*
 * Product analytics (table `analytics_events`, KPI definitions in docs/product/kpis.md).
 *
 * Server code records trusted events with `track(db, userId, event, props)`; the browser sends
 * batches to `POST /v1/analytics/events`, which only accepts CLIENT_EVENTS (events that feed money
 * or KPI numerators — signups, payments, exports… — are server-only so clients cannot forge them).
 * The timestamp is always the server's clock.
 */

export type AnalyticsProps = Record<string, string | number | boolean | null>;

/** Events the browser may send. Everything else is recorded server-side only. */
export const CLIENT_EVENTS = [
  'page_view',
  'project_opened',
  'project_created',
  'template_applied',
  'asset_uploaded',
  'transcribe_requested',
  'ai_job_requested',
  'export_started',
  'payment_started',
] as const satisfies readonly AnalyticsEventName[];
export type ClientEventName = (typeof CLIENT_EVENTS)[number];

const CLIENT_EVENT_SET = new Set<string>(CLIENT_EVENTS);
const EVENT_SET = new Set<string>(ANALYTICS_EVENTS);

export function isClientEvent(event: string): event is ClientEventName {
  return CLIENT_EVENT_SET.has(event);
}

export function isAnalyticsEvent(event: string): event is AnalyticsEventName {
  return EVENT_SET.has(event);
}

const MAX_PROP_KEYS = 30;
const MAX_STRING = 500;

/** Keep props small and flat (≤ 30 keys, strings ≤ 500 chars, finite numbers). */
export function sanitizeProps(props: Record<string, unknown> | null | undefined): AnalyticsProps | null {
  if (!props) return null;
  const out: AnalyticsProps = {};
  let n = 0;
  for (const [k, v] of Object.entries(props)) {
    if (n >= MAX_PROP_KEYS) break;
    if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, MAX_STRING);
    else if (typeof v === 'number') {
      if (!Number.isFinite(v)) continue;
      out[k] = v;
    } else if (typeof v === 'boolean' || v === null) out[k] = v;
    else continue;
    n += 1;
  }
  return n > 0 ? out : null;
}

export interface TrackInput {
  userId?: string | null;
  anonymousId?: string | null;
  event: AnalyticsEventName;
  props?: Record<string, unknown> | null;
  ts?: Date;
}

/** Insert many events in one statement. */
export async function trackMany(db: DbOrTx, events: TrackInput[]): Promise<number> {
  if (events.length === 0) return 0;
  await db.insert(schema.analyticsEvents).values(
    events.map((e) => ({
      userId: e.userId ?? null,
      anonymousId: e.anonymousId ?? null,
      event: e.event,
      props: sanitizeProps(e.props),
      ...(e.ts ? { ts: e.ts } : {}),
    })),
  );
  return events.length;
}

/** Record one server-side event (awaitable; throws on DB errors). */
export async function track(db: DbOrTx, userId: string | null, event: AnalyticsEventName, props?: Record<string, unknown> | null, opts: { ts?: Date; anonymousId?: string | null } = {}): Promise<void> {
  await trackMany(db, [{ userId, event, props, ts: opts.ts, anonymousId: opts.anonymousId }]);
}

/**
 * Fire-and-forget variant for request handlers: analytics must never fail or slow a user request.
 * Errors are passed to `onError` (e.g. `req.log.warn`).
 */
export function trackSafe(
  db: DbOrTx,
  userId: string | null,
  event: AnalyticsEventName,
  props?: Record<string, unknown> | null,
  opts: { ts?: Date; anonymousId?: string | null; onError?: (err: unknown) => void } = {},
): Promise<void> {
  return track(db, userId, event, props, opts).catch((err: unknown) => opts.onError?.(err));
}
