/*
 * Persian Markdown report: measured throughput + render cost per output minute in Rial.
 */
import { PLANS, toPersianDigits, type Quality } from '@tadvingari/shared';
import { ceilToToman, costPerOutputMinute, planRenderCosts, serversForPeak, type CostBreakdown, type RenderMeasurement, type ServerPricing, type StoragePricing } from './cost';
import type { BenchmarkRun } from './run';
import { SAMPLE_LABELS_FA } from './samples';

export function faNum(x: number, digits = 0): string {
  if (!Number.isFinite(x)) return '∞';
  const [int, frac] = x.toFixed(digits).split('.');
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, '٬');
  return toPersianDigits(frac ? `${grouped}٫${frac}` : grouped);
}

function table(header: string[], rows: string[][]): string {
  const esc = (s: string) => s.replace(/\|/g, '\\|');
  return [`| ${header.map(esc).join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`)].join('\n');
}

export interface CostScenario {
  server: ServerPricing;
  storage?: StoragePricing;
  /** Label shown in the report, e.g. "۸ vCPU داخلی". */
  label?: string;
  /** Peak demand used for the fleet-size line (output minutes per hour). */
  peakOutputMinutesPerHour?: number;
}

export interface CostReport {
  scenario: CostScenario;
  costs: CostBreakdown[];
  plans: ReturnType<typeof planRenderCosts>;
  serversAtPeak: Record<string, number> | null;
}

/** Default plan usage: every plan's full monthly render quota at its max quality. */
export function defaultPlanUsage(): Array<{ planId: string; minutesPerMonth: number; quality: Quality }> {
  return Object.values(PLANS).map((p) => ({ planId: p.id, minutesPerMonth: p.entitlements.renderMinutesPerMonth, quality: p.entitlements.maxQuality }));
}

export function computeCostReport(measurements: readonly RenderMeasurement[], scenario: CostScenario): CostReport {
  const costs = measurements.filter((m) => m.renders > 0).map((m) => costPerOutputMinute(m, scenario.server, scenario.storage));
  const available = new Set(costs.map((c) => c.quality));
  const plans = planRenderCosts(
    defaultPlanUsage().filter((u) => available.has(u.quality)),
    costs,
  );
  let serversAtPeak: Record<string, number> | null = null;
  if (scenario.peakOutputMinutesPerHour !== undefined) {
    serversAtPeak = {};
    for (const c of costs) serversAtPeak[c.quality] = serversForPeak(scenario.peakOutputMinutesPerHour, c.outputMinutesPerServerHour);
  }
  return { scenario, costs, plans, serversAtPeak };
}

export function renderCostSection(report: CostReport): string {
  const s = report.scenario.server;
  const out: string[] = [];
  out.push(`### سناریوی هزینه${report.scenario.label ? `: ${report.scenario.label}` : ''}`);
  out.push('');
  out.push(
    `- سرور: ${faNum(s.vcpus)} vCPU، ${faNum(s.priceRialPerHour)} ریال در ساعت؛ بهره‌وری ${faNum((s.utilization ?? 0.6) * 100)}٪؛ ضریب مقیاس‌پذیری ${faNum(s.scalingEfficiency ?? 1, 2)}`,
  );
  const st = report.scenario.storage;
  if (st && (st.storageRialPerGbMonth || st.egressRialPerGb)) {
    out.push(
      `- ذخیره‌سازی ${faNum(st.storageRialPerGbMonth ?? 0)} ریال/گیگابایت‌ماه × ${faNum(st.retentionMonths ?? 1)} ماه؛ ترافیک خروجی ${faNum(st.egressRialPerGb ?? 0)} ریال/گیگابایت × ${faNum(st.downloadsPerVideo ?? 1)} بار دانلود`,
    );
  }
  out.push('');
  out.push(
    table(
      ['کیفیت', 'دقیقهٔ خروجی در ساعتِ هر سرور', 'هزینهٔ پردازش / دقیقه (ریال)', 'ذخیره و ترافیک / دقیقه (ریال)', 'جمع / دقیقه (ریال)', 'هر ریلز ۳۰ ثانیه (ریال)', 'حجم / دقیقه (MB)'],
      report.costs.map((c) => [
        c.quality,
        faNum(c.outputMinutesPerServerHour, 1),
        faNum(c.computeRialPerMinute),
        faNum(c.deliveryRialPerMinute),
        faNum(ceilToToman(c.totalRialPerMinute)),
        faNum(ceilToToman(c.rialPer30sReel)),
        faNum(c.mbPerMinute, 1),
      ]),
    ),
  );
  out.push('');
  if (report.plans.length > 0) {
    out.push('هزینهٔ رندر هر کاربر در ماه اگر کل سهمیهٔ دقیقهٔ رندر پلنش را مصرف کند (بدترین حالت):');
    out.push('');
    out.push(
      table(
        ['پلن', 'سهمیهٔ ماهانه (دقیقه)', 'کیفیت', 'هزینه (ریال)'],
        report.plans.map((p) => [PLANS[p.planId as keyof typeof PLANS]?.nameFa ?? p.planId, faNum(p.minutesPerMonth), p.quality, faNum(ceilToToman(p.rialPerUserMonth))]),
      ),
    );
    out.push('');
  }
  if (report.serversAtPeak && report.scenario.peakOutputMinutesPerHour !== undefined) {
    out.push(
      `- برای اوج ${faNum(report.scenario.peakOutputMinutesPerHour)} دقیقهٔ خروجی در ساعت (با ۳۰٪ حاشیه): ${Object.entries(report.serversAtPeak)
        .map(([q, n]) => `${q}: ${faNum(n)} سرور`)
        .join('، ')}`,
    );
    out.push('');
  }
  return out.join('\n');
}

export function renderBenchmarkReport(run: BenchmarkRun, scenarios: readonly CostScenario[]): string {
  const out: string[] = [];
  out.push('# گزارش بنچمارک رندر و هزینهٔ هر دقیقه');
  out.push('');
  out.push(`- زمان اجرا: ${run.startedAt}`);
  out.push(`- ماشین: ${run.specs.cpuModel}، ${faNum(run.specs.cores)} vCPU، ${faNum(run.specs.memoryGb, 1)} گیگابایت رم، Node ${run.specs.node}`);
  out.push(`- نسبت تصویر ${run.aspect}، طول هر نمونه ${faNum(run.durationSec)} ثانیه، ${faNum(run.samples.length)} نمونه × ${faNum(run.repeats)} تکرار، هم‌زمانی ${faNum(run.concurrency)} رندر`);
  out.push(`- نمونه‌ها: ${[...new Set(run.samples)].map((s) => `${s} (${SAMPLE_LABELS_FA[s]})`).join('، ')}`);
  out.push('');
  out.push('## توان رندر اندازه‌گیری‌شده');
  out.push('');
  out.push(
    table(
      ['کیفیت', 'رندر موفق', 'خطا', 'خروجی (ثانیه)', 'زمان کل (ثانیه)', 'میانهٔ ضریب زمان واقعی', 'دقیقهٔ خروجی در ساعت (این ماشین)', 'هسته‌ثانیه به‌ازای هر دقیقه'],
      run.qualities.map((q) => {
        const m = q.measurement;
        const perHour = m.wallSec > 0 ? (m.outputSec / 60) / (m.wallSec / 3600) : 0;
        return [m.quality, faNum(m.renders), faNum(q.failures.length), faNum(m.outputSec, 1), faNum(m.wallSec, 1), `×${faNum(m.medianRealtimeFactor, 2)}`, faNum(perHour, 1), faNum(q.coreSecondsPerMinute)];
      }),
    ),
  );
  out.push('');
  out.push('## جزئیات هر رندر');
  out.push('');
  out.push(
    table(
      ['نمونه', 'کیفیت', 'واترمارک', 'ابعاد', 'زمان رندر (ثانیه)', 'ضریب زمان واقعی', 'حجم (MB)'],
      run.qualities.flatMap((q) =>
        q.records.map((r) => [
          r.sample,
          r.quality,
          r.watermark ? 'دارد' : 'ندارد',
          r.width && r.height ? `${r.width}×${r.height}` : '—',
          faNum(r.renderMs / 1000, 1),
          `×${faNum(r.realtimeFactor, 2)}`,
          faNum(r.sizeBytes / 1024 / 1024, 1),
        ]),
      ),
    ),
  );
  out.push('');
  const failures = run.qualities.flatMap((q) => q.failures.map((f) => ({ ...f, quality: q.measurement.quality })));
  if (failures.length > 0) {
    out.push('## خطاها');
    out.push('');
    for (const f of failures) out.push(`- ${f.quality} / ${f.sample}: \`${f.error.slice(0, 300)}\``);
    out.push('');
  }
  if (scenarios.length > 0) {
    out.push('## هزینهٔ هر دقیقهٔ خروجی');
    out.push('');
    const ms = run.qualities.map((q) => q.measurement);
    for (const sc of scenarios) out.push(renderCostSection(computeCostReport(ms, sc)));
  }
  out.push('## فرمول');
  out.push('');
  out.push(
    [
      '- توان این ماشین = مجموع ثانیه‌های خروجی ÷ زمان کل دسته (با همان هم‌زمانی) → دقیقهٔ خروجی در ساعت.',
      '- توان سرور هدف = توان این ماشین ÷ vCPU این ماشین × vCPU سرور × ضریب مقیاس‌پذیری.',
      '- هزینهٔ پردازش هر دقیقه = قیمت ساعتی سرور ÷ (توان سرور × بهره‌وری).',
      '- هزینهٔ تحویل هر دقیقه = حجم هر دقیقه (گیگابایت) × (قیمت ذخیره‌سازی × ماه نگهداری + قیمت ترافیک × تعداد دانلود).',
    ].join('\n'),
  );
  out.push('');
  return out.join('\n');
}
