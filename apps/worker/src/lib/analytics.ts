import { schema, type DbOrTx } from '@tadvingari/db';
import type { AnalyticsEventName } from '@tadvingari/shared';
import type { Logger } from 'pino';

type Props = Record<string, string | number | boolean | null | undefined>;

function clean(props: Props): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    out[k] = typeof v === 'string' ? v.slice(0, 500) : v;
  }
  return out;
}

/**
 * Record a server-side analytics event (table `analytics_events`, names from ANALYTICS_EVENTS).
 * Analytics never fails a job: errors are logged and swallowed.
 */
export async function trackEvent(db: DbOrTx, log: Logger, userId: string | null, event: AnalyticsEventName, props: Props, ts?: Date): Promise<void> {
  try {
    await db.insert(schema.analyticsEvents).values({ userId, event, props: clean(props), ...(ts ? { ts } : {}) });
  } catch (err) {
    log.warn({ err, event }, 'analytics event failed');
  }
}
