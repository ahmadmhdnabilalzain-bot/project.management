import { PROBLEM_CODES, type ProblemCode, type ProblemParams } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** Stable reasons an import, a mapping or a decision is refused. */
export const IMPORT_ERROR_REASONS = {
  notFound: 'NOT_FOUND',
  deviceNotActive: 'DEVICE_NOT_ACTIVE',
  mappingUnknown: 'MAPPING_UNKNOWN',
  fileInvalid: 'FILE_INVALID',
  fileRefused: 'FILE_REFUSED',
  scanUnavailable: 'SCAN_UNAVAILABLE',
  duplicateFile: 'DUPLICATE_FILE',
  workerUnknown: 'WORKER_UNKNOWN',
  notWaiting: 'NOT_WAITING',
  ownFile: 'OWN_FILE',
  notMember: 'NOT_MEMBER',
} as const;

export type ImportErrorReason = (typeof IMPORT_ERROR_REASONS)[keyof typeof IMPORT_ERROR_REASONS];

interface Problem {
  readonly code: ProblemCode;
  readonly status: number;
  readonly detail: string;
}

const PROBLEMS: Readonly<Record<ImportErrorReason, Problem>> = {
  NOT_FOUND: {
    code: PROBLEM_CODES.notFound,
    status: 404,
    detail: 'The requested resource was not found.',
  },
  DEVICE_NOT_ACTIVE: {
    code: PROBLEM_CODES.deviceStateInvalid,
    status: 422,
    detail: 'A file is imported and approved for an active device only.',
  },
  MAPPING_UNKNOWN: {
    code: PROBLEM_CODES.importMappingInvalid,
    status: 422,
    detail: 'There is no such column mapping of this device.',
  },
  FILE_INVALID: {
    code: PROBLEM_CODES.importMappingInvalid,
    status: 422,
    detail: 'The file does not match the column mapping. Nothing was imported.',
  },
  FILE_REFUSED: {
    code: PROBLEM_CODES.importFileRefused,
    status: 422,
    detail: 'The virus scan refused the file. Nothing was imported.',
  },
  SCAN_UNAVAILABLE: {
    code: PROBLEM_CODES.serviceUnavailable,
    status: 503,
    detail: 'The file could not be scanned. Try again later.',
  },
  DUPLICATE_FILE: {
    code: PROBLEM_CODES.importDuplicateFile,
    status: 422,
    detail: 'This file has been imported for the device already.',
  },
  WORKER_UNKNOWN: {
    code: PROBLEM_CODES.referenceInvalid,
    status: 422,
    detail: 'A worker named in the map is not on this project.',
  },
  NOT_WAITING: {
    code: PROBLEM_CODES.conflict,
    status: 409,
    detail: 'This import has been decided already.',
  },
  OWN_FILE: {
    code: PROBLEM_CODES.forbidden,
    status: 403,
    detail: 'Nobody approves or refuses a file they uploaded.',
  },
  NOT_MEMBER: {
    code: PROBLEM_CODES.forbidden,
    status: 403,
    detail: 'You are not an active member of the company that owns the device.',
  },
};

export class ImportError extends DomainError {
  constructor(
    readonly reason: ImportErrorReason,
    options?: { readonly cause?: unknown; readonly clientParams?: ProblemParams },
  ) {
    const { code, status, detail } = PROBLEMS[reason];
    super(code, status, detail, options);
  }
}

/** The database is the last word on these rules; its constraint names say which one refused. */
const CONSTRAINT_REASONS: Readonly<Record<string, ImportErrorReason>> = {
  attendance_import_file_uq: IMPORT_ERROR_REASONS.duplicateFile,
  attendance_import_not_waiting: IMPORT_ERROR_REASONS.notWaiting,
  attendance_import_second_person: IMPORT_ERROR_REASONS.ownFile,
  attendance_import_outsider: IMPORT_ERROR_REASONS.notMember,
  attendance_import_device_not_active: IMPORT_ERROR_REASONS.deviceNotActive,
};

/** Runs `write`, and turns a refusal by a known constraint into its import error. */
export async function refusedAsImportError<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const { constraint } = ((error as { cause?: unknown }).cause ?? error) as {
      constraint?: unknown;
    };
    const reason = typeof constraint === 'string' ? CONSTRAINT_REASONS[constraint] : undefined;
    if (reason === undefined) throw error;
    throw new ImportError(reason, { cause: error });
  }
}
