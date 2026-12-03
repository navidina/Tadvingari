import { and, desc, eq, payments, plans, sql, type DbOrTx } from '@tadvingari/db';
import { AppError, PLANS, type BillingPeriod, type InvoiceBuyer, type PlanId } from '@tadvingari/shared';
import { computeVat, getInvoice, issueInvoice, type InvoiceRow } from './invoices';
import { getTokenPackage } from './pricing';
import { activateSubscription } from './subscriptions';
import { addDays } from './time';
import type { PaymentGateway, PaymentVerifyResult, SellerInfo, WalletOwner } from './types';
import { credit, getOrCreateWallet } from './wallet';

export type PaymentRow = typeof payments.$inferSelect;
export type PaymentPurpose = PaymentRow['purpose'];

/*
 * Payment lifecycle:
 *   start*Checkout → payments row (pending) → gateway.request → redirect
 *   gateway callback → finalizePayment: verify with the gateway (outside any lock), then under a
 *   row lock on the payment: pending → paid exactly once, apply the purpose (credit tokens with
 *   idempotency key `payment:<id>` / activate the subscription), issue the invoice. Success hooks run
 *   after commit, only for the call that performed the transition.
 */

// ---------------------------------------------------------------------------------------------
// Success hooks (e.g. referral rewards)
// ---------------------------------------------------------------------------------------------

export interface PaymentSucceededEvent {
  paymentId: string;
  userId: string | null;
  teamId: string | null;
  walletId: string | null;
  purpose: PaymentPurpose;
  amountRial: number;
  meta: Record<string, unknown>;
  paidAt: Date;
  invoiceId: string | null;
}

export type PaymentSucceededHandler = (event: PaymentSucceededEvent, db: DbOrTx) => void | Promise<void>;

const paymentSucceededHandlers = new Set<PaymentSucceededHandler>();

/** Register a callback run once per successful payment (after commit). Returns an unsubscribe fn. */
export function onPaymentSucceeded(handler: PaymentSucceededHandler): () => void {
  paymentSucceededHandlers.add(handler);
  return () => paymentSucceededHandlers.delete(handler);
}

/** Run all handlers; a failing handler never affects the payment or the other handlers. */
export async function emitPaymentSucceeded(event: PaymentSucceededEvent, db: DbOrTx, onError?: (err: unknown) => void): Promise<void> {
  for (const handler of [...paymentSucceededHandlers]) {
    try {
      await handler(event, db);
    } catch (err) {
      onError?.(err);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------------------------

export interface CheckoutContext {
  userId: string;
  teamId?: string | null;
  callbackUrl: string;
  mobile?: string;
  email?: string;
  vatPercent: number;
  buyer?: InvoiceBuyer | null;
  now?: Date;
}

export interface CheckoutResult {
  paymentId: string;
  amountRial: number;
  subtotalRial: number;
  vatRial: number;
  redirectUrl: string;
  authority: string;
}

function ownerOf(ctx: Pick<CheckoutContext, 'userId' | 'teamId'>): WalletOwner {
  return ctx.teamId ? { type: 'team', teamId: ctx.teamId } : { type: 'user', userId: ctx.userId };
}

async function createPayment(
  db: DbOrTx,
  gateway: PaymentGateway,
  ctx: CheckoutContext,
  input: { purpose: PaymentPurpose; subtotalRial: number; descriptionFa: string; meta: Record<string, unknown> },
): Promise<CheckoutResult> {
  const vat = computeVat(input.subtotalRial, ctx.vatPercent);
  const wallet = await getOrCreateWallet(db, ownerOf(ctx));
  const [payment] = await db
    .insert(payments)
    .values({
      userId: ctx.userId,
      teamId: ctx.teamId ?? null,
      walletId: wallet.id,
      purpose: input.purpose,
      gateway: gateway.name,
      amountRial: vat.totalRial,
      status: 'pending',
      descriptionFa: input.descriptionFa,
      meta: {
        ...input.meta,
        subtotalRial: vat.subtotalRial,
        vatPercent: vat.vatPercent,
        vatRial: vat.vatRial,
        itemDescriptionFa: input.descriptionFa,
        ...(ctx.buyer ? { buyer: ctx.buyer } : {}),
      },
      ...(ctx.now ? { createdAt: ctx.now } : {}),
    })
    .returning();
  try {
    const req = await gateway.request({
      amountRial: vat.totalRial,
      descriptionFa: input.descriptionFa,
      callbackUrl: ctx.callbackUrl,
      orderId: payment!.id,
      mobile: ctx.mobile,
      email: ctx.email,
    });
    await db
      .update(payments)
      .set({ authority: req.authority, payload: { request: req.raw } })
      .where(eq(payments.id, payment!.id));
    return { paymentId: payment!.id, amountRial: vat.totalRial, subtotalRial: vat.subtotalRial, vatRial: vat.vatRial, redirectUrl: req.redirectUrl, authority: req.authority };
  } catch (err) {
    await db
      .update(payments)
      .set({ status: 'failed', payload: { requestError: err instanceof Error ? err.message : String(err) } })
      .where(eq(payments.id, payment!.id));
    throw err;
  }
}

/** Start buying a token package: price is computed live from pricing_config (+ VAT). */
export async function startPackageCheckout(db: DbOrTx, gateway: PaymentGateway, ctx: CheckoutContext & { packageId: string }): Promise<CheckoutResult> {
  const pkg = await getTokenPackage(db, ctx.packageId);
  if (!pkg || !pkg.row.active) throw new AppError('NOT_FOUND', { messageFa: 'بستهٔ توکن پیدا نشد.' });
  return createPayment(db, gateway, ctx, {
    purpose: 'token_package',
    subtotalRial: pkg.dto.priceRial,
    descriptionFa: `خرید ${pkg.row.nameFa} (${pkg.row.tokens} توکن)`,
    meta: { packageId: pkg.row.id, tokens: pkg.row.tokens, expiresInDays: pkg.row.expiresInDays, discountPercent: pkg.row.discountPercent },
  });
}

/** Plan price for a period from the DB `plans` row (seed defaults otherwise). */
export async function planPriceRial(db: DbOrTx, planId: PlanId, period: BillingPeriod): Promise<number> {
  const [row] = await db.select().from(plans).where(eq(plans.id, planId));
  if (row && !row.active) throw new AppError('NOT_FOUND', { messageFa: 'این پلن در حال حاضر قابل خرید نیست.' });
  if (!row) return PLANS[planId].defaultPriceRial[period];
  return period === 'yearly' ? row.priceYearlyRial : row.priceMonthlyRial;
}

/** Start a subscription purchase/renewal (activated when the payment is verified). */
export async function startSubscriptionCheckout(
  db: DbOrTx,
  gateway: PaymentGateway,
  ctx: CheckoutContext & { planId: Exclude<PlanId, 'free'>; period: BillingPeriod },
): Promise<CheckoutResult> {
  const price = await planPriceRial(db, ctx.planId, ctx.period);
  if (price <= 0) throw new AppError('BAD_REQUEST', { messageFa: 'این پلن رایگان است و نیازی به پرداخت ندارد.' });
  const periodFa = ctx.period === 'yearly' ? 'سالانه' : 'ماهانه';
  return createPayment(db, gateway, ctx, {
    purpose: 'subscription',
    subtotalRial: price,
    descriptionFa: `اشتراک ${periodFa} پلن ${PLANS[ctx.planId].nameFa}`,
    meta: { planId: ctx.planId, period: ctx.period },
  });
}

// ---------------------------------------------------------------------------------------------
// Verify / finalize
// ---------------------------------------------------------------------------------------------

export type FinalizeStatus = 'paid' | 'already_paid' | 'failed' | 'canceled' | 'not_pending';

export interface FinalizeResult {
  status: FinalizeStatus;
  payment: PaymentRow;
  invoice: InvoiceRow | null;
  verify?: PaymentVerifyResult;
}

export interface FinalizeOptions {
  seller: SellerInfo;
  vatPercent: number;
  now?: Date;
  /** Called with errors thrown by payment-success hooks. */
  onHookError?: (err: unknown) => void;
}

export async function findPaymentByAuthority(db: DbOrTx, gatewayName: string, authority: string): Promise<PaymentRow | null> {
  const [row] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.gateway, gatewayName), eq(payments.authority, authority)));
  return row ?? null;
}

async function applyPurpose(tx: DbOrTx, payment: PaymentRow, now: Date): Promise<void> {
  const meta = (payment.meta ?? {}) as Record<string, unknown>;
  if (payment.purpose === 'token_package') {
    const tokens = Number(meta.tokens);
    const days = Number(meta.expiresInDays);
    if (!payment.walletId || !Number.isInteger(tokens) || tokens <= 0) {
      throw new AppError('INTERNAL', { message: `Payment ${payment.id} has no package details` });
    }
    await credit(tx, {
      walletId: payment.walletId,
      amount: tokens,
      source: 'purchase',
      expiresAt: Number.isFinite(days) && days > 0 ? addDays(now, days) : null,
      refType: 'payment',
      refId: payment.id,
      descriptionFa: payment.descriptionFa ?? 'خرید بستهٔ توکن',
      idempotencyKey: `payment:${payment.id}`,
      createdById: payment.userId ?? undefined,
      meta: { packageId: meta.packageId },
      now,
    });
    return;
  }
  if (payment.purpose === 'subscription') {
    const planId = meta.planId as Exclude<PlanId, 'free'>;
    const period = (meta.period as BillingPeriod | undefined) ?? 'monthly';
    if (planId !== 'pro' && planId !== 'business') throw new AppError('INTERNAL', { message: `Payment ${payment.id} has no plan` });
    const owner: WalletOwner = payment.teamId ? { type: 'team', teamId: payment.teamId } : { type: 'user', userId: payment.userId! };
    await activateSubscription(tx, { owner, planId, period, paymentId: payment.id, now });
    return;
  }
  throw new AppError('INTERNAL', { message: `Unsupported payment purpose ${payment.purpose}` });
}

/**
 * Handle a gateway return for `authority`: verify and, on success, mark paid + apply + invoice
 * exactly once. Safe to call any number of times, concurrently (double callbacks credit once).
 */
export async function finalizePayment(
  db: DbOrTx,
  gateway: PaymentGateway,
  input: { authority: string; callbackQuery?: Record<string, string | undefined> },
  opts: FinalizeOptions,
): Promise<FinalizeResult> {
  const now = opts.now ?? new Date();
  const payment = await findPaymentByAuthority(db, gateway.name, input.authority);
  if (!payment) throw new AppError('NOT_FOUND', { messageFa: 'پرداختی با این شناسه پیدا نشد.' });
  if (payment.status === 'paid') return { status: 'already_paid', payment, invoice: await invoiceFor(db, payment) };
  if (payment.status !== 'pending') return { status: 'not_pending', payment, invoice: null };

  const verify = await gateway.verify({ authority: input.authority, amountRial: payment.amountRial, callbackQuery: input.callbackQuery });

  if (!verify.ok) {
    const canceled = verify.code === 'NOK';
    const [updated] = await db
      .update(payments)
      .set({
        status: canceled ? 'canceled' : 'failed',
        payload: sql`coalesce(${payments.payload}, '{}'::jsonb) || ${JSON.stringify({ verify: verify.raw, verifyCode: verify.code ?? null })}::jsonb`,
      })
      .where(and(eq(payments.id, payment.id), eq(payments.status, 'pending')))
      .returning();
    if (!updated) {
      // Someone else finalized it meanwhile.
      const [fresh] = await db.select().from(payments).where(eq(payments.id, payment.id));
      return { status: fresh!.status === 'paid' ? 'already_paid' : 'not_pending', payment: fresh!, invoice: fresh!.status === 'paid' ? await invoiceFor(db, fresh!) : null, verify };
    }
    return { status: canceled ? 'canceled' : 'failed', payment: updated, invoice: null, verify };
  }

  const outcome = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(payments).where(eq(payments.id, payment.id)).for('update');
    if (!locked) throw new AppError('NOT_FOUND');
    if (locked.status === 'paid') return { transitioned: false, payment: locked };
    if (locked.status !== 'pending') return { transitioned: false, payment: locked };
    const [paid] = await tx
      .update(payments)
      .set({
        status: 'paid',
        refId: verify.refId ?? null,
        cardPanMasked: verify.cardPanMasked ?? null,
        paidAt: now,
        payload: { ...(locked.payload ?? {}), verify: verify.raw },
      })
      .where(eq(payments.id, locked.id))
      .returning();
    await applyPurpose(tx, paid!, now);
    const invoice = await issueInvoice(tx, { paymentId: paid!.id, seller: opts.seller, vatPercent: opts.vatPercent, issuedAt: now });
    return { transitioned: true, payment: { ...paid!, invoiceId: invoice.id } };
  });

  if (!outcome.transitioned) {
    const p = outcome.payment;
    return { status: p.status === 'paid' ? 'already_paid' : 'not_pending', payment: p, invoice: p.status === 'paid' ? await invoiceFor(db, p) : null, verify };
  }
  const invoice = await invoiceFor(db, outcome.payment);
  await emitPaymentSucceeded(
    {
      paymentId: outcome.payment.id,
      userId: outcome.payment.userId,
      teamId: outcome.payment.teamId,
      walletId: outcome.payment.walletId,
      purpose: outcome.payment.purpose,
      amountRial: outcome.payment.amountRial,
      meta: (outcome.payment.meta ?? {}) as Record<string, unknown>,
      paidAt: outcome.payment.paidAt ?? now,
      invoiceId: invoice?.id ?? null,
    },
    db,
    opts.onHookError,
  );
  return { status: 'paid', payment: outcome.payment, invoice, verify };
}

async function invoiceFor(db: DbOrTx, payment: PaymentRow): Promise<InvoiceRow | null> {
  if (!payment.invoiceId) return null;
  return getInvoice(db, payment.invoiceId);
}

export async function getPayment(db: DbOrTx, id: string): Promise<PaymentRow | null> {
  const [row] = await db.select().from(payments).where(eq(payments.id, id));
  return row ?? null;
}

export async function listPayments(db: DbOrTx, owner: { userId: string; teamId?: string | null }, opts: { limit?: number } = {}): Promise<PaymentRow[]> {
  const cond = owner.teamId ? eq(payments.teamId, owner.teamId) : and(eq(payments.userId, owner.userId), sql`${payments.teamId} IS NULL`);
  return db
    .select()
    .from(payments)
    .where(cond)
    .orderBy(desc(payments.createdAt))
    .limit(Math.min(Math.max(opts.limit ?? 20, 1), 100));
}
