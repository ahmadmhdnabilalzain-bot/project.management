/** The one or two constraints of a task (design programme.md §3.6). */
import type { IsoDate } from '@pm/progress';
import type { Report } from '../faults.js';
import type { FileConstraints } from '../model.js';
import type { XerRow } from './tables.js';

type Bound = keyof FileConstraints;
/** What each constraint type limits; the mandatory ones are kept as limits and said so. */
const CONSTRAINTS = new Map<string, readonly Bound[]>([
  ['CS_MSOA', ['startNoEarlierThan']],
  ['CS_MSOB', ['startNoLaterThan']],
  ['CS_MEOA', ['finishNoEarlierThan']],
  ['CS_MEOB', ['finishNoLaterThan']],
  ['CS_MSO', ['startNoEarlierThan', 'startNoLaterThan']],
  ['CS_MEO', ['finishNoEarlierThan', 'finishNoLaterThan']],
  ['CS_MANDSTART', ['startNoEarlierThan', 'startNoLaterThan']],
  ['CS_MANDFIN', ['finishNoEarlierThan', 'finishNoLaterThan']],
]);

export function readConstraints(
  row: XerRow,
  code: string,
  dated: (field: string) => IsoDate | null,
  report: Report,
): FileConstraints {
  const bounds: Record<Bound, IsoDate | null> = {
    startNoEarlierThan: null,
    startNoLaterThan: null,
    finishNoEarlierThan: null,
    finishNoLaterThan: null,
  };
  for (const [typeField, dateField] of [
    ['cstr_type', 'cstr_date'],
    ['cstr_type2', 'cstr_date2'],
  ] as const) {
    const type = row[typeField] ?? '';
    if (type === '') continue;
    const limited = CONSTRAINTS.get(type);
    const date = dated(dateField);
    if (limited === undefined || date === null) {
      report.warn('CONSTRAINT_UNSUPPORTED', code);
      continue;
    }
    if (type.startsWith('CS_MAND')) report.warn('CONSTRAINT_SOFTENED', code);
    for (const bound of limited) bounds[bound] = date;
  }
  return bounds;
}
