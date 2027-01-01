/**
 * A download has no report of its own, so what the file could not hold is named in a header
 * (design programme.md §3.6): the activity codes, percent-encoded.
 */
import type { Programme } from '@pm/contracts';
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
