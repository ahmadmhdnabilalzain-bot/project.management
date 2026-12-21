import { addDays, type IsoDate, toEpochDay } from './dates.js';
import { addWorkingDays, type WorkCalendar } from './calendar.js';
import { inputInvalid } from './errors.js';
import { assertInt, assertIntInRange, roundHalfUpDiv } from './int.js';
import { PPM_FULL } from './leaf-methods.js';

const MILLI = 1000n;

/**
 * Lag of a leaf in thousandths of a working day (design §4.1):
 * `floor(max(0, planned − actual) × N × 1000 / 10^6)`, where `N` is the leaf's working days.
 */
export function lagMilliWorkingDays(
  plannedPpm: number,
  actualPpm: number,
  leafWorkingDays: number,
): number {
  assertIntInRange(plannedPpm, 'plannedPpm', 0, PPM_FULL);
  assertIntInRange(actualPpm, 'actualPpm', 0, PPM_FULL);
  assertIntInRange(leafWorkingDays, 'leafWorkingDays', 0, Number.MAX_SAFE_INTEGER);
  const behind = BigInt(Math.max(0, plannedPpm - actualPpm));
  return Number((behind * BigInt(leafWorkingDays) * MILLI) / BigInt(PPM_FULL));
}

/**
 * Float is consumed when `lag_milli >= total_float_days × 1000`. `null` when the contractor
 * supplied no float: the alert is then not evaluated (design §4.2).
 */
export function isFloatConsumed(lagMilli: number, totalFloatDays: number | null): boolean | null {
  assertInt(lagMilli, 'lagMilli');
  if (totalFloatDays === null) return null;
  assertInt(totalFloatDays, 'totalFloatDays');
  return lagMilli >= totalFloatDays * 1000;
}

/** Carry-forward forecast finish: the baseline finish moved later by `ceil(lag)` working days. */
export function carryForwardFinish(
  calendar: WorkCalendar,
  plannedFinish: IsoDate,
  lagMilli: number,
): IsoDate {
  assertInt(lagMilli, 'lagMilli');
  if (lagMilli < 0) throw inputInvalid('lagMilli', 'must not be negative');
  const wholeDays = Number((BigInt(lagMilli) + MILLI - 1n) / MILLI);
  return addWorkingDays(calendar, plannedFinish, wholeDays);
}

/** The forecast rate looks back at most this many weeks (design §3.5, WE-13). */
export const FORECAST_MAX_WEEKS = 4;
const BP_FULL = 10_000;

export type Forecast = { readonly kind: 'none' } | { readonly kind: 'days'; readonly days: number };

export interface ForecastInput {
  /** Actual progress at the data date, in bp. */
  readonly currentBp: number;
  /** Actual progress `weeksBetween` weeks earlier, in bp (0 before the first entry). */
  readonly earlierBp: number;
  /** Weeks of available history, 1 to {@link FORECAST_MAX_WEEKS}. */
  readonly weeksBetween: number;
}

/**
 * Days to finish at the recent rate (R-16): `remaining / rate × 7`, rate in points per week over
 * the available history. Rounded half up once, from the exact fraction. A zero or negative rate
 * gives `none`, never infinity. Never a contractual date.
 */
export function forecastDaysToComplete(input: ForecastInput): Forecast {
  assertIntInRange(input.currentBp, 'currentBp', 0, BP_FULL);
  assertIntInRange(input.earlierBp, 'earlierBp', 0, BP_FULL);
  assertIntInRange(input.weeksBetween, 'weeksBetween', 1, FORECAST_MAX_WEEKS);
  const gained = input.currentBp - input.earlierBp;
  if (gained <= 0) return { kind: 'none' };
  const remaining = BigInt(BP_FULL - input.currentBp);
  const days = roundHalfUpDiv(remaining * 7n * BigInt(input.weeksBetween), BigInt(gained));
  return { kind: 'days', days: Number(days) };
}

export function forecastDate(dataDate: IsoDate, forecast: Forecast): IsoDate | null {
  toEpochDay(dataDate);
  return forecast.kind === 'none' ? null : addDays(dataDate, forecast.days);
}
