import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** Stable reasons a hand entry or its co-signing is refused. */
export const ATTENDANCE_ERROR_REASONS = {
  notFound: 'NOT_FOUND',
  workerUnknown: 'WORKER_UNKNOWN',
  inFuture: 'IN_FUTURE',
  correctionUnknown: 'CORRECTION_UNKNOWN',
  notMember: 'NOT_MEMBER',
  correctionConfirmed: 'CORRECTION_CONFIRMED',
  notWaiting: 'NOT_WAITING',
  ownEntry: 'OWN_ENTRY',
  alreadyDecided: 'ALREADY_DECIDED',
} as const;

export type AttendanceErrorReason =
  (typeof ATTENDANCE_ERROR_REASONS)[keyof typeof ATTENDANCE_ERROR_REASONS];

interface Problem {
  readonly code: ProblemCode;
  readonly status: number;
  readonly detail: string;
}

const referenceInvalid = (detail: string): Problem => ({
  code: PROBLEM_CODES.referenceInvalid,
  status: 422,
  detail,
});

const PROBLEMS: Readonly<Record<AttendanceErrorReason, Problem>> = {
  NOT_FOUND: {
    code: PROBLEM_CODES.notFound,
    status: 404,
    detail: 'The requested resource was not found.',
  },
  // One answer for a worker that does not exist and one another company holds.
  WORKER_UNKNOWN: referenceInvalid(
    'Your organisation holds no worker with this id who was deployed on the project that day.',
  ),
  IN_FUTURE: {
    code: PROBLEM_CODES.validationFailed,
    status: 422,
    detail: 'An entry cannot lie ahead of the server time.',
  },
  CORRECTION_UNKNOWN: referenceInvalid('There is no such event of this worker to correct.'),
  NOT_MEMBER: {
    code: PROBLEM_CODES.forbidden,
    status: 403,
    detail: 'You are not an active member of the company that holds the worker.',
  },
  CORRECTION_CONFIRMED: {
    code: PROBLEM_CODES.conflict,
    status: 409,
    detail: 'This event has a confirmed correction already.',
  },
  NOT_WAITING: {
    code: PROBLEM_CODES.validationFailed,
    status: 422,
    detail: 'Only an entry typed by hand is co-signed.',
  },
  OWN_ENTRY: {
    code: PROBLEM_CODES.forbidden,
    status: 403,
    detail: 'Nobody co-signs an entry they typed.',
  },
  ALREADY_DECIDED: {
    code: PROBLEM_CODES.conflict,
    status: 409,
    detail: 'This entry has been decided already.',
  },
};

export class AttendanceError extends DomainError {
  constructor(
    readonly reason: AttendanceErrorReason,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status, detail } = PROBLEMS[reason];
    super(code, status, detail, options);
  }
}

/** The database is the last word on these rules; its constraint names say which one refused. */
const CONSTRAINT_REASONS: Readonly<Record<string, AttendanceErrorReason>> = {
  attendance_hand_in_future: ATTENDANCE_ERROR_REASONS.inFuture,
  attendance_hand_worker: ATTENDANCE_ERROR_REASONS.workerUnknown,
  attendance_hand_correction: ATTENDANCE_ERROR_REASONS.correctionUnknown,
  attendance_hand_outsider: ATTENDANCE_ERROR_REASONS.notMember,
  attendance_correction_confirmed: ATTENDANCE_ERROR_REASONS.correctionConfirmed,
  attendance_decision_not_waiting: ATTENDANCE_ERROR_REASONS.notWaiting,
  attendance_decision_own_entry: ATTENDANCE_ERROR_REASONS.ownEntry,
  attendance_event_decision_once: ATTENDANCE_ERROR_REASONS.alreadyDecided,
};

/** Runs `write`, and turns a refusal by a known constraint into its attendance error. */
export async function refusedAsAttendanceError<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const { constraint } = ((error as { cause?: unknown }).cause ?? error) as {
      constraint?: unknown;
    };
    const reason = typeof constraint === 'string' ? CONSTRAINT_REASONS[constraint] : undefined;
    if (reason === undefined) throw error;
    throw new AttendanceError(reason, { cause: error });
  }
}
