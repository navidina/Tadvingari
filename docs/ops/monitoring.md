# پایش، هشدار و حاشیهٔ سود

منبع متریک‌ها: `tools/metrics-exporter` (پورت ۹۴۶۴؛ `GET /metrics` برای Prometheus، `GET /scale` برای KEDA). متریک‌های صف در هر scrape
از Redis خوانده می‌شوند؛ متریک‌های کسب‌وکار از Postgres می‌آیند و ۳۰ ثانیه کش می‌شوند (`METRICS_DB_CACHE_SEC`). اگر یکی از منابع
در دسترس نباشد، scrape شکست نمی‌خورد و `tadv_exporter_up{source}` صفر می‌شود.

## ۱. فهرست متریک‌ها

### صف (BullMQ)

| متریک | برچسب‌ها | معنا |
|---|---|---|
| `tadv_queue_jobs` | `queue`، `state` (waiting، prioritized، active، delayed، waiting-children، failed، completed) | تعداد کارها در هر وضعیت |
| `tadv_queue_backlog` | `queue` | waiting + prioritized — کارهایی که هنوز worker نگرفته |
| `tadv_queue_load` | `queue` | backlog + active — ورودی KEDA |
| `tadv_jobs_oldest_queued_seconds` | `queue` | سن قدیمی‌ترین کار `queued` در Postgres (۰ اگر نباشد) |

### رندر و هزینه

| متریک | برچسب‌ها | معنا |
|---|---|---|
| `tadv_render_output_minutes` | `window` (1h، 24h)، `quality` | دقیقهٔ ویدیوی رندرشدهٔ موفق در پنجره |
| `tadv_render_busy_seconds` | `window`، `quality` | ثانیه‌های رندر صرف‌شده برای رندرهای موفق |
| `tadv_render_cost_rial_per_minute` | `window` | هزینهٔ پردازش زمان مشغول به‌ازای هر دقیقهٔ خروجی = (ثانیهٔ مشغول ÷ ۳۶۰۰) × (قیمت ساعتی نود ÷ تعداد اسلات) ÷ دقیقهٔ خروجی؛ فقط وقتی `RENDER_NODE_RIAL_PER_HOUR` تنظیم شده |
| `tadv_jobs` | `window`، `type`، `status` | کارهای ساخته‌شده در پنجره به تفکیک وضعیت فعلی |

### هوش مصنوعی، توکن و پرداخت

| متریک | برچسب‌ها | معنا |
|---|---|---|
| `tadv_ai_tokens_charged` | `window`، `type` | توکن کسرشده برای کارهای موفق AI |
| `tadv_ai_provider_cost_usd` | `window`، `type` | هزینهٔ ارائه‌دهنده (دلار) |
| `tadv_ai_revenue_rial` | `window` | توکن × قیمت فهرست هر توکن (ریال) |
| `tadv_ai_gross_margin_ratio` | `window` | ۱ − (هزینهٔ دلاری × نرخ ارز) ÷ درآمد؛ هدف ≥ ۰٫۶ |
| `tadv_token_price_rial` | — | قیمت فعلی هر توکن از `pricing_config` (همان فرمول `priceTokenRial`) |
| `tadv_wallet_reserved_tokens` | — | توکن‌های رزروشدهٔ باز |
| `tadv_jobs_awaiting_confirmation` | — | کارهای پرهزینه منتظر تأیید کاربر |
| `tadv_payments_paid_rial` | `window`، `purpose` | پرداخت‌های موفق (ریال، با مالیات) |

### سلامت exporter

| متریک | برچسب‌ها | معنا |
|---|---|---|
| `tadv_exporter_up` | `source` (queue، db) | ۱ اگر آن منبع در همین scrape خوانده شد |
| `tadv_exporter_scrape_seconds` | — | زمان جمع‌آوری همین scrape |

### از منابع دیگر (پیشنهادی)

ingress-nginx (نرخ 5xx و تأخیر API)، kube-state-metrics (تعداد پاد، restart، OOMKilled)، node-exporter (CPU/رم/دیسک نودها)،
postgres_exporter و redis_exporter (اتصال‌ها، حافظهٔ Redis)، blackbox-exporter روی `/readyz` API و صفحهٔ اصلی وب از بیرون CDN.

## ۲. هشدارها (PrometheusRule)

```yaml
groups:
  - name: tadvingari
    rules:
      - alert: TadvExporterDown
        expr: max(tadv_exporter_up{source="queue"}) == 0 or absent(tadv_exporter_up)
        for: 2m
        labels: { severity: critical }
        annotations: { summary: "KEDA نمی‌تواند طول صف را ببیند؛ استخرها روی fallback هستند" }
      - alert: TadvDbMetricsDown
        expr: max(tadv_exporter_up{source="db"}) == 0
        for: 10m
        labels: { severity: warning }
      - alert: TadvRenderBacklogHigh
        expr: sum(tadv_queue_backlog{queue="render"}) > 20
        for: 10m
        labels: { severity: warning }
        annotations: { summary: "صف رندر ۱۰ دقیقه بالای ۲۰ کار است؛ سقف KEDA یا ظرفیت نودها را بررسی کنید" }
      - alert: TadvRenderWaitTooLong
        expr: max(tadv_jobs_oldest_queued_seconds{queue="render"}) > 900
        for: 5m
        labels: { severity: critical }
      - alert: TadvAiWaitTooLong
        expr: max(tadv_jobs_oldest_queued_seconds{queue="ai"}) > 300
        for: 5m
        labels: { severity: warning }
      - alert: TadvRenderFailureRate
        expr: |
          sum(tadv_jobs{window="1h",type="render",status="failed"})
            / clamp_min(sum(tadv_jobs{window="1h",type="render",status=~"succeeded|failed"}), 1) > 0.05
        for: 15m
        labels: { severity: critical }
        annotations: { summary: "بیش از ۵٪ رندرهای یک ساعت اخیر ناموفق‌اند" }
      - alert: TadvAiFailureRate
        expr: |
          sum(tadv_jobs{window="1h",type!="render",status="failed"})
            / clamp_min(sum(tadv_jobs{window="1h",type!="render",status=~"succeeded|failed"}), 1) > 0.10
        for: 15m
        labels: { severity: warning }
      - alert: TadvAiMarginBelowTarget
        expr: tadv_ai_gross_margin_ratio{window="24h"} < 0.6
        for: 1h
        labels: { severity: warning }
        annotations: { summary: "حاشیهٔ ناخالص AI در ۲۴ ساعت اخیر زیر ۶۰٪؛ نرخ ارز و قیمت توکن را بازبینی کنید" }
      - alert: TadvRenderCostPerMinuteHigh
        expr: tadv_render_cost_rial_per_minute{window="24h"} > 6000
        for: 2h
        labels: { severity: warning }
        annotations: { summary: "هزینهٔ پردازش هر دقیقه از بودجه (۶٬۰۰۰ ریال) بیشتر شده" }
      - alert: TadvReservationsPilingUp
        expr: tadv_wallet_reserved_tokens > 5000
        for: 30m
        labels: { severity: warning }
        annotations: { summary: "رزروهای توکن آزاد/تسویه نمی‌شوند؛ کارهای گیرکرده را بررسی کنید" }
      - alert: TadvNoPaymentsDuringDay
        expr: (sum(tadv_payments_paid_rial{window="1h"}) or on() vector(0)) == 0 and on() hour() >= 6 and on() hour() < 19
        for: 3h
        labels: { severity: warning }
        annotations: { summary: "۳ ساعت در روز (UTC) هیچ پرداخت موفقی ثبت نشده؛ درگاه و callback را بررسی کنید" }
```

`hour()` به UTC است؛ ۰۶ تا ۱۹ UTC تقریباً ۰۹:۳۰ تا ۲۲:۳۰ تهران است. آستانه‌ها پس از ۲ هفته دادهٔ واقعی بازتنظیم شوند.

## ۳. داشبوردها

**عملیات (هر ۳۰ ثانیه):**
- `sum by (queue) (tadv_queue_backlog)` و `sum by (queue, state) (tadv_queue_jobs)` — صف لحظه‌ای
- `tadv_jobs_oldest_queued_seconds` — بدترین زمان انتظار
- تعداد پاد هر استخر (`kube_deployment_status_replicas{deployment=~"worker-.*"}`) کنار `tadv_queue_load` — آیا KEDA به‌موقع واکنش می‌دهد؟
- نرخ شکست رندر و AI (عبارات هشدار بالا)
- 5xx و p95 تأخیر API از ingress

**مالی (روزانه):**
- `sum by (quality) (tadv_render_output_minutes{window="24h"})` — دقیقهٔ رندر به تفکیک کیفیت
- `tadv_render_cost_rial_per_minute{window="24h"}` — هزینهٔ پردازش زمان مشغول
- **بهره‌وری واقعی نودهای رندر** = `sum(tadv_render_busy_seconds{window="24h"}) / (تعداد اسلات × ۸۶۴۰۰)`؛ هزینهٔ کامل هر دقیقه = هزینهٔ زمان
  مشغول ÷ بهره‌وری + ذخیره و ترافیک (`docs/ops/scaling.md`)
- `tadv_ai_gross_margin_ratio`، `tadv_ai_revenue_rial`، `tadv_ai_provider_cost_usd` به تفکیک نوع
- `sum by (purpose) (tadv_payments_paid_rial{window="24h"})`

**محصول (هفتگی):** از SQLهای `docs/product/kpis.md` با `pnpm --filter @tadvingari/ops-check kpi --out kpi.md` (روی replica خواندنی).

## ۴. حاشیهٔ سود: تعاریف

| شاخص | فرمول | هدف |
|---|---|---|
| حاشیهٔ ناخالص AI (قیمت فهرست) | ۱ − Σ(هزینهٔ ارائه‌دهنده × نرخ ارز) ÷ Σ(توکن × قیمت هر توکن) | ≥ ۶۰٪ (فاز ۲)، ≥ ۶۵٪ (فاز ۳) |
| حاشیهٔ AI (نقدی) | با درآمد واقعی فاکتورها (تخفیف بسته‌ها لحاظ شده) — SQL `ai_gross_margin_cash` در `kpis.md` | گزارش ماهانه |
| هزینهٔ رندر هر کاربر رایگان | دقیقهٔ رندر رایگان × هزینهٔ کامل 720p هر دقیقه | ≤ ۱۵۰٬۰۰۰ ریال در ماه در بدترین حالت |
| پوشش هزینهٔ رندر پولی | درآمد اشتراک ÷ (دقیقهٔ رندر پولی × هزینهٔ کامل 1080p) | > ۱٫۵ |

اگر نرخ ارز بازار آزاد بیش از `fx_buffer` (۱۵٪) از `fx_rate_rial_per_usd` در `pricing_config` فاصله گرفت، قیمت توکن را به‌روز کنید
(`docs/product/pricing-model.md`، بخش بازبینی ماهانه). متریک `tadv_token_price_rial` بلافاصله قیمت جدید را نشان می‌دهد.

## ۵. لاگ‌ها

API و worker لاگ JSON با pino می‌نویسند (`LOG_LEVEL`). در Kubernetes با Loki یا ELK داخلی جمع‌آوری کنید؛ شمارهٔ موبایل، کد یک‌بارمصرف و
کلیدها نباید در لاگ بیایند (در بازبینی کد بررسی شود). نگه‌داری لاگ: ۳۰ روز (لاگ‌های امنیتی در `audit_log` جداگانه، ۱۲ ماه).
