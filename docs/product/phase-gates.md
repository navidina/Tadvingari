# دروازه‌های فاز (Phase Gates)

رودمپ می‌گوید: «اگر معیار دروازه‌ای برآورده نشود، فاز بعدی شروع نمی‌شود و همان فاز اصلاح می‌شود.»
این سند معیار هر دروازه، روش اندازه‌گیری، مالک و شیوهٔ تصمیم را مشخص می‌کند. تعریف دقیق شاخص‌های
اصلی و کوئری‌هایشان در `docs/product/kpis.md` است؛ کوئری‌های اختصاصی دروازه‌ها پایین همین سند آمده و
مانند kpis.md در تست `tools/ops-check` اجرا می‌شوند.

## قواعد تصمیم

- جلسهٔ دروازه در هفتهٔ آخر هر فاز با حضور بنیان‌گذار/مدیر محصول، مسئول فنی و مسئول رشد برگزار می‌شود.
- هر معیار یکی از سه وضعیت را می‌گیرد: **سبز** (برآورده)، **زرد** (کمتر از ۲۰٪ فاصله با هدف و روند رو به
  بهبود)، **قرمز**. فاز بعد فقط وقتی شروع می‌شود که همهٔ معیارهای «الزامی» سبز باشند و حداکثر یک معیار
  «الزامی» زرد باشد که برنامهٔ اصلاح زمان‌دار دارد.
- عددها از کوئری‌های همین مخزن روی replica فقط‌خواندنی گرفته می‌شوند و خروجی خام کوئری‌ها به صورت‌جلسه
  پیوست می‌شود. اعداد دستی (مصاحبه‌ها، پیش‌خرید) با برگهٔ منبع پیوست می‌شوند.
- اگر دروازه رد شد: حداکثر ۴ هفته اصلاح، سپس جلسهٔ دوباره. دو بار رد شدن پشت‌سرهم یعنی بازنگری فرضیه
  (قیمت، مخاطب یا دامنهٔ محصول) پیش از هر توسعهٔ جدید.

## دروازهٔ ۰ ← ۱ (پایان دی؛ شروع MVP)

| معیار | آستانه | الزامی؟ | منبع اندازه‌گیری |
|---|---|---|---|
| مصاحبه‌های انجام‌شده | ۲۰ (دست‌کم ۸ کسب‌وکار و ۸ تولیدکننده) | بله | برگهٔ سنتز `docs/research/interview-synthesis-template.md` |
| تمایل به پرداخت | ≥ ۴۰٪ مصاحبه‌شوندگان «حتماً/احتمالاً» برای زیرنویس + موشن فارسی پول می‌دهند | بله | سؤال‌های بخش «تمایل به پرداخت» راهنمای مصاحبه |
| آمادهٔ پیش‌خرید | ۱۰ نفر با تعهد مکتوب یا پرداخت بیعانه | بله | برگهٔ سنتز + `waitlist_entries` (کوئری `gate0_presale_intent`) |
| لیست انتظار | ۵۰۰ ثبت‌نام | خیر (زرد هم قابل قبول) | کوئری `waitlist_size` |
| کیفیت رندر فارسی | ۱۰ کامپوزیشن آزمایشی با وزیرمتن، شبنم، ساحل و صمیم بدون خطای شکل‌دهی، نیم‌فاصله و ارقام | بله | بنچمارک `tools/render-benchmark` + بازبینی چشمی (چک‌لیست پایین) |
| هزینهٔ رندر | عدد ریالی هر دقیقهٔ 720p و 1080p روی سرور داخلی ثبت شده و هزینهٔ ماهانهٔ کاربر رایگان (۳۰ دقیقه) ≤ ۵٪ قیمت ماهانهٔ پلن حرفه‌ای | بله | `docs/research/render-benchmark.md` + `tools/render-benchmark cost` |
| موتور زیرنویس | یک موتور انتخاب شده با WER ≤ ۲۵٪ روی ۲۰ نمونهٔ واقعی (پس از نرمال‌سازی) و برتری معنادار یا هزینهٔ کمتر از رقیب | بله | `tools/stt-eval score` و `docs/research/stt-evaluation.md` |
| بررسی حقوقی | HyperFrames، فونت‌ها، GSAP و مدل‌های گفتار تأیید شده؛ پیش‌نویس شرایط و حریم خصوصی آماده | بله | `docs/legal/licenses.md` |

چک‌لیست بازبینی چشمی رندر فارسی (برای هر ۱۰ کامپوزیشن): اتصال درست حروف؛ نیم‌فاصله در «می‌خواهیم» و
«کتاب‌ها»؛ ارقام فارسی؛ جهت درست متن مخلوط فارسی/انگلیسی (مثلاً «اینستاگرام Instagram»)؛ نشانه‌های
نگارشی در انتهای سطر راست‌به‌چپ؛ کشیدگی/اعراب؛ شکستن سطر بدون جدا شدن پسوند.

## دروازهٔ ۱ ← ۲ (پایان فروردین؛ بعد از بتای نوروز)

| معیار | آستانه | الزامی؟ | کوئری |
|---|---|---|---|
| WAU | ۱٬۰۰۰ | بله | `wau` |
| ویدیوی خروجی در هفته | ۲٬۰۰۰ (آخرین هفتهٔ کامل) | بله | `weekly_exported_videos` |
| نگهداشت هفتهٔ دوم | ۳۰٪ (میانگین دو هم‌گروه آخر کامل) | بله | `week2_retention` |
| کاربر پرداخت‌کننده | ۵۰ | بله | `paying_users` |
| نرخ موفقیت رندر | ≥ ۹۸٪ کارهای رندر نهایی | بله | `gate_render_reliability` |
| انتظار در صف رندر | p95 ≤ ۵ دقیقه برای رایگان، ≤ ۱ دقیقه برای حرفه‌ای | خیر | `gate_render_reliability` |
| تبدیل آپلود به خروجی | ≥ ۴۰٪ کاربرانی که آپلود کرده‌اند در همان هفته خروجی گرفته‌اند | خیر | `gate_event_funnel_weekly` |
| هزینهٔ واقعی رندر | هزینهٔ واقعی هر دقیقه (از کارهای واقعی) ≤ ۱٫۲ × عدد بنچمارک فاز ۰ | بله | `render_minutes_30d` + متریک `tadv_render_cost_rial_per_minute` (`docs/ops/monitoring.md`) |

## دروازهٔ ۲ ← ۳ (پایان تیر)

| معیار | آستانه | الزامی؟ | کوئری |
|---|---|---|---|
| حاشیهٔ ناخالص AI (قیمت فهرست) | ≥ ۶۰٪ در ۳۰ روز اخیر و هیچ عملیاتی زیر ۴۰٪ | بله | `ai_gross_margin` |
| کاربر پرداخت‌کننده | ≥ ۵٪ WAU | بله | `paying_users` |
| WAU / خروجی هفتگی | ۴٬۰۰۰ / ۱۰٬۰۰۰ | بله | `wau`، `weekly_exported_videos` |
| نگهداشت هفتهٔ دوم | ۳۵٪ | بله | `week2_retention` |
| مشتری کسب‌وکاری | ۵ | بله | `business_customers` |
| بازگشت توکن به‌خاطر خطا | ≤ ۳٪ توکن‌های رزروشده | خیر | `gate_ai_refund_rate` |
| مصرف توکن هدیه | ≥ ۳۰٪ کاربران فعال دست‌کم یک عملیات AI در ماه | خیر | `gate_ai_adoption` |

## پایان فاز ۳ (آذر؛ آمادگی جذب سرمایه)

WAU ۱۲٬۰۰۰، خروجی هفتگی ۴۰٬۰۰۰، نگهداشت هفتهٔ دوم ۴۰٪، پرداخت‌کننده ۶٪ WAU، حاشیهٔ AI ۶۵٪،
۲۰ مشتری کسب‌وکاری، درآمد تکرارشونده (اشتراک) ≥ ۵۰٪ کل فروش ماه (`gate_recurring_revenue_share`).

---

## کوئری‌های دروازه

```sql
-- gate: gate0_presale_intent
-- Waitlist entries that ticked «آماده‌ام پیش‌خرید کنم» on the landing form (waitlist_entries.presale,
-- migration 0003; older rows that wrote it into note/utm are still counted).
SELECT count(*) AS presale_intent
FROM waitlist_entries w
WHERE w.presale OR w.note ILIKE '%presale%' OR w.note LIKE '%پیش‌خرید%' OR (w.utm ? 'presale');
```

```sql
-- gate: gate_render_reliability
WITH r AS (
  SELECT
    j.status,
    j.priority,
    extract(epoch FROM (j.started_at - j.created_at)) AS wait_sec
  FROM jobs j
  WHERE j.type = 'render' AND j.created_at >= now() - interval '7 days'
    AND j.status IN ('succeeded', 'failed')
)
SELECT
  count(*) AS finished_renders,
  round(100.0 * count(*) FILTER (WHERE status = 'succeeded') / nullif(count(*), 0), 2) AS success_pct,
  round((percentile_cont(0.95) WITHIN GROUP (ORDER BY wait_sec) FILTER (WHERE priority >= 10))::numeric, 1) AS p95_wait_sec_standard,
  round((percentile_cont(0.95) WITHIN GROUP (ORDER BY wait_sec) FILTER (WHERE priority < 10))::numeric, 1) AS p95_wait_sec_priority
FROM r;
```

اولویت‌ها از `@tadvingari/queue` می‌آیند (`PRIORITY.high = 1` برای حرفه‌ای/کسب‌وکار، `normal = 10`، `low = 20`).

```sql
-- gate: gate_event_funnel_weekly
-- Event-based funnel per Saturday-start week: who uploaded, applied a template, started and completed an export.
WITH ev AS (
  SELECT
    e.user_id,
    e.event,
    (date_trunc('week', (e.ts AT TIME ZONE 'Asia/Tehran') + interval '2 days') - interval '2 days')::date AS week_start
  FROM analytics_events e
  WHERE e.user_id IS NOT NULL
    AND e.ts >= now() - interval '8 weeks'
    AND e.event IN ('asset_uploaded', 'template_applied', 'export_started', 'export_completed')
)
SELECT
  week_start,
  count(DISTINCT user_id) FILTER (WHERE event = 'asset_uploaded') AS uploaders,
  count(DISTINCT user_id) FILTER (WHERE event = 'template_applied') AS template_users,
  count(DISTINCT user_id) FILTER (WHERE event = 'export_started') AS export_starters,
  count(DISTINCT user_id) FILTER (WHERE event = 'export_completed') AS exporters,
  round(100.0 * count(DISTINCT user_id) FILTER (WHERE event = 'export_completed')
        / nullif(count(DISTINCT user_id) FILTER (WHERE event = 'asset_uploaded'), 0), 1) AS upload_to_export_pct
FROM ev
GROUP BY week_start
ORDER BY week_start;
```

```sql
-- gate: gate_template_usage
-- Which templates drive exports (template id in props.templateId of template_applied).
SELECT
  e.props->>'templateId' AS template_id,
  count(*) AS applications,
  count(DISTINCT e.user_id) AS users
FROM analytics_events e
WHERE e.event = 'template_applied' AND e.ts >= now() - interval '30 days'
GROUP BY 1
ORDER BY applications DESC
LIMIT 20;
```

```sql
-- gate: gate_ai_refund_rate
SELECT
  coalesce(sum(r.amount), 0) AS reserved_tokens,
  coalesce(sum(r.amount) FILTER (WHERE r.status = 'released'), 0) AS released_tokens,
  round(100.0 * coalesce(sum(r.amount) FILTER (WHERE r.status = 'released'), 0) / nullif(sum(r.amount), 0), 2) AS refund_pct
FROM token_reservations r
WHERE r.created_at >= now() - interval '30 days';
```

```sql
-- gate: gate_ai_adoption
WITH active AS (
  SELECT e.user_id FROM analytics_events e
  WHERE e.user_id IS NOT NULL AND e.event <> 'page_view' AND e.ts >= now() - interval '30 days'
  UNION
  SELECT j.user_id FROM jobs j WHERE j.user_id IS NOT NULL AND j.created_at >= now() - interval '30 days'
),
ai_users AS (
  SELECT DISTINCT j.user_id FROM jobs j
  WHERE j.type <> 'render' AND j.status = 'succeeded' AND j.created_at >= now() - interval '30 days'
)
SELECT
  count(*) AS active_users_30d,
  count(*) FILTER (WHERE a.user_id IN (SELECT user_id FROM ai_users)) AS ai_users_30d,
  round(100.0 * count(*) FILTER (WHERE a.user_id IN (SELECT user_id FROM ai_users)) / nullif(count(*), 0), 1) AS ai_adoption_pct
FROM active a
JOIN users u ON u.id = a.user_id
WHERE u.role = 'user';
```

```sql
-- gate: gate_recurring_revenue_share
SELECT
  coalesce(sum(p.amount_rial), 0) AS paid_rial_30d,
  coalesce(sum(p.amount_rial) FILTER (WHERE p.purpose = 'subscription'), 0) AS subscription_rial_30d,
  round(100.0 * coalesce(sum(p.amount_rial) FILTER (WHERE p.purpose = 'subscription'), 0) / nullif(sum(p.amount_rial), 0), 1) AS recurring_pct
FROM payments p
WHERE p.status = 'paid' AND p.paid_at >= now() - interval '30 days';
```

```sql
-- gate: gate_events_vs_jobs_consistency
-- Instrumentation check: export_completed events vs succeeded render jobs in the last 7 days (should be within ~2 %).
SELECT
  (SELECT count(*) FROM analytics_events WHERE event = 'export_completed' AND ts >= now() - interval '7 days') AS export_events,
  (SELECT count(*) FROM jobs WHERE type = 'render' AND status = 'succeeded' AND api_key_id IS NULL
     AND finished_at >= now() - interval '7 days') AS render_jobs;
```

## رویدادهای مورد نیاز برای دروازه‌ها

| رویداد | `props` لازم | استفاده |
|---|---|---|
| `waitlist_joined` | `source`, `presale` (بولی) | لیست انتظار، پیش‌خرید |
| `asset_uploaded` | `kind`, `durationSec` | قیف فعال‌سازی |
| `template_applied` | `templateId`, `kind` | محبوبیت قالب‌ها |
| `export_started` / `export_completed` / `export_failed` | `jobId`, `quality`, `watermark` | قیف خروجی، سازگاری با جدول jobs |
| `video_exported` | `jobId`, `projectId`, `quality`, `durationSec`, `viaApi` | رویداد ستارهٔ قطبی «ویدیوی خروجی» (همراه `export_completed` از worker) |
| `ai_job_requested` / `ai_job_succeeded` / `ai_job_failed` | `jobId`, `op`, `tokens` | پذیرش AI |
| `payment_succeeded` / `subscription_started` | `purpose`, `amountRial` | پرداخت |
| `referral_signup` | `code`, `affiliate` (بولی) | برنامهٔ معرفی (`docs/product/growth-referral.md`) |
