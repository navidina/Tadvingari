import { computeCost, defaultWorkload } from './costs';
import { AllProvidersFailedError, NoProviderAvailableError, ProviderError, errorMessage, isAbortError } from './errors';
import type {
  Capability,
  CapabilityMap,
  CostReport,
  CostTotals,
  ModelRouter,
  ProviderHealth,
  RouteCandidate,
  RouteRequest,
  Workload,
} from './types';
import { roundUsd } from './util';

export interface RouterOptions {
  /** Consecutive failures that open a provider's circuit. Default 3. */
  failureThreshold?: number;
  /** How long an open circuit stays open. Default 60 s. */
  cooldownMs?: number;
  /** Cooldown after a geo/sanction block or auth failure (403/451/401). Default 1 h. */
  blockedCooldownMs?: number;
  now?: () => number;
  /** Called for every served call (persist costs, metrics). */
  onCost?: (capability: Capability, report: CostReport) => void;
  /** Called when a provider fails and the router moves on. */
  onFallback?: (capability: Capability, from: string, error: unknown) => void;
}

interface Breaker {
  consecutiveFailures: number;
  openUntil: number;
  lastError?: string;
}

type AnyCandidate = RouteCandidate<Capability>;

/**
 * Cost-aware provider router with circuit breakers.
 *
 * Selection: candidates that are not excluded, support the language, meet `minQuality` and
 * whose estimated cost for the workload is ≤ `maxCostUsd` are ordered cheapest first (tier
 * 'cheap') or best quality first (tier 'best'); `fallbackOnly` candidates (e.g. mock in a
 * mixed chain) always come last. Providers with an open circuit are skipped while any closed
 * one is available, and tried last otherwise (half-open probe).
 */
export class CostAwareRouter implements ModelRouter {
  private readonly entries = new Map<Capability, AnyCandidate[]>();
  private readonly breakers = new Map<string, Breaker>();
  private readonly totals = new Map<string, CostTotals>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly blockedCooldownMs: number;
  private readonly now: () => number;

  constructor(
    candidates: AnyCandidate[] = [],
    private readonly opts: RouterOptions = {},
  ) {
    this.failureThreshold = opts.failureThreshold ?? 3;
    this.cooldownMs = opts.cooldownMs ?? 60_000;
    this.blockedCooldownMs = opts.blockedCooldownMs ?? 60 * 60_000;
    this.now = opts.now ?? Date.now;
    for (const c of candidates) this.register(c);
  }

  register<C extends Capability>(candidate: RouteCandidate<C>): void {
    const list = this.entries.get(candidate.capability) ?? [];
    if (list.some((c) => c.id === candidate.id)) throw new Error(`duplicate ${candidate.capability} provider id ${candidate.id}`);
    list.push(candidate as unknown as AnyCandidate);
    this.entries.set(candidate.capability, list);
  }

  candidates<C extends Capability>(capability: C): CapabilityMap[C][] {
    return (this.entries.get(capability) ?? []).map((c) => c.provider as CapabilityMap[C]);
  }

  estimateCostUsd(capability: Capability, providerId: string, workload?: Workload): number {
    const c = (this.entries.get(capability) ?? []).find((e) => e.id === providerId);
    if (!c) throw new Error(`unknown ${capability} provider ${providerId}`);
    return computeCost(c.cost, workload ?? defaultWorkload(capability));
  }

  plan<C extends Capability>(capability: C, req: RouteRequest = {}): RouteCandidate<C>[] {
    const all = this.entries.get(capability) ?? [];
    const workload = req.workload ?? defaultWorkload(capability);
    const exclude = new Set(req.exclude ?? []);
    const now = this.now();
    const eligible = all
      .map((c, order) => ({ c, order, cost: computeCost(c.cost, workload), open: this.isOpen(capability, c.id, now) }))
      .filter(({ c }) => !exclude.has(c.id) && !exclude.has(c.provider.name))
      .filter(({ c }) => !req.language || !c.languages || c.languages.includes(req.language as never))
      .filter(({ c }) => c.quality >= (req.minQuality ?? 0))
      .filter(({ cost }) => req.maxCostUsd === undefined || cost <= req.maxCostUsd + 1e-12);
    const best = req.tier === 'best';
    eligible.sort((a, b) => {
      if (a.open !== b.open) return a.open ? 1 : -1;
      if (Boolean(a.c.fallbackOnly) !== Boolean(b.c.fallbackOnly)) return a.c.fallbackOnly ? 1 : -1;
      if (best && a.c.quality !== b.c.quality) return b.c.quality - a.c.quality;
      if (a.cost !== b.cost) return a.cost - b.cost;
      if (a.c.quality !== b.c.quality) return b.c.quality - a.c.quality;
      return a.order - b.order;
    });
    return eligible.map((e) => e.c as unknown as RouteCandidate<C>);
  }

  pick<C extends Capability>(capability: C, req?: RouteRequest): CapabilityMap[C] {
    const first = this.plan(capability, req)[0];
    if (!first) throw new NoProviderAvailableError(capability, this.describeEmpty(capability, req));
    return first.provider;
  }

  async withFallback<C extends Capability, R>(capability: C, fn: (p: CapabilityMap[C]) => Promise<R>, req?: RouteRequest): Promise<R> {
    const plan = this.plan(capability, req);
    if (!plan.length) throw new NoProviderAvailableError(capability, this.describeEmpty(capability, req));
    const errors: { provider: string; error: unknown }[] = [];
    for (const candidate of plan) {
      try {
        const result = await fn(candidate.provider);
        this.reportSuccess(capability, candidate.id);
        if (isCostReport(result)) this.recordCost(capability, result);
        return result;
      } catch (err) {
        if (isAbortError(err)) throw err;
        if (err instanceof ProviderError && !err.fallbackAllowed) throw err;
        this.reportFailure(capability, candidate.id, err);
        this.countFailure(capability, candidate);
        errors.push({ provider: candidate.id, error: err });
        this.opts.onFallback?.(capability, candidate.id, err);
      }
    }
    if (errors.length === 1) throw errors[0]!.error;
    throw new AllProvidersFailedError(capability, errors);
  }

  reportFailure(capability: Capability, provider: string, error?: unknown): void {
    const b = this.breaker(capability, provider);
    b.consecutiveFailures++;
    b.lastError = error === undefined ? undefined : errorMessage(error);
    const hardBlock = error instanceof ProviderError && (error.kind === 'blocked' || error.kind === 'auth' || error.kind === 'not_configured');
    if (hardBlock) b.openUntil = this.now() + this.blockedCooldownMs;
    else if (b.consecutiveFailures >= this.failureThreshold) b.openUntil = this.now() + this.cooldownMs;
  }

  reportSuccess(capability: Capability, provider: string): void {
    const b = this.breaker(capability, provider);
    b.consecutiveFailures = 0;
    b.openUntil = 0;
    b.lastError = undefined;
  }

  recordCost(capability: Capability, report: CostReport): void {
    const t = this.total(capability, report.provider, report.model);
    t.calls++;
    t.costUsd = roundUsd(t.costUsd + report.costUsd);
    this.opts.onCost?.(capability, report);
  }

  health(): ProviderHealth[] {
    const now = this.now();
    const out: ProviderHealth[] = [];
    for (const [capability, list] of this.entries) {
      for (const c of list) {
        const b = this.breakers.get(`${capability}:${c.id}`);
        const open = b ? b.openUntil > now : false;
        const state = open ? 'open' : b && b.openUntil > 0 && b.consecutiveFailures > 0 ? 'half_open' : 'closed';
        const h: ProviderHealth = { capability, id: c.id, state, consecutiveFailures: b?.consecutiveFailures ?? 0 };
        if (open) h.openUntil = b!.openUntil;
        if (b?.lastError) h.lastError = b.lastError;
        out.push(h);
      }
    }
    return out;
  }

  costs(): CostTotals[] {
    return [...this.totals.values()].map((t) => ({ ...t }));
  }

  private isOpen(capability: Capability, id: string, now: number): boolean {
    const b = this.breakers.get(`${capability}:${id}`);
    return b ? b.openUntil > now : false;
  }

  private breaker(capability: Capability, id: string): Breaker {
    const key = `${capability}:${id}`;
    let b = this.breakers.get(key);
    if (!b) {
      b = { consecutiveFailures: 0, openUntil: 0 };
      this.breakers.set(key, b);
    }
    return b;
  }

  private total(capability: Capability, provider: string, model: string): CostTotals {
    const key = `${capability}:${provider}:${model}`;
    let t = this.totals.get(key);
    if (!t) {
      t = { capability, provider, model, calls: 0, failures: 0, costUsd: 0 };
      this.totals.set(key, t);
    }
    return t;
  }

  private countFailure(capability: Capability, c: AnyCandidate): void {
    this.total(capability, c.id, c.model).failures++;
  }

  private describeEmpty(capability: Capability, req?: RouteRequest): string {
    const n = this.entries.get(capability)?.length ?? 0;
    if (!n) return 'none configured';
    const parts = [`${n} configured`];
    if (req?.minQuality) parts.push(`minQuality ${req.minQuality}`);
    if (req?.maxCostUsd !== undefined) parts.push(`maxCostUsd ${req.maxCostUsd}`);
    if (req?.language) parts.push(`language ${req.language}`);
    if (req?.exclude?.length) parts.push(`excluded ${req.exclude.join(',')}`);
    return parts.join(', ');
  }
}

function isCostReport(v: unknown): v is CostReport {
  return typeof v === 'object' && v !== null && typeof (v as CostReport).provider === 'string' && typeof (v as CostReport).costUsd === 'number' && typeof (v as CostReport).model === 'string';
}
