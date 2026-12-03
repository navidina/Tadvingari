# وضعیت اجرای رودمپ تدوین‌گر

این سند همهٔ بندهای [`docs/roadmap-fa.md`](roadmap-fa.md) را با کد فعلی مخزن مقایسه می‌کند: هر تحویلی و هر
بند چک‌لیست فازهای ۰ تا ۳، اقتصاد توکن و فرمول قیمت، پلن‌ها، شاخص‌ها (KPI) و ریسک‌ها با راهکارهایشان.

تاریخ بازبینی: ۱۲ آذر ۱۴۰۵ (۳ دسامبر ۲۰۲۶).

**وضعیت‌ها**

| برچسب | معنی |
| --- | --- |
| **انجام‌شده** | در کد هست، تست دارد و با ارائه‌دهندهٔ آزمایشی (mock) سرتاسر کار می‌کند. |
| **ناقص** | بخش نرم‌افزاری انجام شده، ولی چیزی که در ستون «یادداشت» آمده هنوز مانده است. |
| **انجام‌نشده** | هنوز در کد نیست. |
| **فقط انسانی** | کار نرم‌افزاری نیست، مثل مصاحبه، قرارداد، استخدام، خرید مجوز، گرفتن کلید یا راه‌اندازی سرور. ابزار و مستندِ پشتیبان آن (اگر هست) در ستون شواهد آمده است. |

ستون «این دور» بندهایی را نشان می‌دهد که در همین بازبینی ساخته یا کامل شدند (بخش «ساخته‌شده در این دور» را ببینید).
ارجاع «E2E» یعنی [`docs/E2E-REPORT.md`](E2E-REPORT.md): اجرای زندهٔ api، worker و web با ارائه‌دهنده‌های mock که ۱۶۵ از ۱۶۵ بررسی آن قبول شد.

---

## فاز ۰ — اعتبارسنجی و آماده‌سازی

| بند | وضعیت | شواهد | یادداشت | این دور |
| --- | --- | --- | --- | --- |
| مصاحبه با ۲۰ تولیدکنندهٔ محتوا و صاحب کسب‌وکار | فقط انسانی | `docs/research/interview-guide.md`، `docs/research/interview-synthesis-template.md` | راهنمای مصاحبه و قالب جمع‌بندی آماده است؛ خود مصاحبه‌ها و گزارش نهایی کار تیم است. | |
| بررسی رقبای داخلی و خارجی (قیمت، کیفیت فارسی، پرداخت) | ناقص (انسانی) | `docs/research/competitors.md` | پیش‌نویس جدول رقبا هست؛ قیمت‌ها و کیفیت فارسی باید با حساب واقعی روی هر سرویس آزموده و تاریخ‌دار شوند. | |
| صفحهٔ فرود با ویدیوی نمونه و فرم لیست انتظار | انجام‌شده | `apps/web/src/app/(marketing)` (ویدیوی `hero.mp4`، `WaitlistForm`)، `POST /v1/waitlist`، `apps/api/test/admin-growth.routes.test.ts` | گزینهٔ «آمادهٔ پیش‌خرید» (معیار دروازهٔ فاز ۰) به فرم و پایگاه داده اضافه شد. | ✔ |
| نصب HyperFrames و رندر ۱۰ کامپوزیشن آزمایشی با فونت‌های فارسی | انجام‌شده (به‌جز ایران‌یکان‌اکس) | `packages/templates/test/render-smoke.test.ts` (۲۰ قالب با رندر واقعی)، `scenes-render.test.ts`، `packages/templates/test/persian-typography.test.ts`، `docs/templates/persian-typography.png` | آزمون تایپوگرافی تازه هر چهار خانوادهٔ وزیرمتن، شبنم، ساحل و صمیم را در دو وزن، در همان Chromium رندر، می‌سنجد: بارگذاری فونت، اتصال حروف، نیم‌فاصله، پوشش نویسه‌های ده جملهٔ واقعی و ترتیب دوجهتی شماره تلفن، @نام‌کاربری، نام لاتین و «۲۰٪». ده جمله با HyperFrames هم رندر می‌شوند. یافته‌ها: شبنم خط تیرهٔ بلند (—) ندارد؛ «۲۰٪» در قالب‌ها علامت درصد را سمت اشتباه می‌گذاشت که درست شد. ایران‌یکان‌اکس مجوز تجاری لازم دارد و در مخزن نیست. | ✔ |
| سنجش زمان و هزینهٔ رندر ریلز ۳۰ ثانیه‌ای در 720p و 1080p روی سرور داخلی | ناقص (انسانی) | `tools/render-benchmark` (۵ نمونهٔ واقعی، گزارش ریالی)، `docs/research/render-benchmark.md`، `docs/ops/scaling.md` | ابزار و عدد اولیه روی ماشین مشترک ۴ هسته‌ای هست. اجرای دوباره روی سرور تولید داخلی با قیمت واقعی ساعت سرور (`--price-rial-hour`) کار انسانی است. | |
| مقایسهٔ دقت زیرنویس Whisper و سرویس‌های داخلی روی ۲۰ نمونهٔ واقعی | ناقص (انسانی) | `tools/stt-eval` (WER و CER با بازهٔ اطمینان، برچسب نویز و لهجه)، `services/stt-whisper`، `docs/research/stt-evaluation.md` | ابزار ارزیابی و سرویس Whisper آماده است. جمع‌آوری ۲۰ نمونهٔ واقعی با رضایت گوینده و گرفتن حساب سرویس‌های داخلی کار انسانی است. برای سرویس داخلی‌ای که API سازگار با OpenAI ندارد، با دریافت مستند API باید یک آداپتور کوچک STT نوشته شود. | |
| بررسی حقوقی مجوزها (HyperFrames، فونت‌ها، کتابخانهٔ انیمیشن، مدل‌های گفتار) | ناقص (انسانی) | `docs/legal/licenses.md`، `third_party/hyperframes/{LICENSE,NOTICE,MODIFICATIONS.md}`، `NOTICE`، بررسی مجوزها در `tools/ops-check` | فهرست مجوزها و رعایت Apache-2.0 §4 در کد هست. مانده: نظر وکیل، تصمیم مجوز GSAP و بررسی مجوز صداهای Piper پیش از استفادهٔ تجاری. | |
| **خروجی فاز:** گزارش مصاحبه‌ها | فقط انسانی | قالب جمع‌بندی | | |
| **خروجی فاز:** عدد هزینهٔ رندر به‌ازای هر دقیقه | ناقص (انسانی) | `tools/render-benchmark cost`، متریک‌های `tools/metrics-exporter` (هزینهٔ هر دقیقه در تولید) | فرمول و ابزار آماده است؛ عدد نهایی به اجرای روی سرور داخلی وابسته است. | |
| **خروجی فاز:** تصمیم نهایی موتور زیرنویس | فقط انسانی | `STT_PROVIDER` قابل تعویض، `tools/stt-eval compare` | تصمیم پس از اجرای ارزیابی روی داده‌های واقعی گرفته می‌شود. | |
| **دروازه:** ۱۰ نفر آمادهٔ پیش‌خرید | انجام‌شده (اندازه‌گیری) | ستون `waitlist_entries.presale`، `kpi.waitlist.presaleIntent`، فیلتر و CSV ادمین، `docs/product/phase-gates.md` (پرس‌وجوی `gate0_presale_intent`) | پیش‌تر فقط از متن یادداشت حدس زده می‌شد؛ حالا یک فیلد واقعی است و مهاجرت داده‌های قبلی را هم پر می‌کند. | ✔ |

## فاز ۱ — MVP: زیرنویس فارسی و موشن‌تکست برای ریلز

| بند | وضعیت | شواهد | یادداشت | این دور |
| --- | --- | --- | --- | --- |
| ثبت‌نام با موبایل و کد یک‌بارمصرف | انجام‌شده | `apps/api/src/routes/auth` (OTP، refresh)، فرستندهٔ کاوه‌نگار در `apps/api`، E2E | برای تولید، کلید کاوه‌نگار و الگوی پیامک تأییدشده لازم است (پایین). | |
| آپلود ویدیو تا ۳ دقیقه روی فضای ابری داخلی | انجام‌شده | `apps/api/src/routes/assets` (سقف ۳ دقیقه)، `packages/storage` (درایور S3 و دیسک محلی)، E2E | برای تولید، سطل ArvanCloud یا هر S3 داخلی باید تهیه شود (پایین). | |
| زیرنویس فارسی خودکار با زمان‌بندی کلمه‌به‌کلمه و ویرایشگر متن | انجام‌شده | `apps/worker/src/processors/transcribe.ts`، `services/stt-whisper`، پنل زیرنویس ویرایشگر، E2E | | |
| ۱۰ قالب زیرنویس متحرک و ۱۰ قالب موشن‌تکست | انجام‌شده | `packages/templates/src/captions` (classic، clean، karaoke، bounce، box، gradient، neon، outline، pop، typewriter)، `packages/templates/src/motion` (title، price-tag، cta، discount-badge، countdown، follow-cta، list، logo-reveal، lower-third، quote)، `render-smoke.test.ts` | | |
| ۵ قالب مناسبتی نوروز | انجام‌شده | `packages/templates/src/scenes` (haftsin-greeting، business-greeting، sale، spring-blossom، tahvil-countdown)، `scenes-render.test.ts` | | |
| برش خودکار سکوت و مکث | انجام‌شده | `apps/worker/src/processors/silence_cut.ts`، `doc.cuts` در composer، E2E | | |
| خروجی 720p رایگان با واترمارک؛ 1080p بدون واترمارک با اعتبار | انجام‌شده | `exportPolicy` و `watermarkRequired` در `packages/billing`، `hd_export_tokens_per_minute`، لایهٔ واترمارک composer، E2E | | |
| پیش‌نمایش زنده در مرورگر پیش از رندر نهایی | انجام‌شده | `buildPreviewDocument` در `packages/composer`، `apps/web/src/lib/preview`، `@hyperframes/player` از همان دامنه | | |
| **خروجی فاز:** بتای عمومی | فقط انسانی | `docs/product/launch-checklist-nowruz.md` | راه‌اندازی، دامنه و کلیدها با تیم است. | |
| **خروجی فاز:** ۲۰ قالب | انجام‌شده | ۲۰ قالب پایه + ۵ نوروزی + صحنه‌های فروشگاهی، آموزشی، عمومی، رمضان، عید فطر و فصلی | | |
| **خروجی فاز:** داده‌های واقعی هزینهٔ رندر و نگهداشت | ناقص (انسانی) | `apps/api/src/services/kpi.ts` (نگهداشت هفتهٔ دوم، ویدیو در هفته)، `tools/metrics-exporter` (هزینهٔ هر دقیقه)، `tools/ops-check kpi` | اندازه‌گیری آماده است؛ داده با کاربران واقعی جمع می‌شود. | |

## فاز ۲ — تدوین‌گر وب و پرداخت توکنی

| بند | وضعیت | شواهد | یادداشت | این دور |
| --- | --- | --- | --- | --- |
| تایم‌لاین با چند لایهٔ ویدیو، متن، تصویر و صدا | انجام‌شده | `ProjectDoc.tracks` در `packages/shared/src/project.ts`، ویرایشگر `apps/web/src/app/(editor)` | | |
| برش، جابه‌جایی، تغییر سرعت و ترنزیشن | انجام‌شده | `speed`، `transitionIn/Out`، `applyCutsToDoc` در composer | | |
| کتابخانهٔ قالب با دسته‌بندی و جست‌وجو | انجام‌شده | `packages/templates/src/catalog`، `GET /v1/templates` (featured، categories، search) | | |
| نسبت تصویر ۹:۱۶، ۱:۱ و ۱۶:۹ با یک کلیک | انجام‌شده | `AspectSwitch`، `POST /v1/projects/:id/aspect`، E2E | | |
| کتابخانهٔ موسیقی و افکت بدون حق نشر | انجام‌شده (موسیقی دست‌چین با مجوز: انسانی) | `apps/api/src/routes/music`، `MusicPanel`، `apps/api/src/services/editor/music-synth.ts`، اسکریپت `music:library`، `apps/api/test/music-synth.test.ts` | ردیف‌های seed صدا نداشتند؛ حالا هر ۱۲ قطعه یک فایل MP3 اورجینال و قطعی (ساخته‌شده با سینتسایزر، بدون مسئلهٔ حق نشر) دارند. افزودن موسیقی دست‌چین با مجوز از مسیر آپلود ادمین، کار انسانی است. | ✔ |
| ذخیرهٔ خودکار و تاریخچهٔ نسخه‌ها | انجام‌شده | autosave ویرایشگر، `VersionHistory`، `POST /v1/projects/:id/versions`، restore و duplicate | | |
| کیف‌پول توکن با درگاه داخلی و فاکتور رسمی | انجام‌شده (کلیدها: انسانی) | `packages/billing` (ledger، Zarinpal v4)، `apps/api/src/routes/payments`، `routes/invoices` (HTML راست‌به‌چپ، شماره‌گذاری جلالی، مالیات بر ارزش افزوده) | شناسهٔ پذیرندهٔ زرین‌پال، اطلاعات حقوقی فروشنده و ثبت در سامانهٔ مؤدیان کار انسانی است. | |
| بسته‌های توکن و اشتراک ماهانه | انجام‌شده | `TOKEN_PACKAGES` در `packages/shared/src/tokens.ts`، `startPackageCheckout`، `startSubscriptionCheckout`، `routes/billing` | | |
| نمایش هزینهٔ توکنی پیش از اجرا و بازگشت توکن هنگام خطا | انجام‌شده | `POST /v1/ai/estimate`، `export/estimate`، `reserve`، `settle` و `release` در billing، E2E | | |
| سهمیهٔ رایگان ماهانه | انجام‌شده | `grantMonthly`، `ensureMonthlyGrants`، زمان‌بند worker برای هدیهٔ ماهانه، سقف دقیقهٔ رندر | | |
| کارگردان هوشمند (توضیح فارسی ← کامپوزیشن از روی قالب‌ها) | انجام‌شده | `apps/worker/src/processors/director.ts`، `packages/ai` (پرامپت و اعتبارسنجی) | | |
| صداگذاری فارسی با TTS | انجام‌شده | `processors/tts.ts`، ارائه‌دهنده‌های `http` و `openai-compatible`، `services/tts-piper` | سرویس TTS اوپن‌سورس قابل‌میزبانی داخلی اضافه شد. کیفیت صدا به مدل‌های Piper نصب‌شده بستگی دارد و باید شنیده و تأیید شود. | ✔ |
| حذف پس‌زمینهٔ تصویر و ساخت کاور | انجام‌شده | `processors/bg_remove.ts`، `processors/cover.ts` | | |
| **خروجی فاز:** درآمد واقعی و حاشیهٔ سود مثبت روی هر توکن | ناقص (انسانی) | `grossMarginReport`، `kpi.aiGrossMargin` (هدف ۶۰٪)، `/v1/billing/admin/margin` | اندازه‌گیری آماده است؛ درآمد واقعی پس از راه‌اندازی درگاه به دست می‌آید. | |

## فاز ۳ — قابلیت‌های پیشرفتهٔ AI و رشد

| بند | وضعیت | شواهد | یادداشت | این دور |
| --- | --- | --- | --- | --- |
| ساخت ویدیو از متن یا لینک محصول (اسکریپت، صدا، موشن و زیرنویس در یک مرحله) | انجام‌شده | `processors/text_to_video.ts`، واکشی لینک محصول با محافظ SSRF (`ALLOW_PRIVATE_FETCH`) | | |
| ویدیوی بلند به چند ریلز کوتاه | انجام‌شده | `processors/long_to_shorts.ts` | | |
| دوبله و ترجمهٔ زیرنویس فارسی ↔ انگلیسی و عربی | انجام‌شده | `processors/translate.ts`، `processors/dub.ts`، `LANGUAGES = fa, en, ar` | | |
| تولید تصویر و کلیپ با مدل‌های مولد و مسیریاب ارزان‌ترین گزینه | انجام‌شده (کلیدها: انسانی) | `processors/image_gen.ts`، `processors/video_gen.ts` (تأیید کاربر پیش از اجرا)، `ModelRouter` در `packages/ai` (هزینه‌محور، جایگزینی بین ارائه‌دهنده‌ها) | | |
| کیت برند: لوگو، رنگ و فونت ثابت | انجام‌شده | `routes/brandkits`، `brandFromKit`، `withLogoOverlay`، `brandFontFaces` و `CompileOptions.fonts` در composer، `apps/worker/src/lib/render.ts`، `packages/composer/test/brand.test.ts` | پیش‌تر فونت آپلودشدهٔ برند در خروجی نادیده گرفته می‌شد و وزیرمتن جای آن می‌نشست؛ حالا در رندر و پیش‌نمایش بسته‌بندی می‌شود و نبودِ فونت رندر را خراب نمی‌کند. | ✔ |
| فضای تیمی با چند کاربر و کیف‌پول مشترک | انجام‌شده | `routes/teams`، هدر `X-Team-Id`، `resolveBillingContext` | | |
| API رندر برای فروشگاه‌ها و پلتفرم‌ها | انجام‌شده | `routes/public` (رندر و وب‌هوک امضاشده)، `routes/apikeys`، `docs/api`، E2E | | |
| بازارچهٔ قالب (فروش طراح و سهم) | انجام‌شده | `routes/marketplace` (ارسال، بازبینی، خرید، درآمد، تسویه)، `loadRenderTemplates` در worker | | |
| معرفی و همکاری در فروش با اینفلوئنسرها | انجام‌شده (جذب اینفلوئنسر: انسانی) | `routes/referrals` (درخواست همکاری، IBAN)، بخش همکاران در ادمین، کمیسیون در زمان‌بند، `docs/product/growth-referral.md` | | |
| قالب‌های فصلی: یلدا، بلک‌فرایدی، بازگشایی مدارس | انجام‌شده | `yalda-greeting` و `yalda-sale`، `black-friday-deal` و `black-friday-mega-sale`، `school-back-to-school` و `school-mehr-greeting` | فراتر از رودمپ: کاتالوگ مناسبت‌های چهارشنبه‌سوری، سیزده‌بدر، روز مادر، پدر و معلم و سال نو میلادی را می‌شناسد ولی صحنهٔ اختصاصی ندارند (کار طراح موشن). | |
| **خروجی فاز:** درآمد تکرارشونده و آمادگی جذب سرمایه | فقط انسانی | اشتراک‌ها، KPI | | |

## معماری فنی پیشنهادی

| بند | وضعیت | شواهد |
| --- | --- | --- |
| کارهای سنگین ناهمگام از صف (رندر، زیرنویس، AI) | انجام‌شده | `packages/queue` (BullMQ)، ۱۳ پردازشگر در `apps/worker/src/processors`، SSE پیشرفت کار |
| پیش‌نمایش در مرورگر و رندر فقط برای خروجی نهایی | انجام‌شده | composer هم‌شکل برای مرورگر و Node |
| مسیریاب مدل برای حذف وابستگی به یک ارائه‌دهنده | انجام‌شده | `ModelRouter` و `createProviders` (فهرست جداشده با کاما = زنجیرهٔ جایگزین) |
| پشته: Next.js، Node/TypeScript، PostgreSQL، Redis/BullMQ، Docker، Whisper | انجام‌شده | `docs/ARCHITECTURE.md`، `deploy/` |

## مدل درآمد و اقتصاد توکن

### پلن‌ها

| پلن در رودمپ | وضعیت | شواهد |
| --- | --- | --- |
| رایگان: تدوین نامحدود، 720p با واترمارک، سقف دقیقهٔ رندر ماهانه، توکن هدیه | انجام‌شده | `packages/shared/src/plans.ts` (۳۰ دقیقه رندر و ۱۰ توکن در ماه)، `getRenderQuota` |
| حرفه‌ای: 1080p بدون واترمارک، بستهٔ توکن ماهانه، قالب ویژه، صف سریع | انجام‌شده | ۲۰۰ توکن و ۳۰۰ دقیقه، `assertTemplateAccess` (PLAN_REQUIRED)، `queuePriority` (پلن پولی = high) |
| کسب‌وکار: فضای تیمی، کیت برند، API، کیف‌پول مشترک | انجام‌شده | ۱۰۰۰ توکن، teams، brandkits، apikeys |
| بستهٔ توکن یک‌باره، بدون انقضا یا با انقضای طولانی | انجام‌شده | `TOKEN_PACKAGES` (انقضای ۳۶۵ یا ۷۳۰ روزه) |

### مصرف توکن هر عملیات

| عملیات | رودمپ | کد (`OP_COSTS` در `packages/shared/src/tokens.ts`) | وضعیت |
| --- | --- | --- | --- |
| تدوین و قالب‌های موشن | ۰ | `render: 0` | انجام‌شده |
| زیرنویس فارسی خودکار | ۱ در دقیقه | `transcribe: 1/min` | انجام‌شده |
| برش خودکار سکوت | ۱ در دقیقه | `silence_cut: 1/min` | انجام‌شده |
| صداگذاری فارسی | ۳ در دقیقه | `tts: 3/min` | انجام‌شده |
| ساخت ویدیو از متن (کارگردان هوشمند) | ۵ در ویدیو | `director: 5`، `text_to_video: 5` | انجام‌شده |
| تولید تصویر | ۴ در تصویر | `image_gen: 4` | انجام‌شده |
| تولید کلیپ با مدل ویدیویی | ۴۰ در هر ۵ ثانیه | `video_gen: 40/5s`، `requiresConfirmation: true` | انجام‌شده |

عملیات اضافه بر رودمپ با همین منطق قیمت دارند: ویدیوی بلند به ریلز، ترجمه، دوبله، حذف پس‌زمینه و کاور. مقدار هر
عملیات از جدول `pricing_config` در پایگاه داده قابل تغییر است و تاریخچهٔ تغییرات نگه داشته می‌شود.

### قواعد قیمت‌گذاری

| قاعده | وضعیت | شواهد | این دور |
| --- | --- | --- | --- |
| قیمت ریالی توکن = هزینهٔ ارزی × نرخ ارز × (۱ + ذخیرهٔ نوسان) × ضریب حاشیه | انجام‌شده | `priceTokenRial` در `packages/shared/src/tokens.ts`، `getTokenPricing`، `FX_RATE_RIAL_PER_USD`، `FX_RATE_BUFFER`، `TOKEN_MARGIN`، `TOKEN_COST_USD`، `docs/product/pricing-model.md` | |
| هدف دست‌کم ۶۰٪ حاشیهٔ ناخالص | انجام‌شده | `jobGrossMargin`، `grossMarginReport`، `kpi.aiGrossMargin.meetsTarget`، `/v1/billing/admin/pricing-review` (عملیات زیر هدف) | |
| بازبینی ماهانهٔ نرخ‌ها | انجام‌شده | `pricingReviewStatus`، `acknowledgePricingReview`، `POST /v1/billing/admin/pricing-review/ack` (ثبت در audit)، یادآور صفحهٔ قیمت ادمین، `packages/billing/test/pricing-marketplace.test.ts`، `apps/api/test/billing.routes.test.ts` | ✔ |
| عملیات پرهزینه فقط پس از پیش‌نمایش و تأیید کاربر | انجام‌شده | `requiresConfirmation` برای `video_gen`، وضعیت `awaiting_confirmation`، `POST /v1/jobs/:id/confirm` | |
| تخفیف حجمی، نه کاهش قیمت پایه | انجام‌شده | `discountPercent` بسته‌ها (۰، ۵، ۱۰ و ۲۰٪) روی قیمت پایهٔ ثابت، `packagePriceRial` | |

## تیم، منابع و زیرساخت

| بند | وضعیت | شواهد و یادداشت |
| --- | --- | --- |
| تیم ۴ نفره در MVP و ۶ نفره از فاز ۲ (مدیر محصول، فول‌استک، بک‌اند/DevOps، طراح موشن، مهندس AI، بازاریاب) | فقط انسانی | استخدام. |
| سرور ابری داخلی با Docker برای رندر | ناقص (انسانی) | `deploy/docker-compose.yml`، `deploy/docker/*.Dockerfile`، `deploy/k8s`. تهیهٔ سرور کار انسانی است. |
| ذخیره‌سازی سازگار با S3 و CDN داخلی | ناقص (انسانی) | درایور S3 و `S3_PUBLIC_URL`؛ تهیهٔ سطل و CDN (مثلاً ArvanCloud) انسانی است. |
| سرور GPU برای مدل‌های گفتار | ناقص (انسانی) | `services/stt-whisper/Dockerfile.cuda`؛ `PIPER_USE_CUDA` در `services/tts-piper`. |
| کارگرهای رندر مقیاس‌پذیر افقی که در ساعات کم‌بار خاموش شوند | انجام‌شده (فقط بررسی ایستا) | `deploy/k8s/keda-render.yaml` و `keda-ai.yaml` (`minReplicaCount: 0` و حداقل شبانه با زمان‌بند cron)، `tools/ops-check check`. روی کلاستر واقعی اجرا نشده است. |

## شاخص‌های کلیدی (KPI)

همهٔ شاخص‌ها در `apps/api/src/services/kpi.ts` محاسبه می‌شوند و در `GET /v1/admin/kpis` و صفحهٔ KPI ادمین نمایش داده می‌شوند.
اهداف هر فاز در `KPI_TARGETS` هستند. پرس‌وجوهای SQL در `docs/product/kpis.md` و `docs/product/phase-gates.md` با
`tools/ops-check kpi --gates` اجرا و تست می‌شوند.

| شاخص | وضعیت | پیاده‌سازی | این دور |
| --- | --- | --- | --- |
| ثبت‌نام در لیست انتظار و کاربر ثبت‌نامی | انجام‌شده | `waitlist.waitlistEntries`، `registeredUsers`، تفکیک بر اساس منبع (UTM) | |
| کاربر فعال هفتگی | انجام‌شده | `wau`، `wauWeekly` | |
| ویدیوی خروجی در هفته (شاخص اصلی) | انجام‌شده | `weeklyExportedVideos` (داخل اپ و از راه API) | |
| نگهداشت هفتهٔ دوم | انجام‌شده | گروه‌های ثبت‌نام هفتگی | |
| کاربر پرداخت‌کننده (فاز ۰: ۱۰ آمادهٔ پیش‌خرید) | انجام‌شده | `payingUsers` و درصد از WAU؛ `waitlist.presaleIntent` | ✔ |
| حاشیهٔ ناخالص عملیات AI | انجام‌شده | `aiGrossMargin` (هزینهٔ ارائه‌دهنده در برابر درآمد توکن، به تفکیک نوع کار) و حاشیهٔ نقدی | |
| مشتری کسب‌وکاری | انجام‌شده | `businessCustomers` (تیم‌های پلن کسب‌وکار، تیم‌های فعال در API) | |
| سؤال باز: هزینهٔ واقعی رندر هر دقیقه روی سرور داخلی | ناقص (انسانی) | `tools/render-benchmark`، متریک `tadv_render_cost_rial_per_minute` در `tools/metrics-exporter`؛ عدد نهایی با سرور تولید. | |

## ریسک‌ها و راهکارها

| ریسک | راهکار رودمپ | وضعیت | شواهد | این دور |
| --- | --- | --- | --- | --- |
| هزینهٔ بالای رندر برای کاربران رایگان | سقف دقیقهٔ ماهانه، 720p، صف کم‌اولویت، پیش‌نمایش در مرورگر | انجام‌شده | `checkRenderQuota` و `consumeRenderQuota`، `exportPolicy`، `queuePriority`، پیش‌نمایش composer | |
| تحریم و پرداخت ارزی برای APIهای خارجی | مسیریاب چندارائه‌دهنده، مدل‌های اوپن‌سورس روی GPU داخلی برای زیرنویس و صدا | انجام‌شده (استقرار GPU: انسانی) | `ModelRouter`، `services/stt-whisper` (faster-whisper)، `services/tts-piper` (Piper) | ✔ |
| نوسان نرخ ارز | ذخیرهٔ نوسان در قیمت، بازبینی ماهانه، انقضای بسته‌ها | انجام‌شده | `FX_RATE_BUFFER`، چرخهٔ بازبینی ماهانه، `expiresInDays` و `expireGrants` | ✔ |
| کیفیت پایین زیرنویس فارسی در لهجه و نویز | ویرایشگر سریع، اصلاح املایی با LLM، نمونه‌های اصلاح‌شده با رضایت کاربر برای بهبود مدل | انجام‌شده | ویرایشگر زیرنویس، `POST /v1/ai/spellfix`، رضایت در `PUT /v1/users/me/data-consent`، `extractCaptionCorrections`، خروجی آموزشی `GET /v1/admin/stt-corrections.jsonl`، `apps/api/test/caption-corrections.routes.test.ts` | ✔ |
| رقابت ابزارهای خارجی رایگان و اپ‌های موبایل | تمرکز روی فارسی، قالب‌های بومی و پرداخت ریالی | انجام‌شده (اجرای بازاریابی: انسانی) | آزمون تایپوگرافی فارسی، قالب‌های مناسبتی، زرین‌پال و فاکتور ریالی | |
| محدودیت اینترنت یا فیلترینگ سرویس‌های وابسته | میزبانی کامل داخل کشور، بدون وابستگی حیاتی سمت کاربر به سرویس خارجی | ناقص (میزبانی: انسانی) | فونت‌ها، GSAP و پخش‌کنندهٔ HyperFrames از همان دامنه سرو می‌شوند؛ STT و TTS قابل‌میزبانی داخلی هستند. مدل‌های زبانی، تصویر و ویدیو هنوز ارائه‌دهندهٔ بیرونی می‌خواهند (پشت مسیریاب، غیرحیاتی). | ✔ |
| تغییر مسیر یا رها شدن HyperFrames | fork نسخهٔ پایدار، لایهٔ رندر پشت اینترفیس | ناقص (آینهٔ fork: انسانی) | اینترفیس `Renderer` در `packages/renderer`، نسخهٔ دقیق و قفل‌شده (`hyperframes@0.10.10`)، `third_party/hyperframes/MODIFICATIONS.md`. نگهداری بستهٔ npm (۲۸ مگابایت) در مخزن منطقی نیست؛ آینهٔ داخلی npm یا مخزن fork کار زیرساخت است. | |
| محتوای غیرمجاز یا نقض حق نشر | شرایط استفاده، موسیقی با مجوز، فرایند گزارش تخلف | ناقص (حقوقی: انسانی) | `/terms`، `/privacy`، `/content-policy`، `/licenses` (پیش‌نویس با جای خالی ‹…›)، `routes/reports` و صف گزارش در ادمین، موسیقی اورجینال کتابخانه | ✔ |

---

## ساخته‌شده در این دور

1. **اصلاح زیرنویس با رضایت کاربر** (ریسک کیفیت زیرنویس؛ سیاست حریم خصوصی §۳٫۴ آن را وعده داده بود ولی پیاده نشده بود)
   - `packages/shared/src/corrections.ts`: `extractCaptionCorrections` زمان تایم‌لاین را با کلیپ‌ها (mediaStart و speed) به زمان رسانه برمی‌گرداند و فقط بخش‌هایی را نگه می‌دارد که کامل روی تایم‌لاین هستند.
   - مهاجرت `0003_caption_corrections_presale`.
   - `apps/api/src/services/caption-corrections.ts`.
   - `GET` و `PUT /v1/users/me/data-consent`. لغو رضایت اصلاحات ذخیره‌شده را پاک می‌کند.
   - ثبت خودکار هنگام ذخیرهٔ پروژهٔ شخصی (پروژهٔ تیمی هرگز).
   - مسیرهای ادمین `stt-corrections` (خلاصه، فهرست و JSONL برای آموزش مدل).
   - کارت «اهدای داده» در تنظیمات وب.
2. **قصد پیش‌خرید در لیست انتظار** (دروازهٔ فاز ۰)
   - ستون `presale` و پر کردن داده‌های قبلی.
   - گزینهٔ فرم صفحهٔ فرود.
   - فیلتر و ستون CSV ادمین.
   - شاخص `presaleIntent` در صفحهٔ KPI.
   - پرس‌وجوی دروازه در `phase-gates.md`.
3. **چرخهٔ بازبینی ماهانهٔ نرخ‌ها** (ریسک ارز)
   - وضعیت سررسید از تاریخچهٔ `pricing_config` و تأیید صریح ادمین.
   - مسیر `pricing-review/ack` با ثبت در audit.
   - یادآور در صفحهٔ قیمت ادمین.
4. **صدای کتابخانهٔ موسیقی و افکت**
   - سینتسایزر قطعی برای هر ۱۲ قطعهٔ seed: پد، بیس، زخمه، دف و افکت‌ها.
   - رمزگذاری MP3 با ffmpeg.
   - اسکریپت `pnpm --filter @tadvingari/api music:library`.
5. **فونت آپلودی کیت برند در رندر و پیش‌نمایش**
   - `brandFontFaces` و `CompileOptions.fonts` در composer.
   - بسته‌بندی فونت در worker و پیش‌نمایش وب.
   - اگر فایل فونت در دسترس نباشد، فونت پیش‌فرض جای آن را می‌گیرد و رندر خطا نمی‌دهد.
6. **سرویس TTS فارسی خودمیزبان** (`services/tts-piper`)
   - FastAPI روی Piper (`piper-tts==1.8.0`)، با همان قرارداد ارائه‌دهندهٔ `http`؛ با `TTS_PROVIDER=http` فعال می‌شود.
   - نگاشت شناسه‌های صدای موجود در اپ به مدل‌های Piper، قابل تغییر با `PIPER_VOICE_MAP`.
   - نرمال‌سازی فارسی: نیم‌فاصله حفظ می‌شود و نویسه‌های کنترل جهت حذف می‌شوند.
   - زمان‌بندی تقریبی کلمه‌ها برای زیرنویس کارائوکهٔ دوبله.
   - نشانهٔ Bearer، Dockerfile، سرویس اختیاری compose (`--profile tts`)، `deploy/k8s/tts-piper.yaml` (اختیاری).
   - ۲۲ تست pytest با صدای جعلی و phonemizer واقعی espeak-ng.
   - یک فراخوانی سرتاسری از `HttpTtsProvider` تایپ‌اسکریپت به سرویس.
7. **ماتریس تایپوگرافی فارسی و یک اصلاح دوجهتی**
   - آزمون `persian-typography.test.ts` و تصویر `docs/templates/persian-typography.png`.
   - رفع اشکال: در قالب‌ها «۲۰٪» با رقم فارسی علامت درصد را سمت راست عدد می‌گذاشت، برخلاف متن فارسی معمول و آنچه کاربر تایپ کرده بود. حالا با نشانهٔ نامرئی ALM درست نمایش داده می‌شود (`wordsToHtml` در `packages/templates/src/lib/text.ts`).

---

## کارهایی که فقط انسان می‌تواند انجام دهد

- **پژوهش بازار:** مصاحبه با ۲۰ نفر و نوشتن گزارش؛ تکمیل و تاریخ‌دار کردن جدول رقبا با حساب واقعی.
- **ارزیابی STT:**
  - جمع‌آوری ۲۰ نمونهٔ صوتی واقعی (لهجه و نویز) با رضایت‌نامه و نوشتن متن مرجع.
  - گرفتن حساب سرویس‌های STT داخلی و دادن مستند API آن‌ها برای نوشتن آداپتور.
  - اجرای `tools/stt-eval` و تصمیم دربارهٔ موتور زیرنویس.
- **بنچمارک رندر:** اجرای `tools/render-benchmark` روی سرور تولید داخلی با قیمت واقعی ساعت سرور، و به‌روز کردن `docs/ops/scaling.md`.
- **حقوقی:**
  - بازبینی وکیل روی `docs/legal/*` و پر کردن جاهای خالی ‹…›.
  - تصمیم دربارهٔ مجوز GSAP.
  - خرید مجوز ایران‌یکان‌اکس (در صورت نیاز).
  - بررسی مجوز صداهای Piper.
  - ثبت در سامانهٔ مؤدیان و اینماد.
- **حساب‌ها و کلیدها:** کاوه‌نگار و الگوی پیامک، زرین‌پال، ArvanCloud یا S3 داخلی، و ارائه‌دهنده‌های LLM، تصویر، ویدیو و حذف پس‌زمینه.
- **زیرساخت:**
  - سرورهای داخلی، کلاستر Kubernetes و KEDA، و سرور GPU.
  - آینهٔ داخلی بستهٔ HyperFrames (fork).
  - بارگذاری مدل‌های Whisper و Piper در volume. ممکن است مخزن مدل‌ها از داخل ایران در دسترس نباشد، پس مدل‌ها را جای دیگری دانلود و منتقل کنید.
- **محتوا:** موسیقی دست‌چین با مجوز؛ صحنه‌های مناسبت‌های بدون قالب (چهارشنبه‌سوری، سیزده‌بدر، روز مادر، پدر و معلم)؛ شنیدن و انتخاب صداهای TTS.
- **رشد:** استخدام تیم، جذب اینفلوئنسرها، بازاریابی، راه‌اندازی بتای عمومی پیش از نوروز.

## پیکربندی ارائه‌دهنده‌های واقعی

همهٔ متغیرها در `packages/shared/src/env.ts` تعریف شده‌اند (نمونه‌ها: `.env.example` و `deploy/.env.example`).
پیش‌فرض همهٔ ارائه‌دهنده‌ها `mock` است. با `NODE_ENV=production` باید `JWT_SECRET` (دست‌کم ۳۲ نویسه)، `PUBLIC_BASE_URL`،
`WEB_BASE_URL`، `TRUST_PROXY` (نه `true`) و `ADMIN_PHONES` تنظیم شوند.

### پیامک — کاوه‌نگار

```env
SMS_PROVIDER=kavenegar
KAVENEGAR_API_KEY=<کلید پنل کاوه‌نگار>
KAVENEGAR_OTP_TEMPLATE=tadvingari-otp   # نام الگوی تأییدشده (verify/lookup) در پنل؛ یک توکن: کد
KAVENEGAR_SENDER=<شمارهٔ اختصاصی، اختیاری>
```

### پرداخت — زرین‌پال و فاکتور رسمی

```env
PAYMENT_GATEWAY=zarinpal
ZARINPAL_MERCHANT_ID=<شناسهٔ ۳۶ نویسه‌ای پذیرنده>
ZARINPAL_SANDBOX=false                   # در تولید true رد می‌شود مگر ALLOW_TEST_PAYMENTS=true (فقط staging)
PAYMENT_CALLBACK_URL=https://<api-domain>/v1/payments/callback
VAT_PERCENT=10
SELLER_LEGAL_NAME=… SELLER_NATIONAL_ID=… SELLER_ECONOMIC_CODE=… SELLER_ADDRESS=… SELLER_POSTAL_CODE=… SELLER_PHONE=…
```

دامنهٔ callback باید در پنل زرین‌پال ثبت شود.

### زیرنویس (STT)

```env
# خودمیزبان (پیشنهادی): services/stt-whisper
STT_PROVIDER=whisper-service
WHISPER_SERVICE_URL=http://stt-whisper:8001
# سمت سرویس: WHISPER_MODEL (مثلاً large-v3 روی GPU)، WHISPER_DEVICE=cuda، WHISPER_COMPUTE_TYPE=float16،
# WHISPER_MODEL_DIR=/models، WHISPER_LOCAL_FILES_ONLY=true. سرویس را فقط در شبکهٔ داخلی در دسترس بگذارید؛
# کلاینت whisper-service نشانهٔ Bearer نمی‌فرستد، پس WHISPER_API_KEY را خالی بگذارید.

# یا سرویس سازگار با OpenAI (POST {base}/audio/transcriptions):
STT_PROVIDER=openai-compatible
STT_OPENAI_BASE_URL=https://<host>/v1
STT_OPENAI_API_KEY=<کلید>
STT_MODEL=<نام مدل نزد ارائه‌دهنده>
```

### مدل زبانی (LLM) و ترجمه

```env
LLM_PROVIDER=anthropic                  # یا openai-compatible
ANTHROPIC_API_KEY=<کلید>
ANTHROPIC_BASE_URL=https://api.anthropic.com   # یا آدرس پراکسی/دروازهٔ داخلی
ANTHROPIC_MODEL=<اختیاری؛ پیش‌فرض در env.ts>
# openai-compatible (POST {base}/chat/completions):
OPENAI_BASE_URL=https://<host>/v1
OPENAI_API_KEY=<کلید>
OPENAI_MODEL=<نام مدل>
TRANSLATION_PROVIDER=llm                # ترجمه با همان LLM
```

### صداگذاری (TTS)

```env
# خودمیزبان: services/tts-piper (docker compose --profile tts up -d tts-piper)
TTS_PROVIDER=http                       # زنجیرهٔ جایگزین: http,openai-compatible:<model>
TTS_BASE_URL=http://tts-piper:8002      # POST {base}/synthesize
TTS_API_KEY=<اختیاری؛ همان مقدار TTS_API_KEY سرویس>
# سمت سرویس: PIPER_VOICES_DIR=/models، PIPER_VOICE_MAP=<voice-id>=<model>[#speaker],…،
# PIPER_PRELOAD=fa-mina، PIPER_USE_CUDA=false. مدل‌ها: <model>.onnx و <model>.onnx.json.

# یا سرویس سازگار با OpenAI (POST {base}/audio/speech):
TTS_PROVIDER=openai-compatible:<model>
TTS_BASE_URL=https://<host>/v1          # در نبودش OPENAI_BASE_URL
TTS_API_KEY=<کلید>                      # در نبودش OPENAI_API_KEY
```

### تصویر، ویدیو و حذف پس‌زمینه

```env
IMAGE_PROVIDER=openai-compatible:<model>    # POST {IMAGE_API_URL}/images/generations
IMAGE_API_URL=https://<host>/v1             # در نبودش OPENAI_BASE_URL
IMAGE_API_KEY=<کلید>                        # در نبودش OPENAI_API_KEY

VIDEO_PROVIDER=http-async:<model>           # POST {VIDEO_API_URL}/generations، سپس پرسش وضعیت تا پایان
VIDEO_API_URL=https://<host>
VIDEO_API_KEY=<کلید>

BG_REMOVAL_PROVIDER=http                    # POST {BG_REMOVAL_API_URL}/api/remove (multipart؛ سازگار با rembg)
BG_REMOVAL_API_URL=http://<rembg-host>:7000
BG_REMOVAL_API_KEY=<اختیاری>
```

هزینهٔ دلاری هر مدل در جدول هزینهٔ `packages/ai` است و در حاشیهٔ سود و KPI به کار می‌رود. پس از انتخاب ارائه‌دهندهٔ
واقعی، هزینه را با قیمت قرارداد تطبیق دهید.

### ذخیره‌سازی — ArvanCloud یا هر S3 داخلی

```env
STORAGE_DRIVER=s3
S3_ENDPOINT=https://s3.ir-thr-at1.arvanstorage.ir   # endpoint منطقهٔ سطل
S3_REGION=default
S3_BUCKET=<نام سطل>
S3_ACCESS_KEY_ID=<کلید دسترسی>
S3_SECRET_ACCESS_KEY=<کلید محرمانه>
S3_FORCE_PATH_STYLE=true
S3_PUBLIC_URL=<اختیاری؛ دامنهٔ CDN برای فایل‌های عمومی>
SIGNED_URL_TTL_SEC=3600
```

### قیمت‌گذاری

```env
FX_RATE_RIAL_PER_USD=<نرخ آزاد روز>   # مقدار زنده از pricing_config در ادمین قابل تغییر است
FX_RATE_BUFFER=0.15
TOKEN_MARGIN=2.5
TOKEN_COST_USD=0.01
```

پس از هر تغییر، در صفحهٔ قیمت ادمین دکمهٔ «نرخ‌ها را بازبینی کردم» را بزنید تا چرخهٔ ۳۰ روزه از نو شروع شود.
