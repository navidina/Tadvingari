/*
 * Persian Markdown report of an evaluation (for docs/research and the Phase-0 decision).
 */
import { toPersianDigits } from '@tadvingari/shared';
import type { EvaluationResult, ProviderSummary } from './metrics';

/** "۱۲٫۳٪" */
export function faPercent(x: number, digits = 1): string {
  return `${toPersianDigits((x * 100).toFixed(digits)).replace('.', '٫')}٪`;
}

export function faNumber(x: number, digits = 0): string {
  const fixed = x.toFixed(digits);
  const [int, frac] = fixed.split('.');
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, '٬');
  return toPersianDigits(frac ? `${grouped}٫${frac}` : grouped);
}

function cell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function table(header: string[], rows: string[][]): string {
  const lines = [`| ${header.map(cell).join(' | ')} |`, `|${header.map(() => '---').join('|')}|`];
  for (const r of rows) lines.push(`| ${r.map(cell).join(' | ')} |`);
  return lines.join('\n');
}

function timingCell(p: ProviderSummary): string {
  if (!p.timing) return '—';
  return `${faNumber(p.timing.meanAbsStartMs)} ms (p90 ${faNumber(p.timing.p90AbsStartMs)})`;
}

export interface ReportOptions {
  title?: string;
  /** ISO date shown in the header (default: today). */
  date?: string;
  /** Show at most this many rows in the per-sample table (default all). */
  maxSampleRows?: number;
}

export function renderMarkdownReport(result: EvaluationResult, opts: ReportOptions = {}): string {
  const date = opts.date ?? new Date().toISOString().slice(0, 10);
  const n = result.options.normalize;
  const out: string[] = [];
  out.push(`# ${opts.title ?? 'گزارش ارزیابی گفتار به متن فارسی'}`);
  out.push('');
  out.push(`- تاریخ: ${date}`);
  out.push(`- مجموعه‌داده: \`${result.datasetRoot}\``);
  out.push(`- تعداد نمونه: ${faNumber(result.sampleCount)} — مجموع واژه‌های مرجع (پس از نرمال‌سازی): ${faNumber(result.totalRefWords)}`);
  if (result.totalAudioSec !== null) out.push(`- مجموع طول صدا: ${faNumber(result.totalAudioSec / 60, 1)} دقیقه`);
  out.push(
    `- نرمال‌سازی: نیم‌فاصله=\`${n.zwnj ?? 'join'}\`، عدد به حروف=${n.numberWords === false ? 'خیر' : 'بله'}، یکسان‌سازی همزه=${
      n.foldHamza === false ? 'خیر' : 'بله'
    }، حذف واژه‌های پرکننده=${n.dropTokens && n.dropTokens.length > 0 ? 'بله' : 'خیر'}`,
  );
  out.push(`- بازهٔ اطمینان: بوت‌استرپ با ${faNumber(result.options.bootstrap)} بازنمونه (بذر ${toPersianDigits(result.options.seed)})`);
  out.push('');

  out.push('## رتبه‌بندی');
  out.push('');
  out.push(
    table(
      ['رتبه', 'سامانه', 'WER کل', 'بازهٔ ۹۵٪', 'CER', 'جایگزینی / حذف / درج', 'میانهٔ WER نمونه‌ها', 'p90 WER', 'بدون خروجی', 'خطای زمان شروع واژه'],
      result.providers.map((p, i) => [
        faNumber(i + 1),
        p.provider,
        faPercent(p.wer),
        `${faPercent(p.werCi95[0])} – ${faPercent(p.werCi95[1])}`,
        faPercent(p.cer),
        `${faNumber(p.word.substitutions)} / ${faNumber(p.word.deletions)} / ${faNumber(p.word.insertions)}`,
        faPercent(p.medianWer),
        faPercent(p.p90Wer),
        faNumber(p.missing),
        timingCell(p),
      ]),
    ),
  );
  out.push('');

  if (result.pairwise.length > 0) {
    out.push('## مقایسهٔ دوبه‌دو');
    out.push('');
    out.push('اختلاف WER کل (الف منهای ب) با بوت‌استرپ جفتی روی همان نمونه‌ها؛ «معنادار» یعنی بازه صفر را شامل نمی‌شود.');
    out.push('');
    out.push(
      table(
        ['الف', 'ب', 'اختلاف WER', 'بازهٔ ۹۵٪', 'معنادار', 'برد الف / برد ب / مساوی'],
        result.pairwise.map((c) => [
          c.a,
          c.b,
          faPercent(c.delta),
          `${faPercent(c.deltaCi95[0])} – ${faPercent(c.deltaCi95[1])}`,
          c.significant ? 'بله' : 'خیر',
          `${faNumber(c.aWins)} / ${faNumber(c.bWins)} / ${faNumber(c.ties)}`,
        ]),
      ),
    );
    out.push('');
  }

  const tagKeys = [...new Set(result.providers.flatMap((p) => Object.keys(p.byTag)))].sort();
  if (tagKeys.length > 0) {
    out.push('## به تفکیک برچسب (WER)');
    out.push('');
    for (const key of tagKeys) {
      const values = [...new Set(result.providers.flatMap((p) => Object.keys(p.byTag[key] ?? {})))].sort();
      out.push(`### ${key}`);
      out.push('');
      out.push(
        table(
          ['مقدار', 'تعداد', ...result.providers.map((p) => p.provider)],
          values.map((v) => [
            v,
            faNumber(result.providers[0]?.byTag[key]?.[v]?.samples ?? 0),
            ...result.providers.map((p) => {
              const g = p.byTag[key]?.[v];
              return g ? faPercent(g.wer) : '—';
            }),
          ]),
        ),
      );
      out.push('');
    }
  }

  out.push('## جزئیات نمونه‌ها (WER)');
  out.push('');
  const rows = result.samples.slice(0, opts.maxSampleRows ?? result.samples.length).map((s) => {
    const sc = result.scores.filter((x) => x.id === s.id);
    const refWords = sc[0]?.word.refLength ?? 0;
    return [
      s.id,
      Object.entries(s.tags)
        .map(([k, v]) => `${k}=${v}`)
        .join('، ') || '—',
      faNumber(refWords),
      ...result.providers.map((p) => {
        const x = sc.find((y) => y.provider === p.provider);
        if (!x) return '—';
        return x.missing ? 'ندارد' : faPercent(x.wer);
      }),
    ];
  });
  out.push(table(['نمونه', 'برچسب‌ها', 'واژه', ...result.providers.map((p) => p.provider)], rows));
  out.push('');

  out.push('## پرتکرارترین جایگزینی‌ها');
  out.push('');
  for (const p of result.providers) {
    out.push(`### ${p.provider}`);
    out.push('');
    if (p.topSubstitutions.length === 0) {
      out.push('جایگزینی‌ای ثبت نشد.');
    } else {
      out.push(
        table(
          ['مرجع', 'خروجی سامانه', 'تعداد'],
          p.topSubstitutions.map((c) => [c.ref, c.hyp, faNumber(c.count)]),
        ),
      );
    }
    out.push('');
  }

  out.push('## روش محاسبه');
  out.push('');
  out.push(
    [
      '- مرجع و خروجی هر سامانه با یک تابع نرمال‌سازی یکسان می‌شوند: حروف عربی ي/ك به ی/ک، حذف اعراب و کشیده، یکسان‌سازی نیم‌فاصله، تبدیل ارقام فارسی/عربی و نوشتن اعداد با حروف، و حذف نشانه‌های نگارشی.',
      '- WER = (جایگزینی + حذف + درج) ÷ تعداد واژه‌های مرجع؛ «WER کل» روی همهٔ نمونه‌ها جمع زده می‌شود (نه میانگین نسبت‌ها). CER همین محاسبه روی نویسه‌ها (با فاصله) است.',
      '- نمونه‌ای که خروجی ندارد با متن خالی امتیاز می‌گیرد (همهٔ واژه‌ها حذف‌شده).',
      '- خطای زمان‌بندی فقط برای واژه‌های درست تشخیص‌داده‌شده و وقتی مرجع زمان واژه دارد محاسبه می‌شود.',
    ].join('\n'),
  );
  out.push('');
  return out.join('\n');
}

/** JSON-safe summary (for archiving next to the Markdown report). */
export function toJsonReport(result: EvaluationResult): unknown {
  return {
    datasetRoot: result.datasetRoot,
    sampleCount: result.sampleCount,
    totalRefWords: result.totalRefWords,
    totalAudioSec: result.totalAudioSec,
    options: result.options,
    providers: result.providers,
    pairwise: result.pairwise,
    scores: result.scores.map(({ substitutions: _s, ...rest }) => rest),
  };
}
