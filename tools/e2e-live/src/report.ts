import { writeFile } from 'node:fs/promises';

export type StepStatus = 'pass' | 'fail' | 'skip';

export interface StepResult {
  id: string;
  title: string;
  status: StepStatus;
  durationMs: number;
  /** Measured numbers and facts (render times, sizes, token movements…). */
  facts: Record<string, unknown>;
  checks: { ok: boolean; what: string }[];
  error?: string;
}

/** Collects step results; a failed check records the failure and throws to end the step. */
export class Report {
  readonly steps: StepResult[] = [];
  private current: StepResult | null = null;

  async step(id: string, title: string, fn: () => Promise<void>, opts: { skip?: string } = {}): Promise<boolean> {
    const res: StepResult = { id, title, status: 'pass', durationMs: 0, facts: {}, checks: [] };
    this.steps.push(res);
    if (opts.skip) {
      res.status = 'skip';
      res.error = opts.skip;
      log(`\n[${id}] ${title} — SKIP (${opts.skip})`);
      return false;
    }
    this.current = res;
    log(`\n[${id}] ${title}`);
    const t0 = Date.now();
    try {
      await fn();
    } catch (err) {
      res.status = 'fail';
      res.error = err instanceof Error ? (err.stack ?? err.message) : String(err);
      log(`  ✗ ${res.error.split('\n').slice(0, 6).join('\n    ')}`);
    }
    res.durationMs = Date.now() - t0;
    this.current = null;
    log(`  → ${res.status.toUpperCase()} in ${(res.durationMs / 1000).toFixed(1)} s`);
    return res.status === 'pass';
  }

  fact(key: string, value: unknown): void {
    if (this.current) this.current.facts[key] = value;
    log(`  · ${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  }

  check(ok: boolean, what: string): void {
    this.current?.checks.push({ ok, what });
    log(`  ${ok ? '✓' : '✗'} ${what}`);
    if (!ok) throw new Error(`check failed: ${what}`);
  }

  /** Record a check without ending the step on failure. */
  soft(ok: boolean, what: string): boolean {
    this.current?.checks.push({ ok, what });
    log(`  ${ok ? '✓' : '✗ (soft)'} ${what}`);
    return ok;
  }

  get failed(): StepResult[] {
    return this.steps.filter((s) => s.status === 'fail');
  }

  async write(jsonPath: string, mdPath: string, meta: Record<string, unknown>): Promise<void> {
    await writeFile(jsonPath, JSON.stringify({ meta, steps: this.steps }, null, 2));
    const lines = [`# e2e-live run`, '', ...Object.entries(meta).map(([k, v]) => `- ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`), ''];
    lines.push('| Step | Result | Time | Checks |', '|---|---|---|---|');
    for (const s of this.steps) {
      const passed = s.checks.filter((c) => c.ok).length;
      lines.push(`| ${s.id} ${s.title} | ${s.status} | ${(s.durationMs / 1000).toFixed(1)} s | ${passed}/${s.checks.length} |`);
    }
    for (const s of this.steps) {
      lines.push('', `## ${s.id} ${s.title} — ${s.status}`);
      for (const [k, v] of Object.entries(s.facts)) lines.push(`- ${k}: \`${typeof v === 'string' ? v : JSON.stringify(v)}\``);
      for (const c of s.checks) lines.push(`- ${c.ok ? '[x]' : '[ ] FAILED'} ${c.what}`);
      if (s.error) lines.push('', '```', s.error.slice(0, 2000), '```');
    }
    await writeFile(mdPath, `${lines.join('\n')}\n`);
  }
}

export function log(msg: string): void {
  process.stdout.write(`${msg}\n`);
}
