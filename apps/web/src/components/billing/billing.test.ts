import { describe, expect, it } from 'vitest';
import { PLANS } from '@tadvingari/shared';
import { defaultPackages, defaultPlans, yearlySavingMonths } from './plans';
import { VAT_PERCENT_DEFAULT, withVat } from './money';
import { validateLegalInfo } from './legal';
import { numberToWordsFa } from './words';

describe('numberToWordsFa', () => {
  it('spells numbers in Persian', () => {
    expect(numberToWordsFa(0)).toBe('صفر');
    expect(numberToWordsFa(15)).toBe('پانزده');
    expect(numberToWordsFa(21)).toBe('بیست و یک');
    expect(numberToWordsFa(305)).toBe('سیصد و پنج');
    expect(numberToWordsFa(1000)).toBe('یک هزار');
    expect(numberToWordsFa(2_990_000)).toBe('دو میلیون و نهصد و نود هزار');
    expect(numberToWordsFa(-7)).toBe('منفی هفت');
  });
});

describe('checkout', () => {
  it('adds VAT on top of the subtotal', () => {
    expect(VAT_PERCENT_DEFAULT).toBe(10);
    expect(withVat(1_000_000)).toEqual({ subtotal: 1_000_000, vat: 100_000, total: 1_100_000 });
    expect(withVat(1_000_000, 0).total).toBe(1_000_000);
  });
});

describe('legal info validation', () => {
  it('normalizes Persian digits and drops blanks', () => {
    const { value, errors } = validateLegalInfo({ buyerType: 'individual', name: '  علی رضایی ', nationalId: '۰۰۱۲۳۴۵۶۷۸', postalCode: '', address: ' ' });
    expect(errors).toEqual({});
    expect(value).toEqual({ buyerType: 'individual', name: 'علی رضایی', nationalId: '0012345678' });
  });

  it('reports field errors in Persian', () => {
    const { errors } = validateLegalInfo({ buyerType: 'company', name: 'ش', postalCode: '123' });
    expect(errors.name).toBe('نام شرکت را وارد کنید.');
    expect(errors.nationalId).toBe('شناسهٔ ملی شرکت الزامی است.');
    expect(errors.postalCode).toBe('کد پستی ۱۰ رقم است.');
  });
});

describe('catalog', () => {
  it('builds plans from the shared defaults', () => {
    const plans = defaultPlans();
    expect(plans.map((p) => p.id)).toEqual(Object.keys(PLANS));
    const pro = plans.find((p) => p.id === 'pro')!;
    expect(pro.priceRial).toEqual({ monthly: 2_990_000, yearly: 29_900_000 });
    expect(yearlySavingMonths(pro)).toBe(2);
    expect(yearlySavingMonths({ priceRial: { monthly: 0, yearly: 0 } })).toBe(0);
  });

  it('prices packages with a volume discount and whole Toman', () => {
    const pkgs = defaultPackages();
    expect(pkgs.length).toBeGreaterThan(0);
    for (const p of pkgs) {
      expect(p.priceRial % 10).toBe(0);
      expect(p.priceRial).toBeLessThanOrEqual(p.listPriceRial);
    }
    const starter = pkgs.find((p) => p.id === 'starter')!;
    expect(starter.priceRial).toBe(starter.listPriceRial);
  });
});
