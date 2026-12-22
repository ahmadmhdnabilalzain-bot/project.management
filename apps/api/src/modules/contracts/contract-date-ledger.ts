/**
 * What the chain of completion-date entries says now. A correction states the date that the entry it
 * names should have given: it replaces the first date, or the days of one accepted extension, and the
 * other accepted days stay on top. Pure.
 */
import type { ContractDateKind } from '@pm/contracts';

const MILLISECONDS_PER_DAY = 86_400_000;

export interface LedgerEntry {
  readonly seq: number;
  readonly kind: ContractDateKind;
  readonly dateAfter: string;
  readonly dateStated: string | null;
  readonly correctsSeq: number | null;
  readonly daysDelta: number;
}

/** Calendar days from one ISO date to another. */
export const daysBetween = (from: string, to: string): number =>
  (Date.parse(to) - Date.parse(from)) / MILLISECONDS_PER_DAY;

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(date) + days * MILLISECONDS_PER_DAY).toISOString().slice(0, 10);

export interface LedgerDates {
  /** `null` before the first date. */
  readonly initial: string | null;
  readonly current: string | null;
  /** The accepted days of each extension, after corrections, by its entry number. */
  readonly accepted: ReadonlyMap<number, number>;
}

export function ledgerDates(entries: readonly LedgerEntry[]): LedgerDates {
  let initial: string | null = null;
  /** Accepted days by the number of the extension that gave them. */
  const accepted = new Map<number, number>();
  const acceptedBefore = (seq: number): number =>
    [...accepted].reduce((total, [at, days]) => (at < seq ? total + days : total), 0);

  for (const entry of entries) {
    if (entry.kind === 'initial') initial = entry.dateAfter;
    else if (entry.kind === 'eot_accepted') accepted.set(entry.seq, entry.daysDelta);
    else if (entry.correctsSeq === 1) initial = entry.dateStated;
    else if (initial !== null && entry.correctsSeq !== null && entry.dateStated !== null) {
      const upTo = addDays(initial, acceptedBefore(entry.correctsSeq));
      accepted.set(entry.correctsSeq, daysBetween(upTo, entry.dateStated));
    }
  }
  const current = initial === null ? null : addDays(initial, acceptedBefore(Infinity));
  return { initial, current, accepted };
}
