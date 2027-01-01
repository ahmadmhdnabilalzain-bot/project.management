export type FileErrorCode =
  | 'FILE_TOO_LARGE'
  | 'FILE_NOT_RECOGNISED'
  | 'FILE_UNSAFE'
  | 'FILE_ENCODING_UNKNOWN'
  | 'FILE_MALFORMED'
  | 'FILE_ROW_INVALID'
  | 'FILE_NO_PROJECT'
  | 'FILE_SEVERAL_PROJECTS'
  /** An export: the file's format cannot say what the programme says. */
  | 'FILE_CANNOT_HOLD';

/** Where a refused row is: its table or element, its id when it has one, and the field. */
export interface RowFault {
  readonly table: string;
  readonly ref: string;
  readonly field: string;
}

/** Carries places and codes, never a value read from the file. */
export class ScheduleFileError extends Error {
  override readonly name = 'ScheduleFileError';

  constructor(
    readonly code: FileErrorCode,
    message: string,
    readonly faults: readonly RowFault[] = [],
  ) {
    super(message);
  }
}
