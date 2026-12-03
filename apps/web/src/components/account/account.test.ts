import { describe, expect, it } from 'vitest';
import { JOB_STATUS_LABELS_FA } from '@tadvingari/shared';
import type { JobSnapshot } from '@/components/editor/jobs';
import type { JobListItem } from '@/lib/api/workspace';
import { describeUserAgent } from '@/lib/api/account';
import { applySnapshot } from './job-state';
import { projectFromOutput } from './job-state';
import { applyOtpInput, digitsOnly, formatPhoneInput, isOtpComplete, otpValue, parsePhone, phoneError, safeNextPath } from './otp';
import { matchesTemplate, normalizeFa } from './template-search';
import { isValidSheba, normalizeHex, parseResultStatus } from './validators';

describe('otp helpers', () => {
  it('normalizes Persian and Arabic digits', () => {
    expect(digitsOnly('۰۹۱۲ ۳۴۵-۶۷۸۹')).toBe('09123456789');
    expect(digitsOnly('٠٩١٢')).toBe('0912');
  });

  it('parses and validates Iranian mobiles', () => {
    expect(parsePhone('۰۹۱۲۳۴۵۶۷۸۹')).toBe('09123456789');
    expect(parsePhone('+989123456789')).toBe('09123456789');
    expect(parsePhone('0912')).toBeNull();
    expect(phoneError('')).toBe('شمارهٔ موبایل را وارد کنید.');
    expect(phoneError('0812')).toBe('شمارهٔ موبایل باید با ۰۹ شروع شود.');
    expect(phoneError('0912345')).toBe('شمارهٔ موبایل ۱۱ رقم است.');
    expect(phoneError('9123456789')).toBeNull();
  });

  it('groups a phone while typing', () => {
    expect(formatPhoneInput('0912')).toBe('0912');
    expect(formatPhoneInput('091234')).toBe('0912 34');
    expect(formatPhoneInput('091234567890')).toBe('0912 345 6789');
  });

  it('edits OTP cells with typing and paste', () => {
    const empty = ['', '', '', '', '', ''];
    const typed = applyOtpInput(empty, 2, '۷');
    expect(typed.cells).toEqual(['', '', '7', '', '', '']);
    expect(typed.focus).toBe(3);
    const pasted = applyOtpInput(empty, 4, '123456');
    expect(otpValue(pasted.cells)).toBe('123456');
    expect(pasted.focus).toBe(5);
    expect(isOtpComplete(pasted.cells)).toBe(true);
    const cleared = applyOtpInput(pasted.cells, 1, '');
    expect(cleared.cells[1]).toBe('');
    expect(isOtpComplete(cleared.cells)).toBe(false);
  });

  it('only allows same-origin next paths', () => {
    expect(safeNextPath('/billing?plan=pro')).toBe('/billing?plan=pro');
    expect(safeNextPath('//evil.example')).toBe('/dashboard');
    expect(safeNextPath('https://evil.example')).toBe('/dashboard');
    expect(safeNextPath('/\\evil')).toBe('/dashboard');
    expect(safeNextPath('/login?next=/x')).toBe('/dashboard');
    expect(safeNextPath(null, '/x')).toBe('/x');
  });
});

describe('template search', () => {
  it('normalizes Arabic letter variants, ZWNJ and digits', () => {
    expect(normalizeFa('نوروزي')).toBe(normalizeFa('نوروزی'));
    expect(normalizeFa('كتاب')).toBe('کتاب');
    expect(normalizeFa('می‌خواهم')).toBe('میخواهم');
    expect(normalizeFa('۱۴۰۵')).toBe('1405');
  });

  it('matches every word across name, description and tags', () => {
    const item = { nameFa: 'تبریک نوروز', descriptionFa: 'کارت تبریک سال نو', tags: ['عید', 'بهار', 'کارت نوروزی'] };
    expect(matchesTemplate(item, '')).toBe(true);
    expect(matchesTemplate(item, 'نوروزي')).toBe(true);
    expect(matchesTemplate(item, 'تبریک بهار')).toBe(true);
    expect(matchesTemplate(item, 'یلدا')).toBe(false);
  });
});

describe('validators', () => {
  it('checks Iranian IBAN checksums', () => {
    expect(isValidSheba('IR062960000000100324200001')).toBe(true);
    expect(isValidSheba('۰۶۲۹ ۶۰۰۰ ۰۰۰۰ ۱۰۰۳ ۲۴۲۰ ۰۰۰۱')).toBe(true);
    expect(isValidSheba('IR062960000000100324200002')).toBe(false);
    expect(isValidSheba('IR0629')).toBe(false);
  });

  it('normalizes hex colors', () => {
    expect(normalizeHex('ABC')).toBe('#aabbcc');
    expect(normalizeHex('#7C3AED')).toBe('#7c3aed');
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex('red')).toBeNull();
  });

  it('parses payment result statuses', () => {
    expect(parseResultStatus('paid')).toBe('paid');
    expect(parseResultStatus('already_paid')).toBe('already_paid');
    expect(parseResultStatus('canceled')).toBe('canceled');
    expect(parseResultStatus('weird')).toBe('error');
    expect(parseResultStatus(null)).toBe('error');
  });
});

describe('jobs and projects', () => {
  const job = { id: 'j1', type: 'render', status: 'queued', statusLabelFa: 'در صف', progress: 0 } as unknown as JobListItem;

  it('applies a live snapshot to the matching job only', () => {
    const snap = { jobId: 'j1', status: 'running', progress: 42 } as unknown as JobSnapshot;
    const next = applySnapshot(job, snap);
    expect(next.status).toBe('running');
    expect(next.progress).toBe(42);
    expect(next.statusLabelFa).toBe(JOB_STATUS_LABELS_FA.running);
    expect(applySnapshot(job, { ...snap, jobId: 'other' })).toBe(job);
  });

  it('carries the Persian error message of a failed job', () => {
    const snap = { jobId: 'j1', status: 'failed', progress: 10, error: { code: 'X', messageFa: 'خطا' } } as unknown as JobSnapshot;
    expect(applySnapshot(job, snap).error).toEqual({ code: 'X', message: 'خطا', messageFa: 'خطا' });
  });

  it('finds the project produced by an AI job', () => {
    expect(projectFromOutput({ projectId: 'p1' })).toBe('p1');
    expect(projectFromOutput({ shorts: [{ projectId: 'p2' }, { projectId: 'p3' }] })).toBe('p2');
    expect(projectFromOutput(null)).toBeNull();
    expect(projectFromOutput({ shorts: [] })).toBeNull();
  });
});

describe('describeUserAgent', () => {
  it('labels common browsers and systems in Persian', () => {
    expect(describeUserAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36')).toBe('کروم روی اندروید');
    expect(describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17 Mobile Safari/604.1')).toBe('سافاری روی iOS');
    expect(describeUserAgent('Mozilla/5.0 (Windows NT 10.0) Firefox/131.0')).toBe('فایرفاکس روی ویندوز');
    expect(describeUserAgent(null)).toBe('دستگاه ناشناس');
  });
});
