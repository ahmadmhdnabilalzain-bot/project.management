/**
 * A download has no report of its own, so what the file could not hold is named in a header
 * (design programme.md §3.6): the activity codes, percent-encoded.
 */
import type { Programme } from '@pm/contracts';
import type { FileWarning } from '@pm/schedule-files';
import { constraintsNotKept, type ProgrammeFileFormat } from './programme.file.js';

export const CONSTRAINTS_NOT_KEPT_HEADER = 'x-pm-constraints-not-kept';

export function constraintsNotKeptHeader(
  format: ProgrammeFileFormat,
  programme: Programme,
): Record<string, string> {
  const codes = constraintsNotKept(format, programme);
  return codes.length === 0
    ? {}
    : { [CONSTRAINTS_NOT_KEPT_HEADER]: codes.map(encodeURIComponent).join(',') };
}

/** What else the written file does not hold, as counts by kind: `CODE_NOT_KEPT=12`. */
export const NOT_KEPT_HEADER = 'x-pm-not-kept';

export function notKeptHeader(notKept: readonly FileWarning[]): Record<string, string> {
  const counts = new Map<string, number>();
  for (const { code } of notKept) counts.set(code, (counts.get(code) ?? 0) + 1);
  return counts.size === 0
    ? {}
    : { [NOT_KEPT_HEADER]: [...counts].map(([code, count]) => `${code}=${count}`).join(',') };
}
