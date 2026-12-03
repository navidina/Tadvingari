/*
 * Render cost model (pure arithmetic, unit-tested).
 *
 * Measured on the benchmark machine:   B = Σ output seconds rendered / wall seconds, at concurrency C
 * Output minutes per bench-hour:       M_bench = B × 60                (min of video per hour)
 * Scaled to the production server:     M_server = M_bench / benchVcpus × serverVcpus × scalingEfficiency
 * Compute cost per output minute:      priceRialPerHour / (M_server × utilization)
 * Storage + egress per output minute:  MB/min ÷ 1024 × (storageRialPerGbMonth × retentionMonths + egressRialPerGb × downloadsPerVideo)
 */
import type { Quality } from '@tadvingari/shared';

export interface RenderMeasurement {
  quality: Quality;
  /** Renders that ran simultaneously during the measurement. */
  concurrency: number;
  /** Number of renders measured. */
  renders: number;
  /** Total seconds of output video produced. */
  outputSec: number;
  /** Wall-clock seconds for the whole batch. */
  wallSec: number;
  /** Total bytes of the produced files. */
  outputBytes: number;
  /** vCPUs of the machine the measurement ran on. */
  benchVcpus: number;
  /** Median single-render wall time / video length (× realtime). */
  medianRealtimeFactor: number;
}

export interface ServerPricing {
  /** Price of one server (VM/node) per hour, in Rial. */
  priceRialPerHour: number;
  /** vCPUs of that server. */
  vcpus: number;
  /**
   * Fraction of paid server time spent rendering (0..1]. Queue gaps, warm spares and scale-up
   * latency make this < 1; scale-to-zero off-peak keeps it high. Default 0.6.
   */
  utilization?: number;
  /** Throughput scaling vs the benchmark machine per vCPU (default 1 = linear). */
  scalingEfficiency?: number;
}

export interface StoragePricing {
  /** Object storage price, Rial per GB-month. */
  storageRialPerGbMonth?: number;
  /** How long outputs are kept (months). Default 1. */
  retentionMonths?: number;
  /** Egress/CDN price, Rial per GB. */
  egressRialPerGb?: number;
  /** Average downloads/plays served per exported video. Default 1. */
  downloadsPerVideo?: number;
}

export interface CostBreakdown {
  quality: Quality;
  /** Output minutes one server produces per hour at 100 % utilization. */
  outputMinutesPerServerHour: number;
  /** Compute cost per output minute (Rial), including the utilization factor. */
  computeRialPerMinute: number;
  /** Storage + egress per output minute (Rial). */
  deliveryRialPerMinute: number;
  totalRialPerMinute: number;
  /** Megabytes per output minute (from the measured files). */
  mbPerMinute: number;
  /** Cost of one 30-second reel (Rial). */
  rialPer30sReel: number;
}

export function assertPositive(name: string, v: number): void {
  if (!Number.isFinite(v) || v <= 0) throw new RangeError(`${name} must be a positive number, got ${v}`);
}

/** Output minutes per hour on the benchmark machine at the measured concurrency. */
export function benchOutputMinutesPerHour(m: Pick<RenderMeasurement, 'outputSec' | 'wallSec'>): number {
  assertPositive('wallSec', m.wallSec);
  if (!Number.isFinite(m.outputSec) || m.outputSec < 0) throw new RangeError(`outputSec must be >= 0, got ${m.outputSec}`);
  return (m.outputSec / 60) / (m.wallSec / 3600);
}

/** Output minutes per hour one production server delivers (100 % busy). */
export function serverOutputMinutesPerHour(m: RenderMeasurement, server: ServerPricing): number {
  assertPositive('benchVcpus', m.benchVcpus);
  assertPositive('server.vcpus', server.vcpus);
  const eff = server.scalingEfficiency ?? 1;
  assertPositive('scalingEfficiency', eff);
  return (benchOutputMinutesPerHour(m) / m.benchVcpus) * server.vcpus * eff;
}

export function costPerOutputMinute(m: RenderMeasurement, server: ServerPricing, storage: StoragePricing = {}): CostBreakdown {
  assertPositive('priceRialPerHour', server.priceRialPerHour);
  const utilization = server.utilization ?? 0.6;
  if (!(utilization > 0 && utilization <= 1)) throw new RangeError(`utilization must be in (0, 1], got ${utilization}`);
  const perHour = serverOutputMinutesPerHour(m, server);
  const computeRialPerMinute = perHour > 0 ? server.priceRialPerHour / (perHour * utilization) : Number.POSITIVE_INFINITY;
  const minutes = m.outputSec / 60;
  const mbPerMinute = minutes > 0 ? m.outputBytes / 1024 / 1024 / minutes : 0;
  const gbPerMinute = mbPerMinute / 1024;
  const deliveryRialPerMinute =
    gbPerMinute * ((storage.storageRialPerGbMonth ?? 0) * (storage.retentionMonths ?? 1) + (storage.egressRialPerGb ?? 0) * (storage.downloadsPerVideo ?? 1));
  const totalRialPerMinute = computeRialPerMinute + deliveryRialPerMinute;
  return {
    quality: m.quality,
    outputMinutesPerServerHour: perHour,
    computeRialPerMinute,
    deliveryRialPerMinute,
    totalRialPerMinute,
    mbPerMinute,
    rialPer30sReel: totalRialPerMinute / 2,
  };
}

/** Servers needed to sustain `peakOutputMinutesPerHour` with headroom (default 1.3×). */
export function serversForPeak(peakOutputMinutesPerHour: number, perServerOutputMinutesPerHour: number, headroom = 1.3): number {
  if (peakOutputMinutesPerHour <= 0) return 0;
  assertPositive('perServerOutputMinutesPerHour', perServerOutputMinutesPerHour);
  assertPositive('headroom', headroom);
  return Math.ceil((peakOutputMinutesPerHour * headroom) / perServerOutputMinutesPerHour);
}

export interface PlanUsage {
  planId: string;
  /** Render minutes a user of this plan exports per month (e.g. the quota for a worst case). */
  minutesPerMonth: number;
  quality: Quality;
}

export interface PlanCost extends PlanUsage {
  rialPerUserMonth: number;
}

/** Monthly render cost of one user on each plan (worst case = full quota). */
export function planRenderCosts(usages: readonly PlanUsage[], costs: readonly CostBreakdown[]): PlanCost[] {
  return usages.map((u) => {
    const c = costs.find((x) => x.quality === u.quality);
    if (!c) throw new Error(`no cost measured for ${u.quality}`);
    return { ...u, rialPerUserMonth: u.minutesPerMonth * c.totalRialPerMinute };
  });
}

/** Round Rial up to a whole Toman (10 Rial). */
export function ceilToToman(rial: number): number {
  return Math.ceil(rial / 10 - 1e-9) * 10;
}
