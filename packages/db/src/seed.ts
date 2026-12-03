import { eq } from 'drizzle-orm';
import {
  DEFAULT_TOKEN_PACKAGES,
  DEFAULT_TOKEN_PRICING,
  normalizeIranMobile,
  packagePriceRial,
  PLAN_IDS,
  PLANS,
  priceTokenRial,
  type OpCostOverrides,
  type TokenPricingInput,
} from '@tadvingari/shared';
import type { DbOrTx } from './client';
import { musicTracks, plans, pricingConfig, tokenLots, tokenPackages, users, wallets, walletTransactions } from './schema/index';

/*
 * Idempotent seed. Config-like rows (plans, packages, pricing) are inserted only if missing so
 * re-running never clobbers admin edits — pass `force: true` to reset them to defaults.
 */

export interface SeedOptions {
  /** Overwrite plans, token packages and pricing config with defaults. */
  force?: boolean;
  adminPhone?: string;
  /** Tokens credited to the admin wallet when it is first created (default 1000). */
  adminTokens?: number;
  pricing?: Partial<TokenPricingInput>;
  vatPercent?: number;
}

/** Provider USD costs used to calibrate `token_cost_usd` (Phase-0 assumptions). */
export const DEFAULT_PROVIDER_USD_COSTS: Record<string, number> = {
  'stt.whisper_service.per_min': 0.002,
  'stt.openai.per_min': 0.006,
  'tts.per_min': 0.015,
  'llm.director.per_call': 0.03,
  'image_gen.per_image': 0.04,
  'video_gen.per_5s': 0.4,
  'bg_remove.per_image': 0.005,
  'translate.per_min': 0.002,
  'render.cpu.per_min': 0.004,
};

export const SAMPLE_MUSIC: (typeof musicTracks.$inferInsert)[] = [
  { slug: 'nowruz-spring', title: 'Spring Breeze', titleFa: 'نسیم بهاری', artist: 'Tadvingari', kind: 'music', mood: 'happy', genre: 'persian-pop', bpm: 112, durationSec: 60, tags: ['نوروز', 'شاد', 'بهار'], license: 'Tadvingari-Original' },
  { slug: 'yalda-night', title: 'Long Night', titleFa: 'شب بلند', artist: 'Tadvingari', kind: 'music', mood: 'calm', genre: 'traditional', bpm: 76, durationSec: 60, tags: ['یلدا', 'آرام', 'سنتی'], license: 'Tadvingari-Original' },
  { slug: 'shop-upbeat', title: 'Big Sale', titleFa: 'حراج بزرگ', artist: 'Tadvingari', kind: 'music', mood: 'energetic', genre: 'electronic', bpm: 128, durationSec: 45, tags: ['فروش', 'پرانرژی', 'تخفیف'], license: 'Tadvingari-Original' },
  { slug: 'lofi-study', title: 'Study Lofi', titleFa: 'لوفای مطالعه', artist: 'Tadvingari', kind: 'music', mood: 'focus', genre: 'lofi', bpm: 85, durationSec: 90, tags: ['آموزشی', 'آرام'], license: 'Tadvingari-Original' },
  { slug: 'corporate-bright', title: 'Bright Future', titleFa: 'آیندهٔ روشن', artist: 'Tadvingari', kind: 'music', mood: 'inspiring', genre: 'corporate', bpm: 100, durationSec: 60, tags: ['کسب‌وکار', 'انگیزشی'], license: 'Tadvingari-Original' },
  { slug: 'cinematic-rise', title: 'Rise', titleFa: 'اوج', artist: 'Tadvingari', kind: 'music', mood: 'epic', genre: 'cinematic', bpm: 90, durationSec: 60, tags: ['حماسی', 'سینمایی'], license: 'Tadvingari-Original' },
  { slug: 'sfx-whoosh', title: 'Whoosh', titleFa: 'ووش', artist: 'Tadvingari', kind: 'sfx', mood: 'transition', durationSec: 1, tags: ['ترنزیشن'], license: 'Tadvingari-Original' },
  { slug: 'sfx-pop', title: 'Pop', titleFa: 'پاپ', artist: 'Tadvingari', kind: 'sfx', mood: 'ui', durationSec: 0.5, tags: ['زیرنویس', 'ظاهر شدن'], license: 'Tadvingari-Original' },
  { slug: 'sfx-cash', title: 'Cash Register', titleFa: 'صندوق', artist: 'Tadvingari', kind: 'sfx', mood: 'shop', durationSec: 1.5, tags: ['قیمت', 'فروش'], license: 'Tadvingari-Original' },
  { slug: 'sfx-ding', title: 'Ding', titleFa: 'دینگ', artist: 'Tadvingari', kind: 'sfx', mood: 'notification', durationSec: 1, tags: ['اعلان'], license: 'Tadvingari-Original' },
  { slug: 'sfx-swoosh-up', title: 'Swoosh Up', titleFa: 'سوش رو به بالا', artist: 'Tadvingari', kind: 'sfx', mood: 'transition', durationSec: 1, tags: ['ترنزیشن'], license: 'Tadvingari-Original' },
  { slug: 'sfx-click', title: 'Click', titleFa: 'کلیک', artist: 'Tadvingari', kind: 'sfx', mood: 'ui', durationSec: 0.3, tags: ['رابط کاربری'], license: 'Tadvingari-Original' },
];

export interface SeedResult {
  adminUserId: string;
  tokenPriceRial: number;
}

export async function seedDatabase(db: DbOrTx, options: SeedOptions = {}): Promise<SeedResult> {
  const force = options.force ?? false;
  const pricing: TokenPricingInput = { ...DEFAULT_TOKEN_PRICING, ...options.pricing };
  const tokenPrice = priceTokenRial(pricing);

  return db.transaction(async (tx) => {
    // Plans
    for (const [i, id] of PLAN_IDS.entries()) {
      const p = PLANS[id];
      const row: typeof plans.$inferInsert = {
        id,
        nameFa: p.nameFa,
        descriptionFa: p.descriptionFa,
        featuresFa: p.featuresFa,
        priceMonthlyRial: p.defaultPriceRial.monthly,
        priceYearlyRial: p.defaultPriceRial.yearly,
        monthlyTokens: p.entitlements.monthlyTokens,
        entitlements: p.entitlements,
        active: true,
        sortOrder: i,
      };
      const q = tx.insert(plans).values(row);
      await (force ? q.onConflictDoUpdate({ target: plans.id, set: { ...row, id: undefined } }) : q.onConflictDoNothing());
    }

    // Token packages (volume discount on top of the base token price)
    for (const pkg of DEFAULT_TOKEN_PACKAGES) {
      const row: typeof tokenPackages.$inferInsert = {
        id: pkg.id,
        nameFa: pkg.nameFa,
        tokens: pkg.tokens,
        discountPercent: pkg.discountPercent,
        priceRial: packagePriceRial(pkg, tokenPrice),
        expiresInDays: pkg.expiresInDays,
        active: true,
        sortOrder: pkg.sortOrder,
      };
      const q = tx.insert(tokenPackages).values(row);
      await (force ? q.onConflictDoUpdate({ target: tokenPackages.id, set: { ...row, id: undefined } }) : q.onConflictDoNothing());
    }

    // Pricing config
    const config: { key: string; value: unknown; description: string }[] = [
      { key: 'fx_rate_rial_per_usd', value: pricing.fxRate, description: 'نرخ ارز (ریال به ازای هر دلار)' },
      { key: 'fx_buffer', value: pricing.fxBuffer, description: 'ذخیرهٔ نوسان ارز (کسر، مثلاً ۰٫۱۵)' },
      { key: 'margin', value: pricing.margin, description: 'ضریب حاشیهٔ سود' },
      { key: 'token_cost_usd', value: pricing.costUsdPerToken, description: 'هزینهٔ ارزی میانگین هر توکن (دلار)' },
      { key: 'op_costs', value: {} satisfies OpCostOverrides, description: 'بازنویسی مصرف توکن عملیات‌ها' },
      { key: 'provider_usd_costs', value: DEFAULT_PROVIDER_USD_COSTS, description: 'هزینهٔ دلاری ارائه‌دهندگان' },
      { key: 'vat_percent', value: options.vatPercent ?? 10, description: 'درصد مالیات بر ارزش افزوده' },
      { key: 'marketplace_author_share_percent', value: 70, description: 'سهم طراح از فروش قالب' },
      { key: 'marketplace_earning_hold_days', value: 7, description: 'روزهای نگه‌داشت درآمد طراح پیش از قابل‌برداشت شدن' },
      { key: 'marketplace_min_payout_rial', value: 5_000_000, description: 'حداقل مبلغ درخواست تسویهٔ طراح (ریال)' },
      { key: 'hd_export_tokens_per_minute', value: 1, description: 'توکن هر دقیقهٔ شروع‌شدهٔ خروجی ۱۰۸۰p در پلن‌های بدون آن (۰ = غیرفعال)' },
      // Referrals / affiliates (read by apps/api services/referrals.ts with the same defaults).
      { key: 'referral_referrer_tokens', value: 20, description: 'پاداش توکنی معرف پس از اولین پرداخت معرفی‌شده' },
      { key: 'referral_referee_tokens', value: 5, description: 'هدیهٔ توکنی خوش‌آمد معرفی‌شده هنگام ثبت‌نام' },
      { key: 'referral_bonus_expiry_days', value: 90, description: 'انقضای توکن‌های پاداش معرفی (روز)' },
      { key: 'affiliate_commission_hold_days', value: 14, description: 'دورهٔ نگه‌داشت پورسانت همکاری در فروش پیش از تأیید (روز)' },
    ];
    for (const c of config) {
      const q = tx.insert(pricingConfig).values(c);
      await (force
        ? q.onConflictDoUpdate({ target: pricingConfig.key, set: { value: c.value, description: c.description } })
        : q.onConflictDoNothing());
    }

    // Admin user + wallet
    const adminPhone = normalizeIranMobile(options.adminPhone ?? '09120000000');
    if (!adminPhone) throw new Error('invalid adminPhone');
    const [admin] = await tx
      .insert(users)
      .values({ phone: adminPhone, name: 'مدیر سیستم', role: 'admin', plan: 'business', referralCode: 'ADMIN' })
      .onConflictDoUpdate({ target: users.phone, set: { role: 'admin' } })
      .returning({ id: users.id });
    const adminId = admin!.id;

    const existingWallet = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.userId, adminId));
    if (existingWallet.length === 0) {
      const adminTokens = options.adminTokens ?? 1000;
      const [wallet] = await tx
        .insert(wallets)
        .values({ ownerType: 'user', userId: adminId, balance: adminTokens })
        .returning({ id: wallets.id });
      if (adminTokens > 0) {
        const [lot] = await tx
          .insert(tokenLots)
          .values({ walletId: wallet!.id, source: 'adjust', amount: adminTokens, remaining: adminTokens, refType: 'seed' })
          .returning({ id: tokenLots.id });
        await tx.insert(walletTransactions).values({
          walletId: wallet!.id,
          type: 'adjust',
          amount: adminTokens,
          balanceAfter: adminTokens,
          lotId: lot!.id,
          refType: 'seed',
          descriptionFa: 'اعتبار اولیهٔ مدیر سیستم',
        });
      }
    }

    // Music / SFX library samples (audio assets are attached by the music module)
    if (SAMPLE_MUSIC.length) await tx.insert(musicTracks).values(SAMPLE_MUSIC).onConflictDoNothing({ target: musicTracks.slug });

    return { adminUserId: adminId, tokenPriceRial: tokenPrice };
  });
}
