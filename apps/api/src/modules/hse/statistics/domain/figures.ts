/**
 * The safety figures (design `04-hse-incidents.md` §6.1). Pure: nothing here reads a table or a
 * clock. A change to a definition raises `DEFINITION_VERSION`.
 */
import type { SafetyFigures } from '@pm/contracts';

export const DEFINITION_VERSION = 1;
/** Common conventions, unverified for the UAE (design §6.1): shown on every answer. */
export const NORMALISER = { ltifr: 1_000_000, trir: 200_000 } as const;
export const LTI_MIN_DAYS_AWAY = 1;

const RECORDABLE = new Set(['fatality', 'lost_time', 'restricted_work', 'medical_treatment']);

export interface FigureHours {
  readonly organisationId: string;
  readonly month: string;
  readonly hoursWorked: number;
  readonly status: string;
}

export interface FigureCase {
  readonly injuryClass: string;
  /** Its incident is not closed, so its class may still change. */
  readonly open: boolean;
}

export interface FigureInput {
  readonly months: readonly string[];
  readonly hours: readonly FigureHours[];
  readonly cases: readonly FigureCase[];
  readonly nearMisses: readonly { readonly open: boolean }[];
  /**
   * The companies whose confirmed hours a month needs before a rate means anything. Without it
   * (one company's own figures) any entry of the month counts.
   */
  readonly required?: (month: string) => Iterable<string>;
}

/** Every month has hours, and from every company the month needs. */
function isComplete({ months, hours, required }: FigureInput): boolean {
  return months.every((month) => {
    const entered = hours.filter((entry) => entry.month === month);
    if (entered.length === 0) return false;
    if (required === undefined) return true;
    const confirmed = new Set(
      entered.filter((entry) => entry.status === 'confirmed').map((entry) => entry.organisationId),
    );
    return [...required(month)].every((organisationId) => confirmed.has(organisationId));
  });
}

/** `YYYY-MM` from `from` to `to`, both included. */
export function monthsBetween(from: string, to: string): string[] {
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
  const first = index(from);
  return Array.from({ length: Math.max(0, index(to) - first + 1) }, (_, offset) => {
    const at = first + offset;
    return `${String(Math.floor(at / 12))}-${String((at % 12) + 1).padStart(2, '0')}`;
  });
}

const rate = (count: number, normaliser: number, hours: number | null): number | null =>
  hours === null || hours === 0 ? null : Math.round((count * normaliser * 100) / hours) / 100;

export function figuresOf(input: FigureInput): SafetyFigures {
  const { hours, cases, nearMisses } = input;
  const complete = isComplete(input);
  // Summed in tenths, so that no binary fraction shows.
  const tenths = hours.reduce((sum, entry) => sum + Math.round(entry.hoursWorked * 10), 0);
  const hoursWorked = complete ? tenths / 10 : null;
  const lostTimeCases = cases.filter((one) => one.injuryClass === 'lost_time').length;
  const recordableCases = cases.filter((one) => RECORDABLE.has(one.injuryClass)).length;
  return {
    hoursWorked,
    lostTimeCases,
    recordableCases,
    nearMisses: nearMisses.length,
    ltifr: rate(lostTimeCases, NORMALISER.ltifr, hoursWorked),
    trir: rate(recordableCases, NORMALISER.trir, hoursWorked),
    provisional:
      !complete ||
      hours.some((entry) => entry.status !== 'confirmed') ||
      cases.some((one) => one.open) ||
      nearMisses.some((one) => one.open),
  };
}
