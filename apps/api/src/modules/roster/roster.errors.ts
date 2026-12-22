import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

/** Stable reasons a roster operation is refused: one reason, one problem code and status. */
export const ROSTER_ERROR_REASONS = {
  personNotFound: 'PERSON_NOT_FOUND',
  workerUnknown: 'WORKER_UNKNOWN',
  tradeUnknown: 'TRADE_UNKNOWN',
  notHolder: 'NOT_HOLDER',
  alreadyAssigned: 'ALREADY_ASSIGNED',
  datesInvalid: 'DATES_INVALID',
  endInFuture: 'END_IN_FUTURE',
  assignmentEnded: 'ASSIGNMENT_ENDED',
  endNeedsOffboard: 'END_NEEDS_OFFBOARD',
  staleVersion: 'STALE_VERSION',
} as const;

export type RosterErrorReason = (typeof ROSTER_ERROR_REASONS)[keyof typeof ROSTER_ERROR_REASONS];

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

const PROBLEMS: Readonly<Record<RosterErrorReason, Problem>> = {
  PERSON_NOT_FOUND: {
    code: PROBLEM_CODES.notFound,
    status: 404,
    detail: 'The requested resource was not found.',
  },
  WORKER_UNKNOWN: referenceInvalid('Your organisation holds no worker with this id.'),
  TRADE_UNKNOWN: referenceInvalid('There is no such trade in use.'),
  NOT_HOLDER: referenceInvalid(
    'The employer is not on this project, or your organisation does not hold its people.',
  ),
  ALREADY_ASSIGNED: {
    code: PROBLEM_CODES.conflict,
    status: 409,
    detail: 'This person already has an open assignment on the project.',
  },
  END_IN_FUTURE: {
    code: PROBLEM_CODES.validationFailed,
    status: 422,
    detail: 'A person cannot have left after today. Set the planned last day by changing instead.',
  },
  DATES_INVALID: {
    code: PROBLEM_CODES.validationFailed,
    status: 422,
    detail: 'The last day is before the first, or an ended assignment has no last day.',
  },
  ASSIGNMENT_ENDED: {
    code: PROBLEM_CODES.validationFailed,
    status: 422,
    detail: 'An ended assignment is not changed. Add a new one.',
  },
  END_NEEDS_OFFBOARD: {
    code: PROBLEM_CODES.validationFailed,
    status: 422,
    detail: 'This change takes the person off the site. End the assignment instead.',
  },
  STALE_VERSION: {
    code: PROBLEM_CODES.staleVersion,
    status: 409,
    detail: 'The assignment changed since you read it. Read it again and retry.',
  },
};

export class RosterError extends DomainError {
  constructor(
    readonly reason: RosterErrorReason,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status, detail } = PROBLEMS[reason];
    super(code, status, detail, options);
  }
}

/** The database is the last word on these rules; its constraint names say which one refused. */
const CONSTRAINT_REASONS: Readonly<Record<string, RosterErrorReason>> = {
  worker_holder_rule: ROSTER_ERROR_REASONS.notHolder,
  project_person_holder_rule: ROSTER_ERROR_REASONS.notHolder,
  project_person_open_unique: ROSTER_ERROR_REASONS.alreadyAssigned,
  project_person_dates_ordered: ROSTER_ERROR_REASONS.datesInvalid,
  project_person_ended_has_date: ROSTER_ERROR_REASONS.datesInvalid,
};

/** Runs `write`, and turns a refusal by a known constraint into its roster error. */
export async function refusedAsRosterError<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const { constraint } = ((error as { cause?: unknown }).cause ?? error) as {
      constraint?: unknown;
    };
    const reason = typeof constraint === 'string' ? CONSTRAINT_REASONS[constraint] : undefined;
    if (reason === undefined) throw error;
    throw new RosterError(reason, { cause: error });
  }
}
