ALTER TABLE "users" ADD COLUMN "legal_info" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deletion_requested_at" timestamp with time zone;