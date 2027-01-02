import { z } from 'zod';
import type { TokenValues } from './number-pattern.js';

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

/** A code a pattern may print: the originator, discipline, record or drawing type, zone or level. */
export const tokenCodeSchema = z.string().regex(/^[A-Z0-9]{1,16}$/);

export const tokenValuesSchema = z.strictObject({
  originatorCode: tokenCodeSchema.optional(),
  disciplineCode: tokenCodeSchema.optional(),
  typeCode: tokenCodeSchema.optional(),
  zoneCode: tokenCodeSchema.optional(),
  levelCode: tokenCodeSchema.optional(),
});

export const allocateNumberInputSchema = z.strictObject({
  projectId: z.uuid(),
  series: z.string().regex(SERIES_PATTERN, 'Series must match ^[A-Z][A-Z0-9]{1,9}$.'),
  values: tokenValuesSchema.optional(),
});

export interface AllocateNumberInput {
  readonly projectId: string;
  readonly series: string;
  /** The codes the project's pattern or sequence scope prints, when it has one that needs them. */
  readonly values?: TokenValues;
}

export interface AllocateContractNumberInput extends AllocateNumberInput {
  readonly contractId: string;
}

/** An allocated record number. `value` is stored as `seq`, `formatted` as `ref`. */
export interface RecordNumber {
  readonly value: number;
  readonly formatted: string;
}

/**
 * The default format, `<SERIES>-<PROJECTCODE>-<seq zero-padded to 4>` (spec 01 section 4.3), for
 * fakes and tests. A project's own pattern is applied by `NumberingService`.
 */
export function formatRecordNumber(series: string, projectCode: string, value: number): string {
  return `${series}-${projectCode}-${String(value).padStart(SEQUENCE_MIN_DIGITS, '0')}`;
}

/**
 * A record number as one URL path segment or file name. A project's pattern may use `/`, so never
 * put a number into a path or a file name as it is.
 */
export function encodeRecordNumber(formatted: string): string {
  return encodeURIComponent(formatted);
}
