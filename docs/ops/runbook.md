# دفترچهٔ عملیات (Runbook)

مخاطب: مهندس آنکال. فرض: Kubernetes با `deploy/k8s` (namespace `tadvingari`)؛ برای نصب تک‌سروری، معادل `docker compose` هر فرمان
در پرانتز آمده (`-f deploy/docker-compose.yml --env-file deploy/.env` حذف شده). پایش و هشدارها: `monitoring.md`؛ ظرفیت: `scaling.md`.

## ۰. اولین ۵ دقیقهٔ هر حادثه

1. شدت را تعیین کنید: **S1** ورود/پرداخت/رندر برای همه از کار افتاده یا نشت داده؛ **S2** یک قابلیت اصلی یا گروهی از کاربران؛ **S3** کندی/خطای محدود.
2. در کانال حادثه اعلام کنید: چه چیزی، از کی، شدت، چه کسی هماهنگ‌کننده است.
3. S1: صفحهٔ وضعیت و پیام درون‌برنامه («اختلال موقت در …») ظرف ۱۵ دقیقه.
4. آخرین تغییرات را ببینید: `kubectl -n tadvingari rollout history deploy/api` و تاریخچهٔ تغییر `pricing_config`/پیکربندی.
5. اگر تغییر اخیر مشکوک است، اول **برگردانید** بعد ریشه را پیدا کنید (بخش ۲).

## ۱. استقرار (Release)

```bash
SHA=$(git rev-parse --short HEAD); REG=registry.example.ir/tadvingari
for img in api worker web metrics-exporter; do
  docker build -f deploy/docker/$img.Dockerfile -t $REG/$img:$SHA \
    $( [ $img = web ] && echo --build-arg NEXT_PUBLIC_API_URL=https://api.example.ir ) .
  docker push $REG/$img:$SHA
done
docker build -t $REG/stt-whisper:$SHA services/stt-whisper && docker push $REG/stt-whisper:$SHA

pnpm --filter @tadvingari/ops-check check          # بررسی ایستای manifestها و مجوزها

# مهاجرت پایگاه داده پیش از به‌روزرسانی Deploymentها
sed "s/IMAGE_TAG/$SHA/" deploy/k8s/migrate-job.yaml | kubectl -n tadvingari replace --force -f -
kubectl -n tadvingari wait --for=condition=complete job/tadvingari-migrate --timeout=300s

cd deploy/k8s && for c in api worker web metrics-exporter stt-whisper; do
  kustomize edit set image $REG/$c=$REG/$c:$SHA; done
kubectl apply -k .
kubectl -n tadvingari rollout status deploy/api deploy/web --timeout=5m
```

(compose: `docker compose up -d --build`؛ سرویس `migrate` پیش از `api` و workerها اجرا می‌شود.)

**قواعد:** مهاجرت‌ها باید با نسخهٔ قبلی کد سازگار باشند (expand → migrate → contract)؛ پیش از ساعت اوج (۱۹ تا ۲۴) و در هفتهٔ نوروز
فقط اصلاحیه‌های ضروری مستقر شوند؛ پس از استقرار، آزمون دود (بخش ۹) اجرا شود.

## ۲. بازگشت (Rollback)

```bash
kubectl -n tadvingari rollout undo deploy/api        # و/یا web، worker-render، worker-ai
kubectl -n tadvingari rollout status deploy/api
```

مهاجرت‌های Drizzle رو به جلو هستند؛ اگر مهاجرت جدید ناسازگار بود، **مهاجرت اصلاحی جدید** بنویسید، نه حذف دستی. اگر داده خراب شد: بخش ۶.

## ۳. صف و workerها

### صف رندر بالا می‌رود (`TadvRenderBacklogHigh`، `TadvRenderWaitTooLong`)

1. `kubectl -n tadvingari get scaledobject worker-render` — `READY` و `ACTIVE` باید True باشند.
2. `kubectl -n tadvingari get deploy worker-render` — آیا به `maxReplicaCount` (۲۴) رسیده؟ اگر بله و صف هنوز بالاست: موقتاً سقف را بالا ببرید
   (`kubectl -n tadvingari patch scaledobject worker-render --type merge -p '{"spec":{"maxReplicaCount":32}}'`) و نود اضافه کنید.
3. پادهای `Pending`؟ `kubectl -n tadvingari describe pod <pod>` — کمبود نود رندر (taint `tadvingari.ir/pool=render`) یا ephemeral-storage.
4. پادها در حال اجرا ولی صف جلو نمی‌رود؟ لاگ: `kubectl -n tadvingari logs deploy/worker-render --tail=200`. خطاهای رایج:
   - `browser`/`chrome-headless-shell` — ایمیج خراب یا `/dev/shm` کوچک؛ ایمیج قبلی را برگردانید.
   - `ENOSPC` — فضای `/work` پر؛ `RENDER_WORKDIR` باید پس از هر رندر پاک شود؛ پاد را حذف کنید تا emptyDir نو بگیرد.
   - `timeout` — رندرهای خیلی طولانی؛ `RENDER_TIMEOUT_SEC` (۱۸۰۰).
5. اولویت: در فشار شدید، صف رایگان (`low`) خودبه‌خود عقب می‌ماند. اگر لازم بود موقتاً رندر رایگان را با پیام درون‌برنامه محدود کنید.

### exporter از کار افتاده (`TadvExporterDown`)

KEDA روی `fallback` (۲ پاد رندر، ۱ پاد AI) می‌ماند. `kubectl -n tadvingari logs deploy/metrics-exporter`؛ معمولاً اتصال Redis.
`curl metrics-exporter:9464/scale` باید JSON بدهد. اگر exporter مدت طولانی پایین است و صف بالا، موقتاً
`kubectl -n tadvingari scale deploy/worker-render --replicas=N` کار نمی‌کند (KEDA بازمی‌گرداند)؛ به‌جایش `fallback.replicas` را بالا ببرید.

### کارهای گیرکرده (Stuck jobs)

- **`queued` در Postgres ولی نه در Redis** (پس از ری‌استارت Redis بدون AOF، flush یا failover):
  ```bash
  pnpm --filter @tadvingari/ops-check requeue            # فهرست (dry run)
  pnpm --filter @tadvingari/ops-check requeue --apply    # صف‌گذاری دوباره با همان اولویت؛ تکراری ساخته نمی‌شود
  ```
  (در Kubernetes: `kubectl -n tadvingari run requeue --rm -it --image=$REG/api:$SHA ...` یا از یک پاد ابزار با دسترسی به DB و Redis.)
- **`running` با `started_at` قدیمی‌تر از ۲ برابر `RENDER_TIMEOUT_SEC`:** BullMQ کارهای stalled را خودش دوباره می‌دهد (`attempts`). اگر
  در Redis نیست، از پنل مدیریت کار را «ناموفق» علامت بزنید تا رزرو توکن آزاد شود؛ کاربر دوباره درخواست می‌دهد.
- **رزروهای باز زیاد (`TadvReservationsPilingUp`):** کارهای پایان‌یافته‌ای که رزروشان تسویه/آزاد نشده را با SQL زیر پیدا کنید و به تیم billing بدهید:
  ```sql
  SELECT j.id, j.type, j.status, j.reservation_id, j.finished_at
  FROM jobs j
  WHERE j.reservation_id IS NOT NULL AND j.status IN ('failed', 'canceled', 'succeeded')
    AND j.finished_at < now() - interval '1 hour'
  ORDER BY j.finished_at DESC LIMIT 100;
  ```

## ۴. وابستگی‌های بیرونی

| علامت | بررسی | اقدام |
|---|---|---|
| کد ورود نمی‌رسد | لاگ API برای خطای کاوه‌نگار؛ اعتبار پنل پیامک | شارژ پنل؛ اگر سرویس پیامک قطع است، پیام درون‌برنامه؛ `SMS_PROVIDER=console` **هرگز** در تولید |
| پرداخت‌ها ناموفق یا `TadvNoPaymentsDuringDay` | `payments` با `status='pending'` قدیمی؛ دسترسی به درگاه؛ callback پشت چالش CDN نیست؟ | وضعیت درگاه؛ پرداخت‌های معلق را از پنل درگاه تطبیق دهید (verify دوباره)؛ هرگز دستی `paid` نکنید |
| زیرنویس کند یا خطا | `kubectl logs deploy/stt-whisper`؛ `/health` | پاد را ری‌استارت؛ اگر مدل لود نمی‌شود، بخش «مدل STT»؛ مسیریاب را به ارائه‌دهندهٔ دوم بگذارید (`STT_PROVIDER`) |
| خطای ارائه‌دهندهٔ LLM/TTS | نرخ `tadv_jobs{status="failed",type=...}` | ارائه‌دهندهٔ جایگزین در پیکربندی؛ رزروها خودکار آزاد می‌شوند |
| فضای ابری در دسترس نیست | خطای S3 در لاگ API/worker | وضعیت سرویس ابر؛ آپلودها و رندرها تا رفع مشکل متوقف‌اند؛ پیام درون‌برنامه |

### مدل STT (پیش‌بارگذاری)

هاب‌های مدل خارجی ممکن است از داخل ایران در دسترس نباشند. مدل را یک بار در جای دارای دسترسی دانلود کنید و در PVC `whisper-models` (یا volume
`whispermodels`) بگذارید:

```bash
# روی ماشینی با دسترسی: python -c "from faster_whisper import WhisperModel; WhisperModel('small', download_root='./models')"
kubectl -n tadvingari cp ./models <stt-whisper-pod>:/models
kubectl -n tadvingari rollout restart deploy/stt-whisper
```

## ۵. پایگاه داده و Redis

- **اتصال‌ها پر است:** `SELECT application_name, state, count(*) FROM pg_stat_activity GROUP BY 1,2;` — اگر `tadvingari-worker` زیاد است، تعداد
  پادها × pool را کم کنید؛ کوئری‌های طولانی: `SELECT pid, now()-query_start, query FROM pg_stat_activity WHERE state='active' ORDER BY 2 DESC;`
- **Redis حافظه پر:** با `noeviction`، نوشتن شکست می‌خورد و صف‌گذاری متوقف می‌شود. `redis-cli info memory`؛ کارهای `completed`/`failed` قدیمی را
  BullMQ خودش پاک می‌کند (۲۴ ساعت / ۷ روز)؛ در اضطرار `maxmemory` را بالا ببرید. Redis را **flush نکنید**؛ اگر ناچار شدید، پس از آن `requeue --apply`.
- **Redis ری‌استارت شد:** AOF کارها را برمی‌گرداند؛ با `requeue` (dry run) کمبود را بررسی کنید.

## ۶. پشتیبان‌گیری و بازیابی

| چه | چطور | نگه‌داری | آزمون بازیابی |
|---|---|---|---|
| Postgres (منطقی) | CronJob `pg-backup` هر شب ۰۳:۳۰ تهران، `pg_dump -Fc` به `tadvingari-backups/backups/postgres/` | ۳۰ روز (قاعدهٔ چرخهٔ عمر باکت) | ماهانه |
| Postgres (PITR) | WAL archiving سرویس مدیریت‌شده یا operator (مثلاً CloudNativePG با barman به S3) | ۷ روز | فصلی |
| فایل‌های کاربران | versioning باکت روشن + `mc mirror` هفتگی به باکت دوم در دیتاسنتر دیگر | ۳۰ روز نسخه‌های قدیمی | فصلی (نمونه‌ای) |
| Redis | AOF روی PVC؛ پشتیبان لازم نیست (منبع حقیقت: `jobs` در Postgres) | — | — |
| Secretها | در صندوق امن (Vault یا معادل) با دسترسی دونفره | — | سالانه |

**بازیابی Postgres از dump (روی پایگاه جدید، نه روی تولید):**

```bash
mc cp dst/tadvingari-backups/backups/postgres/<timestamp>.dump ./restore.dump
createdb -h <host> -U <admin> tadvingari_restore
pg_restore -h <host> -U <admin> -d tadvingari_restore --no-owner --jobs 4 ./restore.dump
psql -h <host> -U <admin> -d tadvingari_restore -c "SELECT count(*) FROM users; SELECT max(created_at) FROM jobs;"
```

سپس `DATABASE_URL` را در Secret به پایگاه بازیابی‌شده تغییر دهید، API و workerها را ری‌استارت کنید و `requeue` (dry run) اجرا کنید.
**آزمون ماهانهٔ بازیابی:** همین گام‌ها روی محیط staging، ثبت زمان کل (RTO) و فاصلهٔ آخرین داده (RPO) در گزارش عملیات.

## ۷. Secretها

| Secret | چرخش | روش |
|---|---|---|
| `JWT_SECRET` | سالانه یا پس از هر نشت | مقدار جدید → ری‌استارت API؛ همهٔ نشست‌ها باطل و کاربران دوباره وارد می‌شوند (در ساعت کم‌بار) |
| رمز Postgres | ۶ ماهه | نقش جدید/رمز جدید → Secret → ری‌استارت → حذف رمز قبلی |
| کلیدهای S3 | ۶ ماهه | کلید دوم بسازید → Secret → ری‌استارت → غیرفعال کردن کلید قبلی |
| کاوه‌نگار، زرین‌پال، ارائه‌دهندگان AI | طبق ارائه‌دهنده / پس از نشت | از پنل ارائه‌دهنده |

قواعد: Secretها فقط در صندوق امن و Secret کلاستر؛ هرگز در مخزن، `deploy/.env` فقط روی همان سرور با `chmod 600`؛ `loadEnv` سکرت پیش‌فرض
توسعه را در تولید رد می‌کند. پس از هر نشت احتمالی: چرخش فوری، بررسی `audit_log` و لاگ دسترسی ابر.

## ۸. امنیت و سوءاستفاده

- **حملهٔ ارسال پیامک (SMS pumping):** جهش هزینهٔ پیامک یا درخواست‌های `/v1/auth/` → محدودیت نرخ CDN را سخت‌تر کنید، کشورهای غیرایران را برای
  این مسیر ببندید، `OTP_RESEND_COOLDOWN_SEC` را بالا ببرید.
- **سوءاستفاده از سهمیهٔ رایگان (حساب‌های متعدد):** کاربران با الگوی یکسان (IP، دستگاه) را در گزارش‌ها پیدا و طبق سیاست محتوا اقدام کنید.
- **گزارش تخلف فوری:** فرایند `docs/legal/content-policy-fa.md` (غیرفعال‌سازی ظرف ۲ ساعت).
- **نشت داده:** S1؛ مسئول حقوقی را فوراً مطلع کنید؛ اطلاع به کاربران ظرف ۷۲ ساعت (`privacy-fa.md`).

## ۹. آزمون دود پس از استقرار

1. `curl -fsS https://api.example.ir/readyz` و صفحهٔ اصلی وب.
2. ورود با شمارهٔ آزمایشی تیم (کد واقعی پیامک).
3. ساخت پروژه از یک قالب نوروزی و خروجی 720p؛ زمان تا آماده شدن < ۲ دقیقه.
4. یک زیرنویس خودکار روی ویدیوی ۲۰ ثانیه‌ای آزمایشی.
5. داشبورد: `tadv_queue_backlog` به صفر برگشته و خطای جدیدی نیست.

## ۱۰. پس از حادثه

برای S1 و S2 ظرف ۳ روز کاری گزارش بدون سرزنش: خط زمانی، اثر (کاربران، دقیقه، ریال)، ریشه، چرا زودتر دیده نشد، اقدام‌های اصلاحی با مسئول و تاریخ.
اگر توکن یا اشتراک کاربران آسیب دید، جبران (توکن هدیه با `source=grant`) و اطلاع‌رسانی.
