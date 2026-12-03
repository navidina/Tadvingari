# شاخص‌های کلیدی موفقیت (KPI) — تعریف دقیق و کوئری‌ها

این سند هر شاخص جدول KPI رودمپ (`docs/roadmap-fa.md`) را به یک تعریف دقیق و یک کوئری SQL روی
اسکیمای Drizzle ما (`packages/db/src/schema/*`، مایگریشن `packages/db/migrations`) تبدیل می‌کند.
همهٔ کوئری‌های این فایل در تست `tools/ops-check` روی یک پایگاه‌دادهٔ آزمایشی مایگریت‌شده اجرا و
با دادهٔ نمونه سنجیده می‌شوند؛ پس اگر اسکیما تغییر کند و کوئری‌ها خراب شوند، تست شکست می‌خورد.

## قراردادهای مشترک

- **منطقهٔ زمانی:** `Asia/Tehran`. **هفته از شنبه شروع می‌شود.** شروع هفته با این عبارت محاسبه می‌شود
  (چون `date_trunc('week')` دوشنبه را برمی‌گرداند، دو روز جابه‌جا می‌کنیم):
  `(date_trunc('week', (ts AT TIME ZONE 'Asia/Tehran') + interval '2 days') - interval '2 days')::date`
- **کاربر واقعی:** `users.role = 'user'` و `users.status = 'active'` (ادمین‌ها و حساب‌های حذف‌شده شمرده نمی‌شوند).
- **فعالیت:** هر رویداد `analytics_events` با `user_id` غیرتهی به‌جز `page_view`، یا ساخت هر کار (`jobs.created_at`).
  این تعریف عمداً «باز کردن پروژه»، «آپلود»، «درخواست زیرنویس» و «خروجی» را فعالیت می‌داند ولی بازدید صرف صفحه را نه.
- **ویدیوی خروجی:** کار `jobs.type = 'render'` با `status = 'succeeded'`. چند بار رندر یک نسخهٔ یکسان از یک
  پروژه فقط یک خروجی حساب می‌شود (کلید یکتا: `project_id` + `input->>'versionId'`).
- اعداد گزارش‌ها برای کاربر با ارقام فارسی نمایش داده می‌شوند؛ خود کوئری‌ها عدد خام برمی‌گردانند.
- برای اجرا: `psql "$DATABASE_URL" -f <file>` یا داشبورد Metabase/Grafana روی یک replica فقط‌خواندنی.

## اهداف (از رودمپ)

| شاخص | کلید | پایان فاز ۰ | پایان فاز ۱ | پایان فاز ۲ | پایان فاز ۳ |
|---|---|---|---|---|---|
| ثبت‌نام در لیست انتظار / کاربر ثبت‌نامی | `waitlist_size` | ۵۰۰ | ۵٬۰۰۰ | ۲۰٬۰۰۰ | ۶۰٬۰۰۰ |
| کاربر فعال هفتگی | `wau` | — | ۱٬۰۰۰ | ۴٬۰۰۰ | ۱۲٬۰۰۰ |
| ویدیوی خروجی در هفته (**شاخص ستارهٔ قطبی**) | `weekly_exported_videos` | — | ۲٬۰۰۰ | ۱۰٬۰۰۰ | ۴۰٬۰۰۰ |
| نگهداشت هفتهٔ دوم | `week2_retention` | — | ۳۰٪ | ۳۵٪ | ۴۰٪ |
| کاربر پرداخت‌کننده | `paying_users` | ۱۰ آمادهٔ پیش‌خرید | ۵۰ | ۵٪ کاربران فعال | ۶٪ کاربران فعال |
| حاشیهٔ ناخالص عملیات AI | `ai_gross_margin` | — | — | ۶۰٪ | ۶۵٪ |
| مشتری کسب‌وکاری | `business_customers` | — | — | ۵ | ۲۰ |

---

## ۱. ویدیوی خروجی در هفته (شاخص ستارهٔ قطبی)

**تعریف:** تعداد نسخه‌های یکتای پروژه که در هفتهٔ شمسی (شنبه تا جمعه، به وقت تهران) با موفقیت رندر
نهایی شده‌اند. خروجی‌های API رندر (کسب‌وکارها) جدا هم گزارش می‌شوند تا رشد درون‌برنامه‌ای با
خروجی‌های خودکار مخلوط نشود. هفتهٔ جاری ناقص است؛ برای مقایسه از آخرین هفتهٔ کامل استفاده کنید.

```sql
-- kpi: weekly_exported_videos
WITH renders AS (
  SELECT
    j.user_id,
    j.api_key_id,
    coalesce(j.project_id::text, '') || ':' || coalesce(j.input->>'versionId', j.id::text) AS export_key,
    (date_trunc('week', (j.finished_at AT TIME ZONE 'Asia/Tehran') + interval '2 days') - interval '2 days')::date AS week_start
  FROM jobs j
  WHERE j.type = 'render'
    AND j.status = 'succeeded'
    AND j.finished_at >= now() - interval '12 weeks'
)
SELECT
  week_start,
  count(DISTINCT export_key) AS exported_videos,
  count(DISTINCT export_key) FILTER (WHERE api_key_id IS NULL) AS exported_in_app,
  count(DISTINCT export_key) FILTER (WHERE api_key_id IS NOT NULL) AS exported_via_api,
  count(*) AS render_jobs,
  count(DISTINCT user_id) AS exporting_users
FROM renders
GROUP BY week_start
ORDER BY week_start;
```

## ۲. کاربر فعال هفتگی (WAU)

**تعریف:** تعداد کاربران واقعی یکتا که در ۷ روز گذشته دست‌کم یک «فعالیت» (تعریف بالا) داشته‌اند.
نسخهٔ سری زمانی، همین را برای هر هفتهٔ شمسی می‌شمارد.

```sql
-- kpi: wau
WITH activity AS (
  SELECT e.user_id FROM analytics_events e
  WHERE e.user_id IS NOT NULL AND e.event <> 'page_view' AND e.ts >= now() - interval '7 days'
  UNION
  SELECT j.user_id FROM jobs j
  WHERE j.user_id IS NOT NULL AND j.created_at >= now() - interval '7 days'
)
SELECT count(*) AS wau
FROM activity a
JOIN users u ON u.id = a.user_id
WHERE u.role = 'user' AND u.status = 'active';
```

```sql
-- kpi: wau_weekly
WITH activity AS (
  SELECT e.user_id, e.ts FROM analytics_events e
  WHERE e.user_id IS NOT NULL AND e.event <> 'page_view' AND e.ts >= now() - interval '12 weeks'
  UNION ALL
  SELECT j.user_id, j.created_at FROM jobs j
  WHERE j.user_id IS NOT NULL AND j.created_at >= now() - interval '12 weeks'
)
SELECT
  (date_trunc('week', (a.ts AT TIME ZONE 'Asia/Tehran') + interval '2 days') - interval '2 days')::date AS week_start,
  count(DISTINCT a.user_id) AS active_users
FROM activity a
JOIN users u ON u.id = a.user_id
WHERE u.role = 'user' AND u.status = 'active'
GROUP BY 1
ORDER BY 1;
```

## ۳. نگهداشت هفتهٔ دوم

**تعریف:** از کاربرانی که در یک هفتهٔ شمسی ثبت‌نام کرده‌اند (هم‌گروه)، چند درصد در **روزهای ۷ تا ۱۳**
پس از لحظهٔ ثبت‌نام خودشان فعالیت داشته‌اند. فقط هم‌گروه‌هایی گزارش می‌شوند که همهٔ اعضایشان دست‌کم
۱۴ روز از ثبت‌نامشان گذشته باشد (هم‌گروه کامل).

```sql
-- kpi: week2_retention
WITH cohort AS (
  SELECT
    u.id AS user_id,
    u.created_at,
    (date_trunc('week', (u.created_at AT TIME ZONE 'Asia/Tehran') + interval '2 days') - interval '2 days')::date AS cohort_week
  FROM users u
  WHERE u.role = 'user'
    AND u.created_at >= now() - interval '14 weeks'
    AND u.created_at < now() - interval '14 days'
),
activity AS (
  SELECT e.user_id, e.ts FROM analytics_events e
  WHERE e.user_id IS NOT NULL AND e.event <> 'page_view' AND e.ts >= now() - interval '14 weeks'
  UNION ALL
  SELECT j.user_id, j.created_at FROM jobs j
  WHERE j.user_id IS NOT NULL AND j.created_at >= now() - interval '14 weeks'
),
retained AS (
  SELECT c.user_id, c.cohort_week,
    EXISTS (
      SELECT 1 FROM activity a
      WHERE a.user_id = c.user_id
        AND a.ts >= c.created_at + interval '7 days'
        AND a.ts < c.created_at + interval '14 days'
    ) AS active_week2
  FROM cohort c
)
SELECT
  cohort_week,
  count(*) AS signups,
  count(*) FILTER (WHERE active_week2) AS retained_week2,
  round(100.0 * count(*) FILTER (WHERE active_week2) / count(*), 1) AS week2_retention_pct
FROM retained
GROUP BY cohort_week
ORDER BY cohort_week;
```

## ۴. کاربر پرداخت‌کننده

**تعریف:** کاربر واقعی یکتا که در ۳۰ روز گذشته دست‌کم یک پرداخت موفق (`payments.status = 'paid'`)
داشته، یا اشتراک فعال دارد (شخصی، یا مالک تیمی با اشتراک فعال). از فاز ۲ هدف به صورت درصدی از
WAU بیان شده، پس نسبت هم برگردانده می‌شود.
در فاز ۰ (پیش از وجود درگاه)، «آمادهٔ پیش‌خرید» از برگهٔ مصاحبه‌ها و فرم لیست انتظار شمرده می‌شود
(`docs/product/phase-gates.md`).

```sql
-- kpi: paying_users
WITH payers AS (
  SELECT p.user_id FROM payments p
  WHERE p.status = 'paid' AND p.paid_at >= now() - interval '30 days' AND p.user_id IS NOT NULL
  UNION
  SELECT s.user_id FROM subscriptions s
  WHERE s.owner_type = 'user' AND s.status IN ('active', 'past_due') AND s.current_period_end > now()
  UNION
  SELECT tm.user_id FROM subscriptions s
  JOIN team_members tm ON tm.team_id = s.team_id AND tm.role = 'owner'
  WHERE s.owner_type = 'team' AND s.status IN ('active', 'past_due') AND s.current_period_end > now()
),
real_payers AS (
  SELECT p.user_id FROM payers p JOIN users u ON u.id = p.user_id
  WHERE u.role = 'user' AND u.status = 'active'
),
active AS (
  SELECT e.user_id FROM analytics_events e
  WHERE e.user_id IS NOT NULL AND e.event <> 'page_view' AND e.ts >= now() - interval '7 days'
  UNION
  SELECT j.user_id FROM jobs j WHERE j.user_id IS NOT NULL AND j.created_at >= now() - interval '7 days'
),
wau AS (
  SELECT count(*) AS n FROM active a JOIN users u ON u.id = a.user_id WHERE u.role = 'user' AND u.status = 'active'
)
SELECT
  (SELECT count(*) FROM real_payers) AS paying_users,
  (SELECT n FROM wau) AS wau,
  round(100.0 * (SELECT count(*) FROM real_payers) / nullif((SELECT n FROM wau), 0), 1) AS paying_pct_of_wau;
```

## ۵. حاشیهٔ ناخالص عملیات AI

دو نسخه نگه می‌داریم؛ تصمیم‌های قیمت‌گذاری بر اساس نسخهٔ «الف» گرفته می‌شود و نسخهٔ «ب» کنترل نقدی است.

**الف) حاشیه با قیمت فهرست (اقتصاد واحد):** برای کارهای AI موفق ۳۰ روز گذشته،
درآمد = توکن‌های کسرشده × قیمت ریالی هر توکن از `pricing_config`
(`token_cost_usd × fx_rate_rial_per_usd × (1 + fx_buffer) × margin`، رو به بالا تا تومان کامل؛ همان
`priceTokenRial` کد)، هزینه = `provider_cost_usd × fx_rate_rial_per_usd`.
حاشیه = ۱ − هزینه ÷ درآمد. کارهای بی‌هزینه‌ی توکنی (توکن ۰) در درآمد صفرند و حاشیه را پایین می‌آورند —
این عمدی است. ردیف `type IS NULL` جمع کل است.

```sql
-- kpi: ai_gross_margin
WITH cfg AS (
  SELECT
    max((value #>> '{}')::numeric) FILTER (WHERE key = 'token_cost_usd') AS token_cost_usd,
    max((value #>> '{}')::numeric) FILTER (WHERE key = 'fx_rate_rial_per_usd') AS fx,
    max((value #>> '{}')::numeric) FILTER (WHERE key = 'fx_buffer') AS fx_buffer,
    max((value #>> '{}')::numeric) FILTER (WHERE key = 'margin') AS margin
  FROM pricing_config
),
price AS (
  SELECT ceil(token_cost_usd * fx * (1 + fx_buffer) * margin / 10) * 10 AS rial_per_token, fx FROM cfg
),
ai AS (
  SELECT j.type::text AS type, j.tokens_charged, coalesce(j.provider_cost_usd, 0) AS cost_usd
  FROM jobs j
  WHERE j.type <> 'render' AND j.status = 'succeeded' AND j.finished_at >= now() - interval '30 days'
)
SELECT
  ai.type,
  count(*) AS jobs,
  sum(ai.tokens_charged) AS tokens,
  sum(ai.tokens_charged) * max(price.rial_per_token) AS revenue_rial,
  round(sum(ai.cost_usd) * max(price.fx)) AS provider_cost_rial,
  round(1 - (sum(ai.cost_usd) * max(price.fx)) / nullif(sum(ai.tokens_charged) * max(price.rial_per_token), 0), 4) AS gross_margin
FROM ai CROSS JOIN price
GROUP BY ROLLUP (ai.type)
ORDER BY ai.type NULLS LAST;
```

**ب) حاشیهٔ نقدی ماه:** فروش بدون مالیات (`invoices.subtotal_rial`) بسته‌های توکن و اشتراک‌ها در ۳۰ روز
گذشته در برابر کل هزینهٔ ارائه‌دهندگان AI در همان بازه. چون توکن‌های هدیه و فروخته‌شده‌ی مصرف‌نشده
را در نظر نمی‌گیرد، نوسان دارد و فقط روند آن مهم است.

```sql
-- kpi: ai_gross_margin_cash
WITH cfg AS (
  SELECT max((value #>> '{}')::numeric) FILTER (WHERE key = 'fx_rate_rial_per_usd') AS fx FROM pricing_config
),
revenue AS (
  SELECT coalesce(sum(i.subtotal_rial), 0) AS rial
  FROM payments p JOIN invoices i ON i.payment_id = p.id
  WHERE p.status = 'paid' AND p.purpose IN ('token_package', 'subscription') AND p.paid_at >= now() - interval '30 days'
),
cost AS (
  SELECT coalesce(sum(j.provider_cost_usd), 0) AS usd
  FROM jobs j WHERE j.type <> 'render' AND j.finished_at >= now() - interval '30 days'
)
SELECT
  revenue.rial AS revenue_rial,
  round(cost.usd * cfg.fx) AS provider_cost_rial,
  round(1 - (cost.usd * cfg.fx) / nullif(revenue.rial, 0), 4) AS cash_gross_margin
FROM revenue, cost, cfg;
```

## ۶. مشتری کسب‌وکاری

**تعریف:** تعداد حساب‌های یکتا (تیم یا کاربر) با اشتراک فعال پلن `business`. ستون دوم تیم‌هایی را
می‌شمارد که در ۳۰ روز گذشته از API رندر استفاده کرده‌اند (نشانهٔ ادغام واقعی).

```sql
-- kpi: business_customers
WITH active_business AS (
  SELECT 'team:' || s.team_id::text AS account FROM subscriptions s
  WHERE s.plan_id = 'business' AND s.owner_type = 'team' AND s.status IN ('active', 'past_due') AND s.current_period_end > now()
  UNION
  SELECT 'user:' || s.user_id::text FROM subscriptions s
  WHERE s.plan_id = 'business' AND s.owner_type = 'user' AND s.status IN ('active', 'past_due') AND s.current_period_end > now()
)
SELECT
  (SELECT count(*) FROM active_business) AS business_customers,
  (SELECT count(DISTINCT j.team_id) FROM jobs j
    WHERE j.api_key_id IS NOT NULL AND j.type = 'render' AND j.status = 'succeeded'
      AND j.finished_at >= now() - interval '30 days') AS api_active_teams;
```

## ۷. اندازهٔ لیست انتظار / کاربر ثبت‌نامی

**تعریف:** در فاز ۰ تعداد ثبت‌نام‌های لیست انتظار؛ از فاز ۱ به بعد تعداد کاربران ثبت‌نامی واقعی.
هر دو همراه با منبع جذب (`waitlist_entries.source` و `utm`) گزارش می‌شوند تا کانال‌ها مقایسه شوند.

```sql
-- kpi: waitlist_size
SELECT
  (SELECT count(*) FROM waitlist_entries) AS waitlist_entries,
  (SELECT count(*) FROM waitlist_entries WHERE created_at >= now() - interval '7 days') AS waitlist_last_7d,
  (SELECT count(*) FROM users WHERE role = 'user' AND status <> 'deleted') AS registered_users,
  (SELECT count(*) FROM waitlist_entries w WHERE EXISTS (SELECT 1 FROM users u WHERE u.phone = w.phone)) AS waitlist_converted,
  (SELECT count(*) FROM waitlist_entries WHERE presale) AS waitlist_presale;
```

```sql
-- kpi: waitlist_by_source
SELECT
  coalesce(nullif(w.source, ''), w.utm->>'utm_source', 'direct') AS source,
  count(*) AS entries,
  count(*) FILTER (WHERE w.created_at >= now() - interval '7 days') AS last_7d
FROM waitlist_entries w
GROUP BY 1
ORDER BY entries DESC;
```

---

## شاخص‌های کمکی (سلامت قیف)

```sql
-- kpi: activation_funnel_30d
WITH signups AS (
  SELECT u.id, u.created_at FROM users u
  WHERE u.role = 'user' AND u.created_at >= now() - interval '30 days'
)
SELECT
  count(*) AS signups,
  count(*) FILTER (WHERE EXISTS (SELECT 1 FROM analytics_events e WHERE e.user_id = s.id AND e.event = 'asset_uploaded')) AS uploaded,
  count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jobs j WHERE j.user_id = s.id AND j.type = 'transcribe' AND j.status = 'succeeded')) AS transcribed,
  count(*) FILTER (WHERE EXISTS (SELECT 1 FROM jobs j WHERE j.user_id = s.id AND j.type = 'render' AND j.status = 'succeeded')) AS exported,
  count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM jobs j WHERE j.user_id = s.id AND j.type = 'render' AND j.status = 'succeeded'
      AND j.finished_at < s.created_at + interval '1 day')) AS exported_first_day
FROM signups s;
```

```sql
-- kpi: render_minutes_30d
SELECT
  coalesce(j.input->>'quality', 'unknown') AS quality,
  count(*) AS renders,
  round(sum((j.output->>'durationSec')::numeric) / 60, 1) AS output_minutes,
  round(avg((j.output->>'renderMs')::numeric / 1000 / nullif((j.output->>'durationSec')::numeric, 0)), 2) AS avg_realtime_factor,
  round(100.0 * count(*) FILTER (WHERE (j.input->>'watermark')::boolean) / count(*), 1) AS watermarked_pct
FROM jobs j
WHERE j.type = 'render' AND j.status = 'succeeded' AND j.finished_at >= now() - interval '30 days'
GROUP BY 1
ORDER BY 1;
```

## رویدادهای تحلیلی لازم

شاخص‌های بالا به جدول‌های عملیاتی (`jobs`، `payments`، `subscriptions`، `users`، `waitlist_entries`) تکیه
دارند تا با از دست رفتن رویدادها مخدوش نشوند. رویدادهای `analytics_events` (فهرست در
`packages/shared/src/analytics.ts`) برای «فعالیت» و قیف لازم‌اند؛ کمینهٔ لازم:
`login`، `project_opened`، `asset_uploaded`، `template_applied`، `export_started`، `export_completed`، `video_exported`،
`payment_succeeded`، `waitlist_joined`، `referral_signup`. هر رویداد `user_id` (یا `anonymous_id` پیش از
ورود) و `ts` سمت سرور دارد؛ زمان سمت کاربر قابل اعتماد نیست.
