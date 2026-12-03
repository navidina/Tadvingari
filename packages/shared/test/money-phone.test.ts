import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDuration,
  formatNumber,
  formatRial,
  formatTokens,
  formatToman,
  iranMobileSchema,
  isValidIranMobile,
  maskPhone,
  normalizeIranMobile,
  rialToToman,
  toE164IranMobile,
  tomanToRial,
} from '../src/index';

describe('money formatting', () => {
  it('groups digits with Persian separator', () => {
    expect(formatNumber(1234567)).toBe('۱٬۲۳۴٬۵۶۷');
    expect(formatNumber(1234567, { persian: false })).toBe('1,234,567');
    expect(formatNumber(-1500)).toBe('-۱٬۵۰۰');
    expect(formatNumber(12.5, { fractionDigits: 1 })).toBe('۱۲٫۵');
  });
  it('formats Rial and Toman from Rial amounts', () => {
    expect(formatRial(125000)).toBe('۱۲۵٬۰۰۰ ریال');
    expect(formatToman(125000)).toBe('۱۲٬۵۰۰ تومان');
    expect(formatToman(125000, { persian: false })).toBe('12,500 Toman');
    expect(rialToToman(125005)).toBe(12500);
    expect(tomanToRial(12500)).toBe(125000);
  });
  it('formats tokens, durations and bytes', () => {
    expect(formatTokens(12)).toBe('۱۲ توکن');
    expect(formatDuration(65)).toBe('۱:۰۵');
    expect(formatDuration(3725, { persian: false })).toBe('1:02:05');
    expect(formatBytes(1536 * 1024)).toBe('۱٫۵ مگابایت');
    expect(formatBytes(500)).toBe('۵۰۰ بایت');
  });
});

describe('Iranian mobile numbers', () => {
  it.each([
    ['09121234567', '09121234567'],
    ['9121234567', '09121234567'],
    ['+989121234567', '09121234567'],
    ['989121234567', '09121234567'],
    ['00989121234567', '09121234567'],
    ['۰۹۱۲ ۱۲۳ ۴۵۶۷', '09121234567'],
    ['0912-123-4567', '09121234567'],
    ['(0935) 123 4567', '09351234567'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeIranMobile(input)).toBe(expected);
  });
  it.each(['', '0912123456', '091212345678', '08121234567', '+19121234567', 'abc'])('rejects %s', (input) => {
    expect(normalizeIranMobile(input)).toBeNull();
    expect(isValidIranMobile(input)).toBe(false);
  });
  it('E.164 and masking', () => {
    expect(toE164IranMobile('09121234567')).toBe('+989121234567');
    expect(() => toE164IranMobile('123')).toThrow();
    expect(maskPhone('+989121234567')).toBe('0912***4567');
  });
  it('zod schema outputs canonical form', () => {
    expect(iranMobileSchema.parse('+98 912 123 4567')).toBe('09121234567');
    const r = iranMobileSchema.safeParse('12345');
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toContain('موبایل');
  });
});
