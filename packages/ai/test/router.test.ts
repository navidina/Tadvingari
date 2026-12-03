import { describe, expect, it, vi } from 'vitest';
import {
  AllProvidersFailedError,
  CostAwareRouter,
  NoProviderAvailableError,
  ProviderError,
  type LlmInput,
  type LlmProvider,
  type LlmResult,
  type RouteCandidate,
} from '../src/index';

class FakeLlm implements LlmProvider {
  calls = 0;
  constructor(
    readonly name: string,
    private readonly behaviour: 'ok' | ProviderError | Error = 'ok',
    private readonly costUsd = 0.001,
  ) {}
  async complete(_input: LlmInput): Promise<LlmResult> {
    this.calls++;
    if (this.behaviour !== 'ok') throw this.behaviour;
    return { text: this.name, usage: { inputTokens: 1, outputTokens: 1 }, model: `${this.name}-model`, provider: this.name, costUsd: this.costUsd };
  }
}

function candidate(provider: LlmProvider, inPrice: number, quality: number, extra: Partial<RouteCandidate<'llm'>> = {}): RouteCandidate<'llm'> {
  return { id: provider.name, capability: 'llm', provider, model: `${provider.name}-model`, quality, cost: { perMillionInputTokens: inPrice, perMillionOutputTokens: inPrice * 4 }, ...extra };
}

const input: LlmInput = { messages: [{ role: 'user', content: 'سلام' }] };

describe('CostAwareRouter selection', () => {
  const cheap = new FakeLlm('cheap');
  const mid = new FakeLlm('mid');
  const best = new FakeLlm('best');
  const router = new CostAwareRouter([candidate(best, 5, 5), candidate(cheap, 0.1, 2), candidate(mid, 1, 4)]);

  it('picks the cheapest candidate by default', () => {
    expect(router.pick('llm').name).toBe('cheap');
    expect(router.plan('llm').map((c) => c.id)).toEqual(['cheap', 'mid', 'best']);
  });

  it('respects minimum quality, max cost and exclusions', () => {
    expect(router.pick('llm', { minQuality: 3 }).name).toBe('mid');
    expect(router.pick('llm', { minQuality: 5 }).name).toBe('best');
    // workload: 1M in + 1M out tokens → cheap 0.5, mid 5, best 25 USD
    const w = { inputTokens: 1e6, outputTokens: 1e6 };
    expect(router.plan('llm', { maxCostUsd: 5, workload: w }).map((c) => c.id)).toEqual(['cheap', 'mid']);
    expect(() => router.pick('llm', { minQuality: 5, maxCostUsd: 1, workload: w })).toThrow(NoProviderAvailableError);
    expect(router.pick('llm', { exclude: ['cheap'] }).name).toBe('mid');
    expect(router.estimateCostUsd('llm', 'best', w)).toBe(25);
  });

  it("tier 'best' orders by quality", () => {
    expect(router.plan('llm', { tier: 'best' }).map((c) => c.id)).toEqual(['best', 'mid', 'cheap']);
  });

  it('filters by language support', () => {
    const r = new CostAwareRouter([candidate(new FakeLlm('fa-only'), 0.1, 3, { languages: ['fa'] }), candidate(new FakeLlm('any'), 1, 3)]);
    expect(r.pick('llm', { language: 'en' }).name).toBe('any');
    expect(r.pick('llm', { language: 'fa' }).name).toBe('fa-only');
  });

  it('puts fallbackOnly candidates last even when cheaper', () => {
    const r = new CostAwareRouter([candidate(new FakeLlm('mock'), 0, 1, { fallbackOnly: true }), candidate(new FakeLlm('real'), 2, 4)]);
    expect(r.pick('llm').name).toBe('real');
  });

  it('lists candidates and rejects duplicates', () => {
    expect(router.candidates('llm').map((p) => p.name)).toEqual(['best', 'cheap', 'mid']);
    expect(() => router.register(candidate(new FakeLlm('cheap'), 1, 1))).toThrow(/duplicate/);
    expect(() => router.pick('stt')).toThrow(/none configured/);
  });
});

describe('CostAwareRouter fallback and circuit breaker', () => {
  it('falls back to the next candidate, records costs and failures', async () => {
    const onFallback = vi.fn();
    const onCost = vi.fn();
    const failing = new FakeLlm('primary', new ProviderError('down', { provider: 'primary', kind: 'unavailable', status: 503 }));
    const backup = new FakeLlm('backup', 'ok', 0.002);
    const router = new CostAwareRouter([candidate(failing, 0.1, 4), candidate(backup, 1, 4)], { onFallback, onCost });
    const res = await router.withFallback('llm', (p) => p.complete(input));
    expect(res.provider).toBe('backup');
    expect(onFallback).toHaveBeenCalledWith('llm', 'primary', expect.any(ProviderError));
    expect(onCost).toHaveBeenCalledWith('llm', expect.objectContaining({ provider: 'backup', costUsd: 0.002 }));
    await router.withFallback('llm', (p) => p.complete(input));
    const totals = router.costs();
    expect(totals.find((t) => t.provider === 'backup')).toMatchObject({ calls: 2, costUsd: 0.004 });
    expect(totals.find((t) => t.provider === 'primary')).toMatchObject({ calls: 0, failures: 2 });
    expect(router.health().find((h) => h.id === 'primary')).toMatchObject({ consecutiveFailures: 2, state: 'closed' });
  });

  it('opens the circuit after N failures and probes again after the cooldown', async () => {
    let now = 1_000_000;
    const flaky = new FakeLlm('flaky', new ProviderError('500', { provider: 'flaky', kind: 'unavailable' }));
    const backup = new FakeLlm('backup');
    const router = new CostAwareRouter([candidate(flaky, 0.1, 4), candidate(backup, 1, 4)], { failureThreshold: 2, cooldownMs: 10_000, now: () => now });
    await router.withFallback('llm', (p) => p.complete(input));
    await router.withFallback('llm', (p) => p.complete(input));
    expect(router.health().find((h) => h.id === 'flaky')!.state).toBe('open');
    expect(router.pick('llm').name).toBe('backup');
    await router.withFallback('llm', (p) => p.complete(input));
    expect(flaky.calls).toBe(2); // skipped while open
    now += 10_001;
    expect(router.pick('llm').name).toBe('flaky'); // half-open probe
    expect(router.health().find((h) => h.id === 'flaky')!.state).toBe('half_open');
    router.reportSuccess('llm', 'flaky');
    expect(router.health().find((h) => h.id === 'flaky')!.state).toBe('closed');
  });

  it('treats 403/sanction blocks as long outages', async () => {
    let now = 0;
    const blocked = new FakeLlm('foreign', new ProviderError('geo', { provider: 'foreign', kind: 'blocked', status: 403 }));
    const local = new FakeLlm('local');
    const router = new CostAwareRouter([candidate(blocked, 0.1, 5), candidate(local, 1, 4)], { blockedCooldownMs: 3_600_000, cooldownMs: 1000, now: () => now });
    await router.withFallback('llm', (p) => p.complete(input));
    now += 60_000;
    expect(router.pick('llm').name).toBe('local');
    now += 3_600_000;
    expect(router.pick('llm').name).toBe('foreign');
  });

  it('still tries open-circuit providers when nothing else is left', async () => {
    const only = new FakeLlm('only');
    const router = new CostAwareRouter([candidate(only, 1, 4)], { failureThreshold: 1 });
    router.reportFailure('llm', 'only', new Error('x'));
    const res = await router.withFallback('llm', (p) => p.complete(input));
    expect(res.text).toBe('only');
  });

  it('does not fall back on bad input or abort; aggregates errors when all fail', async () => {
    const bad = new FakeLlm('a', new ProviderError('bad', { provider: 'a', kind: 'bad_request', status: 400 }));
    const other = new FakeLlm('b');
    const r1 = new CostAwareRouter([candidate(bad, 0.1, 4), candidate(other, 1, 4)]);
    await expect(r1.withFallback('llm', (p) => p.complete(input))).rejects.toMatchObject({ kind: 'bad_request' });
    expect(other.calls).toBe(0);

    const abort = new DOMException('aborted', 'AbortError');
    const r2 = new CostAwareRouter([candidate(new FakeLlm('x', abort), 0.1, 4), candidate(other, 1, 4)]);
    await expect(r2.withFallback('llm', (p) => p.complete(input))).rejects.toBe(abort);

    const r3 = new CostAwareRouter([
      candidate(new FakeLlm('x', new ProviderError('1', { provider: 'x', kind: 'timeout' })), 0.1, 4),
      candidate(new FakeLlm('y', new Error('boom')), 1, 4),
    ]);
    const err = await r3.withFallback('llm', (p) => p.complete(input)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AllProvidersFailedError);
    expect((err as AllProvidersFailedError).errors.map((e) => e.provider)).toEqual(['x', 'y']);
  });
});
