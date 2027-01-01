import { type Fraction, fromNumber, times } from './fraction.js';

interface Unit {
  readonly family: string;
  /** How many base units of the family one of this unit is. */
  readonly factor: Fraction;
}

const whole = (num: bigint, den = 1n): Fraction => ({ num, den });

function family(name: string, members: Record<string, Fraction>): [string, Unit][] {
  return Object.entries(members).map(([symbol, factor]) => [symbol, { family: name, factor }]);
}

/** Only units whose relation is exact by definition. */
const UNITS: ReadonlyMap<string, Unit> = new Map([
  ...family('length', {
    mm: whole(1n, 1000n),
    cm: whole(1n, 100n),
    m: whole(1n),
    km: whole(1000n),
  }),
  ...family('area', { mm2: whole(1n, 1_000_000n), m2: whole(1n) }),
  ...family('mass', { g: whole(1n, 1000n), kg: whole(1n), t: whole(1000n) }),
  ...family('pressure', {
    Pa: whole(1n),
    kPa: whole(1000n),
    bar: whole(100_000n),
    MPa: whole(1_000_000n),
  }),
  ...family('power', { W: whole(1n), kW: whole(1000n), MW: whole(1_000_000n) }),
  ...family('apparent_power', { VA: whole(1n), kVA: whole(1000n), MVA: whole(1_000_000n) }),
  ...family('voltage', { V: whole(1n), kV: whole(1000n) }),
  ...family('current', { mA: whole(1n, 1000n), A: whole(1n), kA: whole(1000n) }),
  ...family('flow', {
    'L/s': whole(1n),
    'L/min': whole(1n, 60n),
    'm3/h': whole(5n, 18n),
    'm3/s': whole(1000n),
  }),
  ...family('duration', {
    ms: whole(1n, 1000n),
    s: whole(1n),
    min: whole(60n),
    h: whole(3600n),
    days: whole(86_400n),
  }),
  // A month has no exact length in days, so calendar terms are their own family.
  ...family('term', { months: whole(1n), years: whole(12n) }),
  ...family('frequency', { Hz: whole(1n), kHz: whole(1000n) }),
  ...family('data_rate', { 'Mbit/s': whole(1n), 'Gbit/s': whole(1000n) }),
]);

function spelled(unit: string): string {
  return unit.trim().replaceAll('²', '2').replaceAll('³', '3');
}

/**
 * The offered number in the required unit's family, next to the factor of the required unit, so the
 * two can be compared without a division. Undefined when no exact conversion exists.
 */
export function inCommonUnit(
  offered: number,
  offeredUnit: string,
  requiredUnit: string,
): { offered: Fraction; scale: Fraction } | undefined {
  const from = spelled(offeredUnit);
  const to = spelled(requiredUnit);
  if (from === to) return { offered: fromNumber(offered), scale: whole(1n) };
  const source = UNITS.get(from);
  const target = UNITS.get(to);
  if (source === undefined || source.family !== target?.family) {
    return undefined;
  }
  return { offered: times(fromNumber(offered), source.factor), scale: target.factor };
}
