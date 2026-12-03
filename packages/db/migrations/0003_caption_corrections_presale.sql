ALTER TABLE "users" ADD COLUMN "caption_data_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transcripts" ADD COLUMN "corrections" jsonb;--> statement-breakpoint
ALTER TABLE "transcripts" ADD COLUMN "corrected_words" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "transcripts" ADD COLUMN "corrected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "presale" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "transcripts_corrected_idx" ON "transcripts" USING btree ("corrected_at") WHERE "transcripts"."correction_consent";--> statement-breakpoint
UPDATE "waitlist_entries" SET "presale" = true WHERE "note" ILIKE '%presale%' OR "note" LIKE '%پیش‌خرید%' OR ("utm" ? 'presale');