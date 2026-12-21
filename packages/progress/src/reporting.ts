import { inputInvalid } from './errors.js';
import { assertInt, assertIntInRange, mulDivRound, roundHalfUpDiv } from './int.js';

const PPM_PER_BP = 100n;
const BP_FULL = 10_000;

/** Reported percentage precision: 1 bp = 0.01% (design §2.6). */
export function reportedBp(ppm: number): number {
  assertIntInRange(ppm, 'ppm', 0, 1_000_000);
  return Number(roundHalfUpDiv(BigInt(ppm), PPM_PER_BP));
}

/**
 * Schedule variance in points of basis points: reported actual minus reported planned (R-15).
 * Computed from the rounded values so the figures on a page add up. Positive means ahead.
 */
export function varianceBp(actualPpm: number, plannedPpm: number): number {
  return reportedBp(actualPpm) - reportedBp(plannedPpm);
}

/**
 * Adherence ratio in bp (U-53): `actual / planned`, `null` when nothing was planned. It is not
 * called SPI, which is an earned-value index (R2).
 */
export function adherenceBp(actualPpm: number, plannedPpm: number): number | null {
  assertIntInRange(actualPpm, 'actualPpm', 0, 1_000_000);
  assertIntInRange(plannedPpm, 'plannedPpm', 0, 1_000_000);
  if (plannedPpm === 0) return null;
  return mulDivRound(actualPpm, BP_FULL, plannedPpm);
}

export type AdherenceBand = 'on_track' | 'at_risk' | 'late';

export interface BandThresholds {
  /** At or above this variance the project is on track. Default -200 bp (-2.00 points). */
  readonly onTrackFromBp: number;
  /** At or above this variance (and below `onTrackFromBp`) it is at risk. Default -500 bp. */
  readonly atRiskFromBp: number;
}

export const DEFAULT_BAND_THRESHOLDS: BandThresholds = { onTrackFromBp: -200, atRiskFromBp: -500 };

export function adherenceBand(
  varianceInBp: number,
  thresholds: BandThresholds = DEFAULT_BAND_THRESHOLDS,
): AdherenceBand {
  assertInt(varianceInBp, 'varianceInBp');
  assertInt(thresholds.onTrackFromBp, 'onTrackFromBp');
  assertInt(thresholds.atRiskFromBp, 'atRiskFromBp');
  if (thresholds.atRiskFromBp >= thresholds.onTrackFromBp) {
    throw inputInvalid('thresholds', 'atRiskFromBp must be below onTrackFromBp');
  }
  if (varianceInBp >= thresholds.onTrackFromBp) return 'on_track';
  return varianceInBp >= thresholds.atRiskFromBp ? 'at_risk' : 'late';
}
