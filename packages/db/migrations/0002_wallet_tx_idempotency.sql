CREATE UNIQUE INDEX "wallet_transactions_idempotency_uq" ON "wallet_transactions" USING btree ("wallet_id",("meta" ->> 'idempotencyKey')) WHERE ("wallet_transactions"."meta" ->> 'idempotencyKey') IS NOT NULL;--> statement-breakpoint
-- Referral tunables: the service reads referral_referrer_tokens / referral_referee_tokens. Older
-- seeds wrote one JSON key (referral_reward_tokens = {referrer, referee}); carry its values over
-- (only when the new keys are absent) and drop the unused key.
INSERT INTO "pricing_config" ("key", "value", "description")
SELECT 'referral_referrer_tokens', "value" -> 'referrer', 'پاداش توکنی معرف پس از اولین پرداخت معرفی‌شده'
FROM "pricing_config" WHERE "key" = 'referral_reward_tokens' AND jsonb_typeof("value" -> 'referrer') = 'number'
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
INSERT INTO "pricing_config" ("key", "value", "description")
SELECT 'referral_referee_tokens', "value" -> 'referee', 'هدیهٔ توکنی خوش‌آمد معرفی‌شده هنگام ثبت‌نام'
FROM "pricing_config" WHERE "key" = 'referral_reward_tokens' AND jsonb_typeof("value" -> 'referee') = 'number'
ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
DELETE FROM "pricing_config" WHERE "key" = 'referral_reward_tokens';
