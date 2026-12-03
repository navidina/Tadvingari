import { z } from 'zod';
import { billingPeriodSchema, planIdSchema } from '../plans';

export const walletDtoSchema = z.object({
  id: z.string(),
  ownerType: z.enum(['user', 'team']),
  balance: z.number().int(),
  reserved: z.number().int(),
  /** balance − reserved */
  available: z.number().int(),
  /** Tokens that expire soonest and when. */
  nextExpiry: z.object({ tokens: z.number().int(), expiresAt: z.string() }).nullable(),
});
export type WalletDto = z.infer<typeof walletDtoSchema>;

export const walletTransactionDtoSchema = z.object({
  id: z.string(),
  type: z.string(),
  amount: z.number().int(),
  balanceAfter: z.number().int(),
  refType: z.string().nullable(),
  refId: z.string().nullable(),
  descriptionFa: z.string().nullable(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
});
export type WalletTransactionDto = z.infer<typeof walletTransactionDtoSchema>;

export const tokenPackageDtoSchema = z.object({
  id: z.string(),
  nameFa: z.string(),
  tokens: z.number().int(),
  discountPercent: z.number(),
  priceRial: z.number().int(),
  /** Price without the volume discount, for strike-through display. */
  listPriceRial: z.number().int(),
  expiresInDays: z.number().int(),
});
export type TokenPackageDto = z.infer<typeof tokenPackageDtoSchema>;

export const planDtoSchema = z.object({
  id: planIdSchema,
  nameFa: z.string(),
  descriptionFa: z.string(),
  featuresFa: z.array(z.string()),
  priceRial: z.object({ monthly: z.number().int(), yearly: z.number().int() }),
  entitlements: z.record(z.string(), z.unknown()),
});
export type PlanDto = z.infer<typeof planDtoSchema>;

/** POST /v1/wallet/purchase — buy a token package. */
export const purchaseTokensBodySchema = z.object({
  packageId: z.string().min(1),
  teamId: z.string().optional(),
});
export type PurchaseTokensBody = z.infer<typeof purchaseTokensBodySchema>;

/** POST /v1/billing/subscribe */
export const subscribeBodySchema = z.object({
  planId: planIdSchema.exclude(['free']),
  period: billingPeriodSchema.default('monthly'),
  teamId: z.string().optional(),
});
export type SubscribeBody = z.input<typeof subscribeBodySchema>;

/** Response of purchase/subscribe: redirect the browser to the gateway. */
export const paymentStartResponseSchema = z.object({
  paymentId: z.string(),
  amountRial: z.number().int(),
  redirectUrl: z.string(),
});
export type PaymentStartResponse = z.infer<typeof paymentStartResponseSchema>;

export const paymentDtoSchema = z.object({
  id: z.string(),
  status: z.enum(['pending', 'paid', 'failed', 'canceled', 'refunded']),
  amountRial: z.number().int(),
  gateway: z.string(),
  refId: z.string().nullable(),
  purpose: z.enum(['token_package', 'subscription', 'marketplace']),
  invoiceId: z.string().nullable(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
});
export type PaymentDto = z.infer<typeof paymentDtoSchema>;

/** Buyer legal info for official invoices (فاکتور رسمی). */
export const invoiceBuyerSchema = z.object({
  buyerType: z.enum(['individual', 'company']),
  name: z.string().trim().min(2).max(200),
  nationalId: z.string().trim().regex(/^\d{10,11}$/).optional(),
  economicCode: z.string().trim().max(20).optional(),
  postalCode: z.string().trim().regex(/^\d{10}$/).optional(),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(20).optional(),
});
export type InvoiceBuyer = z.infer<typeof invoiceBuyerSchema>;

export const invoiceDtoSchema = z.object({
  id: z.string(),
  number: z.string(),
  paymentId: z.string().nullable(),
  buyer: invoiceBuyerSchema.nullable(),
  subtotalRial: z.number().int(),
  vatRial: z.number().int(),
  totalRial: z.number().int(),
  issuedAt: z.string(),
  items: z.array(z.object({ descriptionFa: z.string(), quantity: z.number(), unitPriceRial: z.number().int(), totalRial: z.number().int() })),
});
export type InvoiceDto = z.infer<typeof invoiceDtoSchema>;
