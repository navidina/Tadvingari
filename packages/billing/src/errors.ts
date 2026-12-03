import { AppError, formatNumber } from '@tadvingari/shared';

/** Thrown by reserve/debit when the wallet's available tokens are not enough (HTTP 402). */
export class InsufficientTokensError extends AppError {
  readonly required: number;
  readonly available: number;

  constructor(required: number, available: number) {
    super('INSUFFICIENT_TOKENS', {
      message: `Insufficient tokens: required ${required}, available ${available}`,
      messageFa: `موجودی توکن کافی نیست؛ این عملیات ${formatNumber(required)} توکن لازم دارد و موجودی قابل استفادهٔ شما ${formatNumber(available)} توکن است.`,
      details: { required, available },
    });
    this.required = required;
    this.available = available;
  }
}

/** Assert a positive (or non-negative) integer token amount. */
export function assertTokenAmount(amount: number, field = 'amount', allowZero = false): void {
  if (!Number.isInteger(amount) || amount < 0 || (!allowZero && amount === 0)) {
    throw new AppError('VALIDATION_ERROR', {
      message: `${field} must be a ${allowZero ? 'non-negative' : 'positive'} integer`,
      details: { field, value: amount },
    });
  }
}
