/*
 * Minimal Prometheus text exposition (format 0.0.4) for gauges — enough for an exporter that
 * computes every value at scrape time, without pulling in a client library.
 */

export type Labels = Record<string, string>;

export interface Sample {
  labels?: Labels;
  value: number;
}

export interface Gauge {
  name: string;
  help: string;
  samples: Sample[];
}

const NAME_RE = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const LABEL_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function escapeLabelValue(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

function escapeHelp(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n');
}

export function formatValue(v: number): string {
  if (Number.isNaN(v)) return 'NaN';
  if (v === Number.POSITIVE_INFINITY) return '+Inf';
  if (v === Number.NEGATIVE_INFINITY) return '-Inf';
  return String(v);
}

/** Render gauges in Prometheus text format. Throws on invalid metric/label names. */
export function renderMetrics(gauges: readonly Gauge[]): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const g of gauges) {
    if (!NAME_RE.test(g.name)) throw new Error(`invalid metric name: ${g.name}`);
    if (seen.has(g.name)) throw new Error(`duplicate metric: ${g.name}`);
    seen.add(g.name);
    lines.push(`# HELP ${g.name} ${escapeHelp(g.help)}`, `# TYPE ${g.name} gauge`);
    for (const s of g.samples) {
      const entries = Object.entries(s.labels ?? {});
      for (const [k] of entries) if (!LABEL_RE.test(k) || k.startsWith('__')) throw new Error(`invalid label name: ${k}`);
      const labels = entries.length ? `{${entries.map(([k, v]) => `${k}="${escapeLabelValue(v)}"`).join(',')}}` : '';
      lines.push(`${g.name}${labels} ${formatValue(s.value)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
