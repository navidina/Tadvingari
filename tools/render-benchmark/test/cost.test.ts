import { describe, expect, it } from 'vitest';
import {
  benchOutputMinutesPerHour,
  ceilToToman,
  costPerOutputMinute,
  planRenderCosts,
  serverOutputMinutesPerHour,
  serversForPeak,
  type RenderMeasurement,
} from '../src/cost';

const m720: RenderMeasurement = {
  quality: '720p',
  concurrency: 2,
  renders: 4,
  outputSec: 120, // 4 × 30 s
  wallSec: 120, // rendered at 1× realtime overall
  outputBytes: 2 * 37.5 * 1024 * 1024, // 37.5 MB per output minute
  benchVcpus: 4,
  medianRealtimeFactor: 2,
};

describe('throughput', () => {
  it('computes output minutes per hour on the bench machine', () => {
    // 2 min of output in 2 min wall → 60 output minutes per hour
    expect(benchOutputMinutesPerHour(m720)).toBeCloseTo(60);
  });

  it('scales linearly by vCPU and efficiency', () => {
    expect(serverOutputMinutesPerHour(m720, { priceRialPerHour: 1, vcpus: 8 })).toBeCloseTo(120);
    expect(serverOutputMinutesPerHour(m720, { priceRialPerHour: 1, vcpus: 8, scalingEfficiency: 0.8 })).toBeCloseTo(96);
  });

  it('rejects invalid inputs', () => {
    expect(() => benchOutputMinutesPerHour({ outputSec: 10, wallSec: 0 })).toThrow(RangeError);
    expect(() => serverOutputMinutesPerHour(m720, { priceRialPerHour: 1, vcpus: 0 })).toThrow(RangeError);
    expect(() => costPerOutputMinute(m720, { priceRialPerHour: 1, vcpus: 4, utilization: 0 })).toThrow(RangeError);
    expect(() => costPerOutputMinute(m720, { priceRialPerHour: 1, vcpus: 4, utilization: 1.5 })).toThrow(RangeError);
    expect(() => costPerOutputMinute(m720, { priceRialPerHour: -5, vcpus: 4 })).toThrow(RangeError);
  });
});

describe('cost per output minute', () => {
  it('divides the hourly price by effective throughput', () => {
    // 4 vCPU server @ 600,000 Rial/h, 60 min/h, utilization 0.5 → 600000 / 30 = 20,000 Rial/min
    const c = costPerOutputMinute(m720, { priceRialPerHour: 600_000, vcpus: 4, utilization: 0.5 });
    expect(c.outputMinutesPerServerHour).toBeCloseTo(60);
    expect(c.computeRialPerMinute).toBeCloseTo(20_000);
    expect(c.deliveryRialPerMinute).toBe(0);
    expect(c.totalRialPerMinute).toBeCloseTo(20_000);
    expect(c.rialPer30sReel).toBeCloseTo(10_000);
    expect(c.mbPerMinute).toBeCloseTo(37.5);
  });

  it('defaults utilization to 0.6', () => {
    const c = costPerOutputMinute(m720, { priceRialPerHour: 360_000, vcpus: 4 });
    expect(c.computeRialPerMinute).toBeCloseTo(360_000 / (60 * 0.6));
  });

  it('adds storage and egress per minute from measured MB/min', () => {
    // 37.5 MB/min = 0.0366 GB/min; storage 100,000/GB-month × 2 months + egress 50,000/GB × 3 downloads = 350,000/GB
    const c = costPerOutputMinute(
      m720,
      { priceRialPerHour: 600_000, vcpus: 4, utilization: 1 },
      { storageRialPerGbMonth: 100_000, retentionMonths: 2, egressRialPerGb: 50_000, downloadsPerVideo: 3 },
    );
    expect(c.deliveryRialPerMinute).toBeCloseTo((37.5 / 1024) * 350_000);
    expect(c.totalRialPerMinute).toBeCloseTo(10_000 + (37.5 / 1024) * 350_000);
  });

  it('is infinite when nothing was rendered', () => {
    const c = costPerOutputMinute({ ...m720, outputSec: 0, outputBytes: 0 }, { priceRialPerHour: 1, vcpus: 4 });
    expect(c.computeRialPerMinute).toBe(Number.POSITIVE_INFINITY);
    expect(c.mbPerMinute).toBe(0);
  });
});

describe('fleet & plans', () => {
  it('sizes the fleet for peak with headroom', () => {
    expect(serversForPeak(0, 60)).toBe(0);
    expect(serversForPeak(600, 60)).toBe(13); // 600 × 1.3 / 60 = 13
    expect(serversForPeak(100, 60, 1)).toBe(2);
    expect(() => serversForPeak(10, 0)).toThrow(RangeError);
  });

  it('prices a month of plan usage', () => {
    const c = costPerOutputMinute(m720, { priceRialPerHour: 600_000, vcpus: 4, utilization: 0.5 });
    const [free] = planRenderCosts([{ planId: 'free', minutesPerMonth: 30, quality: '720p' }], [c]);
    expect(free!.rialPerUserMonth).toBeCloseTo(600_000);
    expect(() => planRenderCosts([{ planId: 'pro', minutesPerMonth: 300, quality: '1080p' }], [c])).toThrow(/1080p/);
  });

  it('rounds up to whole Toman', () => {
    expect(ceilToToman(1)).toBe(10);
    expect(ceilToToman(10)).toBe(10);
    expect(ceilToToman(10.0001)).toBe(20);
  });
});
