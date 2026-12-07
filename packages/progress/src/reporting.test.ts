import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BAND_THRESHOLDS,
  adherenceBand,
  adherenceBp,
  reportedBp,
  varianceBp,
} from './reporting.js';

describe('reportedBp', () => {
  it('rounds half up at 1 bp', () => {
    expect(reportedBp(123_450)).toBe(1235);
    expect(reportedBp(123_449)).toBe(1234);
    expect(reportedBp(0)).toBe(0);
    expect(reportedBp(1_000_000)).toBe(10_000);
  });
});

describe('variance and adherence', () => {
  it('computes variance from the rounded reported values', () => {
    // 604,950 -> 6050 bp (half up), 600,049 -> 6000 bp: the variance is exactly 50, not 49.01.
    expect(varianceBp(604_950, 600_049)).toBe(50);
    expect(varianceBp(480_000, 650_000)).toBe(-1700);
  });

  it('adherence is the ratio in bp, or null when nothing was planned', () => {
    expect(adherenceBp(480_000, 650_000)).toBe(7385);
    expect(adherenceBp(700_000, 1_000_000)).toBe(7000);
    expect(adherenceBp(0, 0)).toBeNull();
    expect(adherenceBp(500_000, 0)).toBeNull();
  });
});

describe('adherenceBand', () => {
  it('uses the design defaults: on track from -2.00, at risk from -5.00, late below', () => {
    expect(adherenceBand(0)).toBe('on_track');
    expect(adherenceBand(-200)).toBe('on_track');
    expect(adherenceBand(-201)).toBe('at_risk');
    expect(adherenceBand(-500)).toBe('at_risk');
    expect(adherenceBand(-501)).toBe('late');
    expect(DEFAULT_BAND_THRESHOLDS).toEqual({ onTrackFromBp: -200, atRiskFromBp: -500 });
  });

  it('accepts project thresholds and refuses an inverted pair', () => {
    expect(adherenceBand(-250, { onTrackFromBp: -300, atRiskFromBp: -600 })).toBe('on_track');
    expect(() => adherenceBand(0, { onTrackFromBp: -500, atRiskFromBp: -200 })).toThrow(/below/u);
    expect(() => adherenceBand(0.5)).toThrow(/safe integer/u);
  });
});
