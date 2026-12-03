import { z } from 'zod';

/*
 * Product analytics events (table `analytics_events`) backing the roadmap KPIs:
 * waitlist/signups, weekly active users, exported videos per week, week-2 retention,
 * paying users, AI gross margin, business customers.
 */
export const ANALYTICS_EVENTS = [
  'waitlist_joined',
  'signup',
  'login',
  'asset_uploaded',
  'project_created',
  'project_opened',
  'template_applied',
  'transcribe_requested',
  'ai_job_requested',
  'ai_job_succeeded',
  'ai_job_failed',
  'export_started',
  'export_completed',
  /** One exported video (render succeeded): the north-star "exported videos" event. */
  'video_exported',
  'export_failed',
  'payment_started',
  'payment_succeeded',
  'subscription_started',
  'subscription_canceled',
  'tokens_spent',
  'referral_signup',
  'team_created',
  'api_render',
  'marketplace_purchase',
  'page_view',
] as const;
export type AnalyticsEventName = (typeof ANALYTICS_EVENTS)[number];
export const analyticsEventNameSchema = z.enum(ANALYTICS_EVENTS);

export interface AnalyticsEventInput {
  event: AnalyticsEventName;
  props?: Record<string, string | number | boolean | null>;
}

export const analyticsEventInputSchema: z.ZodType<AnalyticsEventInput> = z.object({
  event: analyticsEventNameSchema,
  props: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
});
