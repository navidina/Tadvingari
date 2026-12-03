# API عمومی رندر تدوین‌گر / Tadvingari Public Render API

> نسخه: `v1` · پایه / Base URL: `https://api.<your-domain>/v1/public`
>
> این سند دوزبانه است: هر بخش ابتدا به فارسی و سپس به انگلیسی آمده است.
> This document is bilingual: each section is in Persian first, then English.

---

## ۱. معرفی / Overview

**فارسی —** با API عمومی می‌توانید از سرور خودتان (فروشگاه، CRM، ربات) ویدیو را از روی قالب‌های
تدوین‌گر بسازید: یک قالب و پارامترهایش (متن، رنگ، تصویر) را می‌فرستید، تدوین‌گر یک پروژه در فضای تیم
شما می‌سازد، رندر را در صف قرار می‌دهد و پس از پایان، لینک دانلود را برمی‌گرداند یا با وب‌هوک امضاشده
خبر می‌دهد. API فقط در **پلن کسب‌وکار** فعال است و کلیدها متعلق به تیم هستند.

**English —** The public API lets your backend (shop, CRM, bot) produce videos from Tadvingari
templates: send a template id and its parameters (text, colours, images); Tadvingari creates a project
in your team workspace, queues a render and, when done, returns a download link and/or calls your
signed webhook. The API is available on the **Business plan**; keys belong to a team.

---

## ۲. احراز هویت و کلیدها / Authentication & keys

**فارسی**
- کلید را در پنل تیم (یا `POST /v1/apikeys` با هدر `X-Team-Id`) بسازید. فقط مالک یا مدیر تیم مجاز است.
- کلید کامل (`tdv_<8hex>_<secret>`) **فقط یک بار** نمایش داده می‌شود؛ ما فقط هش SHA-256 و پیشوند
  (`tdv_<8hex>`) آن را نگه می‌داریم. اگر گم شد، کلید جدید بسازید و قدیمی را باطل کنید.
- هر درخواست باید هدر `X-Api-Key: <کلید>` داشته باشد. کلید باطل‌شده یا منقضی‌شده خطای `401
  API_KEY_INVALID` می‌دهد؛ نبود دامنهٔ دسترسی لازم خطای `403 FORBIDDEN` با `details.requiredScope`.
- اگر پلن تیم از کسب‌وکار پایین‌تر برود، ساخت رندر با `403 PLAN_REQUIRED` رد می‌شود.

**English**
- Create a key in the team dashboard (or `POST /v1/apikeys` with `X-Team-Id`); team owner/admin only.
- The full key (`tdv_<8hex>_<secret>`) is shown **once**; only its SHA-256 hash and prefix
  (`tdv_<8hex>`) are stored. Lost keys cannot be recovered — create a new one and revoke the old one.
- Send `X-Api-Key: <key>` on every request. Revoked/expired keys → `401 API_KEY_INVALID`; a missing
  scope → `403 FORBIDDEN` with `details.requiredScope`.
- If the team drops below the Business plan, render creation fails with `403 PLAN_REQUIRED`.

### دامنه‌های دسترسی / Scopes

| scope | فارسی | English | پیش‌فرض / default |
|---|---|---|---|
| `render` | ساخت رندر (همان `render:write`) | create renders (the `render:write` scope) | ✓ |
| `templates:read` | خواندن فهرست قالب‌ها | list templates | ✓ |
| `jobs:read` | خواندن وضعیت رندرها | read render status | ✓ |
| `assets:write` | بارگذاری فایل (رزرو برای آینده) | upload files (reserved) | — |

مدیریت کلیدها / Key management (Bearer token of a team admin + `X-Team-Id`):
`GET /v1/apikeys/scopes`, `POST /v1/apikeys {name, scopes?, expiresInDays?}`, `GET /v1/apikeys`,
`DELETE /v1/apikeys/:id`, `GET /v1/apikeys/:id/webhook-secret`.

---

## ۳. محدودیت نرخ / Rate limits

**فارسی —** محدودیت‌ها به ازای **هر کلید** (نه هر IP) اعمال می‌شوند. در صورت عبور، پاسخ `429` با
هدرهای `x-ratelimit-limit`، `x-ratelimit-remaining`، `x-ratelimit-reset` و `retry-after` برمی‌گردد.
علاوه بر این، سهمیهٔ دقیقهٔ رندر ماهانهٔ پلن و موجودی توکن کیف پول تیم هم بررسی می‌شود.

**English —** Limits are **per key** (not per IP). Exceeding one returns `429` with
`x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` and `retry-after`. The plan's
monthly render minutes and the team wallet's token balance also apply.

| endpoint | limit |
|---|---|
| `GET /templates` | 120 / minute |
| `POST /renders` | 30 / minute |
| `GET /renders` | 300 / minute |
| `GET /renders/:id` | 600 / minute |

---

## ۴. نقاط پایانی / Endpoints

### `GET /v1/public/templates` — scope `templates:read`

**فارسی —** فهرست قالب‌های قابل استفاده (انواع `motion` و `scene`) با پارامترهایشان. فیلتر اختیاری:
`?aspect=9:16|1:1|16:9` و `?category=`.
**English —** Lists usable templates (`motion` and `scene` kinds) with their parameter definitions.
Optional filters: `?aspect=` and `?category=`.

```json
{
  "items": [
    {
      "id": "motion.title",
      "kind": "motion",
      "category": "general",
      "nameFa": "عنوان پرانرژی",
      "premium": false,
      "aspects": ["9:16", "1:1", "16:9"],
      "defaultDurationSec": 5,
      "params": [
        { "key": "title", "labelFa": "عنوان", "type": "textarea", "default": "فروش ویژهٔ پاییزه", "maxLength": 80 },
        { "key": "textColor", "labelFa": "رنگ عنوان", "type": "color", "default": "#FFFFFF" }
      ]
    }
  ]
}
```

انواع پارامتر / Param types: `text`, `textarea` (string, `maxLength`), `color` (`#RGB[A]`,
`#RRGGBB[AA]`, `rgb()/hsl()`), `number` (`min`/`max`), `boolean`, `select` (one of `options[].value`),
`image` (an **asset id of your team**, uploaded in the app).

### `POST /v1/public/renders` — scope `render`

درخواست / Request:

```http
POST /v1/public/renders
X-Api-Key: tdv_1a2b3c4d_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
Idempotency-Key: order-1042-video
Content-Type: application/json

{
  "templateId": "motion.title",
  "params": { "title": "حراج بزرگ زمستانه", "textColor": "#FFD400" },
  "aspect": "9:16",
  "quality": "1080p",
  "durationSec": 6,
  "callbackUrl": "https://shop.example.com/hooks/tadvingari",
  "title": "ویدیوی سفارش ۱۰۴۲",
  "externalId": "order-1042"
}
```

| field | type | فارسی | English |
|---|---|---|---|
| `templateId` | string, required | شناسهٔ قالب از `GET /templates` | template id |
| `params` | object | مقادیر پارامترها؛ موارد ناگفته = مقدار پیش‌فرض | param values; omitted = default |
| `aspect` | `9:16` \| `1:1` \| `16:9` | نسبت تصویر (باید در `aspects` قالب باشد) | must be in the template's `aspects` |
| `quality` | `720p` \| `1080p` (default `1080p`) | کیفیت خروجی؛ هزینهٔ توکن طبق سیاست پلن | output quality; token cost per plan policy |
| `durationSec` | 1–60 | مدت ویدیو؛ پیش‌فرض مدت قالب | defaults to the template duration |
| `callbackUrl` | https URL | آدرس وب‌هوک (فقط https عمومی) | webhook URL (public https only) |
| `title` | string | عنوان پروژه در پنل | project title in the dashboard |
| `externalId` | string ≤ 120 | شناسهٔ دلخواه شما که برگردانده می‌شود | your reference, echoed back |

پاسخ / Response `202 Accepted` (هدر `Location: /v1/public/renders/<id>`):

```json
{
  "id": "6f7c0a9e-…",
  "status": "queued",
  "progress": 0,
  "projectId": "b1d2…",
  "templateId": "motion.title",
  "externalId": "order-1042",
  "quality": "1080p",
  "watermark": false,
  "durationSec": 6,
  "tokensReserved": 0,
  "tokensCharged": null,
  "output": null,
  "error": null,
  "createdAt": "2026-06-01T10:00:00.000Z",
  "finishedAt": null,
  "statusUrl": "https://api.<your-domain>/v1/public/renders/6f7c0a9e-…"
}
```

خطاها / Errors: `400 VALIDATION_ERROR` (`details.issues[]` with `path` such as `params.textColor`,
`aspect`, `callbackUrl`), `404 NOT_FOUND` (unknown template), `403 PLAN_REQUIRED` (plan or premium
template), `402 INSUFFICIENT_TOKENS`, `402 QUOTA_EXCEEDED` (monthly render minutes), `409 CONFLICT` (same
idempotency key still in progress), `429` (rate limit), `503 SERVICE_UNAVAILABLE` (queue down; safe to
retry with the same `Idempotency-Key`).

#### تکرارناپذیری / Idempotency

**فارسی —** هدر اختیاری `Idempotency-Key` (۸ تا ۱۰۰ کاراکتر) را برای هر ویدیو یکتا بفرستید. تا ۲۴ ساعت،
تکرار درخواست با همان کلید رندر جدیدی نمی‌سازد و همان رندر را با کد `200` و هدر
`Idempotent-Replayed: true` برمی‌گرداند. اگر درخواست اول هنوز در حال پردازش باشد، پاسخ `409` است.
کلیدها در محدودهٔ هر کلید API جدا هستند.

**English —** Send an optional `Idempotency-Key` header (8–100 chars), unique per video. For 24 hours
a retry with the same key does not create a new render; it returns the original one with `200` and
`Idempotent-Replayed: true`. If the first request is still being processed you get `409`. Keys are
scoped to the API key.

### `GET /v1/public/renders/:id` — scope `jobs:read`

**فارسی —** وضعیت رندر: `queued`، `running`، `succeeded`، `failed`، `canceled`. پس از موفقیت،
`output.downloadUrl` یک لینک امضاشده و موقت است (`output.expiresAt`)؛ برای لینک تازه دوباره همین
نقطه را صدا بزنید. رندرهای تیم‌های دیگر `404` برمی‌گردانند.

**English —** Status is one of `queued`, `running`, `succeeded`, `failed`, `canceled`. On success
`output.downloadUrl` is a short-lived signed URL (`output.expiresAt`); call again for a fresh one.
Renders of other teams return `404`.

```json
{
  "id": "6f7c0a9e-…",
  "status": "succeeded",
  "progress": 100,
  "output": {
    "downloadUrl": "https://cdn…/renders/…mp4?X-Amz-Signature=…",
    "expiresAt": "2026-06-01T11:00:00.000Z",
    "durationSec": 6,
    "width": 1080,
    "height": 1920,
    "quality": "1080p"
  },
  "error": null
}
```

### `GET /v1/public/renders?limit=20&before=<ISO date>` — scope `jobs:read`

**فارسی —** رندرهای تیم (جدیدترین اول). برای صفحهٔ بعد مقدار `nextBefore` را به `before` بدهید.
**English —** The team's API renders, newest first. Pass `nextBefore` as `before` for the next page.

---

## ۵. وب‌هوک‌ها / Webhooks

**فارسی —** اگر `callbackUrl` بدهید، پس از پایان رندر یک درخواست `POST` با بدنهٔ JSON به آن ارسال
می‌شود. پاسخ 2xx یعنی تحویل موفق؛ پاسخ 5xx، 408، 429 یا خطای شبکه تا ۴ بار با فاصلهٔ ۱، ۴ و ۱۶
ثانیه دوباره تلاش می‌شود؛ سایر 4xxها تلاش مجدد ندارند. آدرس باید https و روی IP عمومی باشد
(آدرس‌های داخلی/خصوصی رد می‌شوند). همیشه با `GET /renders/:id` هم می‌توانید وضعیت را بخوانید.

**English —** With a `callbackUrl`, a JSON `POST` is sent when the render finishes. 2xx = delivered;
5xx/408/429/network errors are retried up to 4 attempts (1 s, 4 s, 16 s backoff); other 4xx are not
retried. The URL must be https on a public address (private/internal addresses are refused). You can
always poll `GET /renders/:id` as well.

رویدادها / Events: `render.succeeded`, `render.failed`, `render.canceled`.

هدرها / Headers:

| header | value |
|---|---|
| `X-Tadvingari-Event` | event name |
| `X-Tadvingari-Delivery` | unique delivery id (= `payload.id`, use it to dedupe) |
| `X-Tadvingari-Signature` | `t=<unix seconds>,v1=<hex HMAC-SHA256>` |

بدنه / Body:

```json
{
  "id": "0d9a…",
  "type": "render.succeeded",
  "createdAt": "2026-06-01T10:01:05.000Z",
  "data": {
    "id": "6f7c0a9e-…",
    "status": "succeeded",
    "projectId": "b1d2…",
    "templateId": "motion.title",
    "output": { "downloadUrl": "https://…", "expiresAt": "…", "durationSec": 6, "width": 1080, "height": 1920, "quality": "1080p" },
    "error": null,
    "createdAt": "2026-06-01T10:00:00.000Z",
    "finishedAt": "2026-06-01T10:01:04.000Z"
  }
}
```

### بررسی امضا / Verifying the signature

**فارسی —** راز امضا (`whsec_…`) هنگام ساخت کلید نمایش داده می‌شود و با
`GET /v1/apikeys/:id/webhook-secret` قابل دریافت است. امضا HMAC-SHA256 با این راز روی رشتهٔ
`"<t>.<بدنهٔ خام>"` است. بدنهٔ **خام** (پیش از JSON.parse) را استفاده کنید، با مقایسهٔ زمان‌ثابت مقایسه
کنید و امضاهای قدیمی‌تر از ۵ دقیقه را رد کنید (جلوگیری از تکرار).

**English —** The signing secret (`whsec_…`) is shown when the key is created and is available from
`GET /v1/apikeys/:id/webhook-secret`. The signature is HMAC-SHA256 with that secret over
`"<t>.<raw body>"`. Use the **raw** body (before JSON parsing), compare in constant time and reject
timestamps older than 5 minutes (replay protection).

Node.js:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyTadvingari(secret, rawBody, header, toleranceSec = 300) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=', 2)));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const given = Buffer.from(parts.v1 ?? '', 'hex');
  const want = Buffer.from(expected, 'hex');
  return given.length === want.length && timingSafeEqual(given, want);
}
```

Python:

```python
import hmac, hashlib, time

def verify_tadvingari(secret: str, raw_body: bytes, header: str, tolerance: int = 300) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    t = int(parts.get("t", "0"))
    if abs(time.time() - t) > tolerance:
        return False
    expected = hmac.new(secret.encode(), f"{t}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, parts.get("v1", ""))
```

Server side, the same helpers ship in the API package: `signWebhook`, `verifyWebhookSignature`,
`webhookSecretFor` (`@tadvingari/api/webhooks`).

---

## ۶. نمونهٔ کامل / End-to-end example

```bash
# 1) templates
curl -s https://api.<your-domain>/v1/public/templates?aspect=9:16 -H "X-Api-Key: $TADV_KEY"

# 2) create a render
curl -s -X POST https://api.<your-domain>/v1/public/renders \
  -H "X-Api-Key: $TADV_KEY" -H "Idempotency-Key: order-1042-video" -H "Content-Type: application/json" \
  -d '{"templateId":"motion.title","params":{"title":"حراج بزرگ"},"aspect":"9:16"}'

# 3) poll until succeeded (or wait for the webhook)
curl -s https://api.<your-domain>/v1/public/renders/<id> -H "X-Api-Key: $TADV_KEY"
```

## ۷. قالب خطا / Error format

همهٔ خطاها / All errors:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "messageFa": "اطلاعات ارسال‌شده معتبر نیست.", "details": { "issues": [{ "path": "params.textColor", "message": "invalid color", "code": "invalid_format" }] } } }
```

`messageFa` برای نمایش به کاربر فارسی‌زبان مناسب است؛ منطق برنامهٔ خود را بر اساس `code` بنویسید.
`messageFa` is suitable for Persian end users; branch your code on `code`.
