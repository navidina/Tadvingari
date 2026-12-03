import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { escapeHtml, findPaymentByAuthority, finalizePayment, getPayment, listPayments, MOCK_PAY_PATH, testPaymentsAllowed, type FinalizeResult } from '@tadvingari/billing';
import { AppError, formatRial, idParamSchema, isAppError, isUuid } from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import { canAccessOwned, paymentToDto, resolveBillingContext, sellerFromEnv, vatPercent } from '../wallet/context';

/** Web page the browser lands on after the gateway round-trip. */
export const PAYMENT_RESULT_PATH = '/billing/result';

const callbackQuerySchema = z.object({
  Authority: z.string().min(1).max(100),
  Status: z.string().max(10).optional(),
  format: z.enum(['json', 'redirect']).optional(),
});

const verifyBodySchema = z.object({
  authority: z.string().min(1).max(100),
  status: z.string().max(10).optional(),
});

const mockPayQuerySchema = z.object({
  authority: z.string().min(1).max(100),
  result: z.enum(['ok', 'fail']).optional(),
});

function resultBody(r: FinalizeResult) {
  return {
    status: r.status,
    ok: r.status === 'paid' || r.status === 'already_paid',
    payment: paymentToDto(r.payment),
    invoiceId: r.invoice?.id ?? r.payment.invoiceId,
    messageFa:
      r.status === 'paid' || r.status === 'already_paid'
        ? 'پرداخت با موفقیت انجام شد.'
        : r.status === 'canceled'
          ? 'پرداخت لغو شد.'
          : (r.verify?.messageFa ?? 'پرداخت ناموفق بود؛ در صورت کسر وجه، مبلغ تا ۷۲ ساعت بازگردانده می‌شود.'),
  };
}

async function finalize(app: FastifyInstance, req: FastifyRequest, authority: string, status: string | undefined): Promise<FinalizeResult> {
  return finalizePayment(
    app.db,
    app.payments,
    { authority, callbackQuery: { Authority: authority, ...(status !== undefined ? { Status: status } : {}) } },
    {
      seller: sellerFromEnv(app),
      vatPercent: await vatPercent(app),
      now: app.now(),
      onHookError: (err) => req.log.error({ err }, 'payment success hook failed'),
    },
  );
}

function wantsJson(req: FastifyRequest, format?: string): boolean {
  if (format === 'json') return true;
  if (format === 'redirect') return false;
  const accept = req.headers.accept ?? '';
  return accept.includes('application/json') && !accept.includes('text/html');
}

function resultRedirect(app: FastifyInstance, reply: FastifyReply, params: Record<string, string>): FastifyReply {
  const url = new URL(PAYMENT_RESULT_PATH, app.env.WEB_BASE_URL);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return reply.redirect(url.toString(), 302);
}

function mockPage(opts: { authority: string; amountRial: number | null; descriptionFa: string | null; okUrl: string; failUrl: string }): string {
  return `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>درگاه پرداخت آزمایشی</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f4f5;color:#18181b;font-family:Vazirmatn,Tahoma,sans-serif}
main{background:#fff;border:1px solid #e4e4e7;border-radius:12px;padding:24px;width:min(360px,calc(100% - 32px));text-align:center}
h1{font-size:18px;margin:0 0 8px}p{margin:4px 0;color:#52525b}.amount{font-size:20px;color:#18181b;margin:16px 0}
a{display:block;margin-top:12px;padding:10px;border-radius:8px;text-decoration:none;font-weight:600}
.ok{background:#16a34a;color:#fff}.fail{background:#e4e4e7;color:#18181b}
</style></head><body><main>
<h1>درگاه پرداخت آزمایشی</h1>
<p>این صفحه فقط در محیط توسعه نمایش داده می‌شود و پولی جابه‌جا نمی‌شود.</p>
${opts.descriptionFa ? `<p>${escapeHtml(opts.descriptionFa)}</p>` : ''}
<div class="amount">${opts.amountRial !== null ? escapeHtml(formatRial(opts.amountRial)) : ''}</div>
<a class="ok" href="${escapeHtml(opts.okUrl)}">پرداخت موفق</a>
<a class="fail" href="${escapeHtml(opts.failUrl)}">انصراف از پرداخت</a>
</main></body></html>`;
}

/**
 * Route area `payments` — gateway callback/verify (idempotent: credits tokens / activates the
 * subscription exactly once), the mock gateway's local pay page, and payment history.
 * Mounted at `/v1/payments`.
 */
const paymentsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'payments' }));

  /**
   * Gateway return URL (`PAYMENT_CALLBACK_URL`): `?Authority=…&Status=OK|NOK`. Browsers are
   * redirected to the web result page; API clients (`Accept: application/json` or `format=json`)
   * get JSON.
   */
  app.get('/callback', async (req, reply) => {
    const raw = req.query as Record<string, unknown>;
    const json = wantsJson(req, typeof raw.format === 'string' ? raw.format : undefined);
    let query: z.output<typeof callbackQuerySchema>;
    try {
      query = validate(req, { query: callbackQuerySchema }).query;
    } catch (err) {
      if (json) throw err;
      return resultRedirect(app, reply, { status: 'error', code: 'VALIDATION_ERROR' });
    }
    try {
      const r = await finalize(app, req, query.Authority, query.Status);
      if (json) return resultBody(r);
      return resultRedirect(app, reply, { status: r.status, paymentId: r.payment.id, ...(r.payment.refId ? { refId: r.payment.refId } : {}) });
    } catch (err) {
      if (json) throw err;
      req.log.warn({ err }, 'payment callback failed');
      return resultRedirect(app, reply, { status: 'error', code: isAppError(err) ? (err as AppError).code : 'INTERNAL' });
    }
  });

  /** JSON verify for SPA flows (same semantics as the callback). */
  app.post('/verify', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req) => {
    const { body } = validate(req, { body: verifyBodySchema });
    return resultBody(await finalize(app, req, body.authority, body.status));
  });

  /** Mock gateway pay page (only when PAYMENT_GATEWAY=mock). `?result=ok|fail` skips the page. */
  app.get(MOCK_PAY_PATH.replace('/v1/payments', ''), async (req, reply) => {
    // Defence in depth: the mock page "pays" for free, so it never exists in production (staging opt-in).
    if (app.payments.name !== 'mock' || !testPaymentsAllowed(app.env)) throw new AppError('NOT_FOUND');
    const { query } = validate(req, { query: mockPayQuerySchema });
    const payment = await findPaymentByAuthority(app.db, 'mock', query.authority);
    if (!payment) throw new AppError('NOT_FOUND', { messageFa: 'پرداختی با این شناسه پیدا نشد.' });
    const back = (status: 'OK' | 'NOK') => {
      const url = new URL(app.env.PAYMENT_CALLBACK_URL);
      url.searchParams.set('Authority', query.authority);
      url.searchParams.set('Status', status);
      return url.toString();
    };
    if (query.result) return reply.redirect(back(query.result === 'ok' ? 'OK' : 'NOK'), 302);
    return reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      .send(mockPage({ authority: query.authority, amountRial: payment.amountRial, descriptionFa: payment.descriptionFa, okUrl: back('OK'), failUrl: back('NOK') }));
  });

  app.get('/', { preHandler: app.requireUser }, async (req) => {
    const ctx = await resolveBillingContext(app, req, 'team.billing');
    return { items: (await listPayments(app.db, { userId: ctx.userId, teamId: ctx.teamId }, { limit: 100 })).map(paymentToDto) };
  });

  app.get('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    if (!isUuid(params.id)) throw new AppError('NOT_FOUND');
    const p = await getPayment(app.db, params.id);
    if (!p || !(await canAccessOwned(app, req.user!.id, p))) throw new AppError('NOT_FOUND', { messageFa: 'پرداخت پیدا نشد.' });
    return paymentToDto(p);
  });
};

export default paymentsRoutes;
