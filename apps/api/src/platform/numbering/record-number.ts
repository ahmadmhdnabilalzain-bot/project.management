import { z } from 'zod';

/**
 * Series code of a record number: 2 to 10 upper-case ASCII letters and digits, starting
 * with a letter (`WIR`, `NCR`, `MOM`). Same pattern as the database CHECK on
 * `record_number_counter.series`, so a bad code fails here with a clear message first.
 */
export const SERIES_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/;

/** Project codes are 2 to 16 upper-case ASCII letters and digits (CHECK on `projects.code`). */
export const PROJECT_CODE_PATTERN = /^[A-Z0-9]{2,16}$/;

/** The sequence is zero-padded to at least this many digits. A longer one is never truncated. */
export const SEQUENCE_MIN_DIGITS = 4;

export const allocateNumberInputSchema = z.strictObject({
  projectId: z.uuid(),
  series: z.string().regex(SERIES_PATTERN, 'Series must match ^[A-Z][A-Z0-9]{1,9}$.'),
});

export interface AllocateNumberInput {
  readonly projectId: string;
  readonly series: string;
}

/** An allocated record number. `value` is stored as `seq`, `formatted` as `ref`. */
export interface RecordNumber {
  readonly value: number;
  readonly formatted: string;
}

/**
 * `<SERIES>-<PROJECTCODE>-<seq zero-padded to 4>`, for example `WIR-DXB123-0042`
 * (spec 01 §4.3). Pure: the service passes in what the database returned.
 */
export function formatRecordNumber(series: string, projectCode: string, value: number): string {
  return `${series}-${projectCode}-${String(value).padStart(SEQUENCE_MIN_DIGITS, '0')}`;
}
