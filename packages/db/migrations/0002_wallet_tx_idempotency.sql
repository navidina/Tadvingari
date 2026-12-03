CREATE UNIQUE INDEX "wallet_transactions_idempotency_uq" ON "wallet_transactions" USING btree ("wallet_id",("meta" ->> 'idempotencyKey')) WHERE ("wallet_transactions"."meta" ->> 'idempotencyKey') IS NOT NULL;--> statement-breakpoint
-- Referral tunables are read from referral_referrer_tokens / referral_referee_tokens (seeded; code
-- defaults 20 / 5). Older seeds wrote a single key that nothing reads; drop it so the admin pricing
-- editor does not show a setting without effect.
DELETE FROM "pricing_config" WHERE "key" = 'referral_reward_tokens';
