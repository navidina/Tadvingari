# رشد: برنامهٔ معرفی به دوستان و همکاری در فروش

**فاز:** ۲ (سند محصول: «برنامهٔ معرفی و همکاری در فروش با اینفلوئنسرها»)؛ لینک معرفی از بتای فاز ۱ فعال است تا کمپین نوروز از آن استفاده کند.
**پیاده‌سازی:** `apps/api/src/services/referrals.ts`، مسیرهای `/v1/referrals/*`، جدول‌های `referrals`، `affiliates`، `affiliate_commissions`.
**سنجش:** بلوک‌های SQL پایین (با `pnpm --filter @tadvingari/ops-check kpi --growth` اجرا می‌شوند و در تست‌های `ops-check` روی پایگاه دادهٔ آزمایشی اجرا می‌شوند).

## ۱. اهداف

| هدف | شاخص | پایان فاز ۲ | پایان فاز ۳ |
|---|---|---|---|
| جذب کم‌هزینه | سهم ثبت‌نام‌های معرفی‌شده از کل ثبت‌نام‌ها | ≥ ۱۵٪ | ≥ ۲۵٪ |
| کیفیت | نرخ پرداخت معرفی‌شده‌ها (۳۰ روزه) در برابر میانگین | ≥ ۱٫۲ برابر | ≥ ۱٫۵ برابر |
| اقتصاد | هزینهٔ جذب (توکن پاداش به بهای تمام‌شده + کمیسیون) ÷ درآمد معرفی‌شده‌ها | ≤ ۳۰٪ | ≤ ۲۵٪ |
| اینفلوئنسرها | همکار فعال با دست‌کم یک پرداخت در ماه | ۲۰ | ۶۰ |

## ۲. معرفی به دوستان (کاربر به کاربر)

**جریان:**
1. هر کاربر یک کد خوانا دارد (`users.referral_code`، بدون نویسه‌های مبهم) و لینک `https://<وب>/?ref=<کد>`؛ در صفحهٔ «دعوت از دوستان» با دکمهٔ
   اشتراک در اینستاگرام/تلگرام/واتساپ و پیام آماده:
   > «من ریلزهامو با تدوین‌گر زیرنویس فارسی می‌کنم. با این لینک ثبت‌نام کن، ۵ توکن هدیه می‌گیری: …»
2. ثبت‌نام با کد ← ردیف `referrals` با وضعیت `pending` و رویداد `referral_signup` (`code`، `affiliate=false`)؛ **معرفی‌شده بلافاصله توکن خوش‌آمد** می‌گیرد.
3. **اولین پرداخت موفق** معرفی‌شده (هر نوع: بسته یا اشتراک) ← وضعیت `rewarded` و **معرف توکن پاداش** می‌گیرد (یک بار برای هر معرفی‌شده).

**پارامترها (`pricing_config`، قابل تغییر از پنل قیمت‌گذاری):**

| کلید | پیش‌فرض کد | معنا |
|---|---|---|
| `referral_referrer_tokens` | ۲۰ | پاداش معرف پس از اولین پرداخت معرفی‌شده |
| `referral_referee_tokens` | ۵ | هدیهٔ خوش‌آمد معرفی‌شده هنگام ثبت‌نام |
| `referral_bonus_expiry_days` | ۹۰ | انقضای توکن‌های پاداش (منبع `referral_bonus`) |

> ⚠️ ناسازگاری فعلی: seed پایگاه داده کلید `referral_reward_tokens = {referrer: 20, referee: 10}` را می‌نویسد ولی سرویس معرفی
> کلیدهای جدول بالا را می‌خواند؛ پس امروز معرفی‌شده **۵** توکن می‌گیرد، نه ۱۰. یکی از این دو باید اصلاح شود (پیشنهاد: seed کلیدهای سرویس را بنویسد).

**چرا این اعداد:** ۵ توکن = ۵ دقیقه زیرنویس (کافی برای «لحظهٔ آها»)، بهای تمام‌شده ≈ ۵ × ۳٬۸۰۰ = ۱۹ هزار ریال با ترکیب مصرف محتمل
(`pricing-model.md`). ۲۰ توکن معرف فقط پس از پرداخت داده می‌شود؛ بهای تمام‌شده ≈ ۷۶ هزار ریال در برابر کمترین پرداخت (بستهٔ شروع ۱٬۴۳۷٬۵۰۰)
یعنی حداکثر ≈ ۵٪ درآمد اولین پرداخت.

**ضدتقلب:** معرفی خود رد می‌شود (همان کاربر)؛ هر کاربر فقط یک بار معرفی‌شده است (ایندکس یکتا روی `referee_id`)؛ ثبت‌نام با شمارهٔ موبایل
تأییدشده؛ پاداش معرف فقط با پرداخت واقعی؛ الگوهای مشکوک (ده‌ها معرفی‌شده بدون فعالیت از یک IP یا یک دستگاه) در بازبینی هفتگی
به وضعیت `rejected` می‌روند و توکن‌ها با `adjust` برگشت می‌خورند (`docs/legal/terms-fa.md`، بند ۹).

## ۳. همکاری در فروش (اینفلوئنسرها و آژانس‌ها)

**پیوستن:** درخواست از `/v1/referrals/affiliate/apply` (نام نمایشی، شناسهٔ اینستاگرام، کد دلخواه مثل `SARA_COOK`، شبا) ← بررسی دستی (حداقل
۵٬۰۰۰ دنبال‌کنندهٔ واقعی یا مخاطب مرتبط: آشپزی، فروشگاهی، آموزشی) ← وضعیت `active`.

**قواعد:**

| قاعده | مقدار پیش‌فرض | کجا |
|---|---|---|
| کمیسیون | ۲۰٪ مبلغ **بدون مالیات** هر پرداخت معرفی‌شده | `affiliates.commission_percent` |
| پنجرهٔ کمیسیون | ۳۶۵ روز از ثبت‌نام معرفی‌شده | `affiliates.commission_days` |
| دورهٔ نگه‌داشت | ۱۴ روز (بازهٔ بازپرداخت) پیش از `approved` | `affiliate_commission_hold_days` |
| تسویه | ماهانه، به شبا، از حداقل ۵ میلیون ریال (پیشنهادی) | دستی از پنل مدیریت؛ `paid_at` |
| بازپرداخت | اگر پرداخت بازپرداخت شد، کمیسیون `reversed` | — |
| پاداش توکنی | همکاران به‌جای توکن معرف، کمیسیون نقدی می‌گیرند؛ معرفی‌شده همان هدیهٔ خوش‌آمد را می‌گیرد | `referrer_reward_tokens = 0` |

**کیت همکار:** ۳ قالب اختصاصی با کد تخفیف روی تصویر، ویدیوی آموزشی ۶۰ ثانیه‌ای «از آپلود تا ریلز با زیرنویس»، راهنمای پیام (بدون ادعای
«رایگان نامحدود» یا «هوش مصنوعی بی‌نقص»)، و داشبورد `/v1/referrals/affiliate` (معرفی‌شده‌ها، پرداخت‌ها، کمیسیون در انتظار/تأییدشده/پرداخت‌شده).

**الزامات تبلیغ:** همکار باید همکاری را شفاف اعلام کند (مثلاً «#همکاری_در_فروش»)؛ ادعای نادرست یا هرزنامه موجب لغو همکاری و ابطال کمیسیون‌های تأییدنشده است.

## ۴. کمپین نوروز (همراه با `launch-checklist-nowruz.md`)

- از ۱ اسفند تا ۱۳ فروردین: پاداش معرف دو برابر (`referral_referrer_tokens = 40`) و هدیهٔ خوش‌آمد ۱۰ توکن، فقط در همین بازه (تغییر در `pricing_config` با تاریخ شروع و پایان در تقویم عملیات؛ هر تغییر در تاریخچهٔ قیمت‌گذاری ثبت می‌شود).
- ۲۰ همکار نوروزی با کیت «تبریک نوروز کسب‌وکار».
- اندازه‌گیری: بلوک‌های زیر با بازهٔ کمپین و مقایسه با ۲ هفتهٔ پیش از آن.

## ۵. سنجش (SQL)

```sql
-- kpi: referral_funnel_30d
-- Referred signups in the last 30 days by channel, and how many paid (status rewarded).
SELECT
  CASE WHEN r.affiliate_id IS NULL THEN 'user' ELSE 'affiliate' END AS channel,
  count(*) AS referred_signups,
  count(*) FILTER (WHERE r.status = 'rewarded') AS paid_referees,
  round(100.0 * count(*) FILTER (WHERE r.status = 'rewarded') / nullif(count(*), 0), 1) AS paid_pct,
  count(*) FILTER (WHERE r.status = 'rejected') AS rejected,
  coalesce(sum(r.referee_reward_tokens), 0) AS referee_tokens,
  coalesce(sum(r.referrer_reward_tokens) FILTER (WHERE r.status = 'rewarded'), 0) AS referrer_tokens
FROM referrals r
WHERE r.created_at >= now() - interval '30 days'
GROUP BY 1
ORDER BY 1;
```

```sql
-- kpi: referral_share_of_signups
-- Share of new (non-admin, non-deleted) users who came through a referral or affiliate code,
-- and a k-factor proxy: referred signups in the last 30 days per signup of the 30 days before.
WITH s AS (
  SELECT
    count(*) FILTER (WHERE created_at >= now() - interval '30 days') AS signups_30d,
    count(*) FILTER (WHERE created_at >= now() - interval '30 days' AND referred_by_id IS NOT NULL) AS referred_30d,
    count(*) FILTER (WHERE created_at >= now() - interval '60 days' AND created_at < now() - interval '30 days') AS signups_prev_30d
  FROM users
  WHERE role <> 'admin' AND status <> 'deleted'
)
SELECT signups_30d, referred_30d,
       round(100.0 * referred_30d / nullif(signups_30d, 0), 1) AS referred_pct,
       round(referred_30d::numeric / nullif(signups_prev_30d, 0), 2) AS k_factor_proxy
FROM s;
```

```sql
-- kpi: affiliate_performance
-- Per affiliate: referees, paid payments, revenue (pre-VAT) and commission by status.
WITH refs AS (
  SELECT affiliate_id, count(*) AS referees FROM referrals WHERE affiliate_id IS NOT NULL GROUP BY 1
), comm AS (
  SELECT c.affiliate_id,
         count(*) AS paid_payments,
         coalesce(sum(i.subtotal_rial), 0) AS revenue_rial,
         coalesce(sum(c.amount_rial) FILTER (WHERE c.status IN ('pending', 'approved')), 0) AS commission_due_rial,
         coalesce(sum(c.amount_rial) FILTER (WHERE c.status = 'paid'), 0) AS commission_paid_rial,
         coalesce(sum(c.amount_rial) FILTER (WHERE c.status = 'reversed'), 0) AS commission_reversed_rial
  FROM affiliate_commissions c
  LEFT JOIN invoices i ON i.payment_id = c.payment_id
  GROUP BY 1
)
SELECT a.code, a.display_name, a.status::text AS status, a.commission_percent,
       coalesce(refs.referees, 0) AS referees,
       coalesce(comm.paid_payments, 0) AS paid_payments,
       coalesce(comm.revenue_rial, 0) AS revenue_rial,
       coalesce(comm.commission_due_rial, 0) AS commission_due_rial,
       coalesce(comm.commission_paid_rial, 0) AS commission_paid_rial,
       coalesce(comm.commission_reversed_rial, 0) AS commission_reversed_rial
FROM affiliates a
LEFT JOIN refs ON refs.affiliate_id = a.id
LEFT JOIN comm ON comm.affiliate_id = a.id
ORDER BY revenue_rial DESC, a.code;
```

```sql
-- kpi: referral_acquisition_cost_30d
-- Cost of the program for referrals created in the last 30 days: reward tokens at cost
-- (token_cost_usd x fx_rate_rial_per_usd) plus non-reversed affiliate commissions, against the
-- pre-VAT revenue those referees generated.
WITH cfg AS (
  SELECT max((value #>> '{}')::numeric) FILTER (WHERE key = 'token_cost_usd')
       * max((value #>> '{}')::numeric) FILTER (WHERE key = 'fx_rate_rial_per_usd') AS token_cost_rial
  FROM pricing_config
), r AS (
  SELECT * FROM referrals WHERE created_at >= now() - interval '30 days'
), t AS (
  SELECT coalesce(sum(referee_reward_tokens), 0)
       + coalesce(sum(referrer_reward_tokens) FILTER (WHERE status = 'rewarded'), 0) AS tokens
  FROM r
), rev AS (
  SELECT coalesce(sum(i.subtotal_rial), 0) AS revenue_rial
  FROM invoices i JOIN r ON r.referee_id = i.user_id
), comm AS (
  SELECT coalesce(sum(c.amount_rial), 0) AS commission_rial
  FROM affiliate_commissions c JOIN payments p ON p.id = c.payment_id JOIN r ON r.referee_id = p.user_id
  WHERE c.status <> 'reversed'
)
SELECT t.tokens AS reward_tokens,
       round(t.tokens * coalesce(cfg.token_cost_rial, 0)) AS reward_cost_rial,
       comm.commission_rial,
       rev.revenue_rial AS referee_revenue_rial,
       round(100.0 * (t.tokens * coalesce(cfg.token_cost_rial, 0) + comm.commission_rial) / nullif(rev.revenue_rial, 0), 1) AS cost_pct_of_revenue
FROM t, cfg, rev, comm;
```

## ۶. رویدادها

| رویداد | ویژگی‌ها | زمان |
|---|---|---|
| `referral_signup` | `code`، `affiliate` (بولی) | ثبت‌نام با کد معتبر |
| `payment_succeeded` | `purpose`، `amount_rial` | اولین پرداخت معرفی‌شده (پاداش معرف از همین‌جا) |
| `page_view` | `path=/invite` | بازدید صفحهٔ دعوت (برای نرخ اشتراک‌گذاری) |

## ۷. آزمایش‌ها (پس از ۴ هفته داده)

1. هدیهٔ خوش‌آمد ۵ در برابر ۱۰ توکن (اثر بر نرخ فعال‌سازی و پرداخت ۳۰ روزه).
2. پاداش معرف توکنی در برابر یک ماه اشتراک حرفه‌ای (برای معرف‌های حرفه‌ای).
3. کمیسیون ۲۰٪ یک‌ساله در برابر ۳۰٪ شش‌ماهه برای همکاران.

قاعدهٔ توقف: اگر `cost_pct_of_revenue` دو ماه پیاپی بالای ۴۰٪ بود یا نرخ `rejected` بالای ۱۰٪، پاداش‌ها کاهش یا قواعد ضدتقلب سخت‌تر شود.
