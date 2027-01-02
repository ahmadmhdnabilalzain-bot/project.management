import { PROBLEM_CODES, type ProblemCode, type ProblemParams } from '@pm/contracts';
import { ScheduleError, type ScheduleErrorCode } from '@pm/schedule';
import { DomainError } from '../../platform/errors/domain-error.js';

const UNPROCESSABLE = 422;

/** Reasons a programme request is refused, each with its one problem code. */
export const PROGRAMME_REFUSALS = {
  exists: { code: PROBLEM_CODES.programmeExists, status: UNPROCESSABLE },
  cycle: { code: PROBLEM_CODES.programmeCycle, status: UNPROCESSABLE },
  linkInvalid: { code: PROBLEM_CODES.programmeLinkInvalid, status: UNPROCESSABLE },
  activityInvalid: { code: PROBLEM_CODES.programmeActivityInvalid, status: UNPROCESSABLE },
  actualInvalid: { code: PROBLEM_CODES.programmeActualInvalid, status: UNPROCESSABLE },
  calendarInvalid: { code: PROBLEM_CODES.programmeCalendarInvalid, status: UNPROCESSABLE },
  calendarInUse: { code: PROBLEM_CODES.programmeCalendarInUse, status: UNPROCESSABLE },
  outOfRange: { code: PROBLEM_CODES.programmeOutOfRange, status: UNPROCESSABLE },
  tooLarge: { code: PROBLEM_CODES.programmeTooLarge, status: UNPROCESSABLE },
  fileCannotHold: { code: PROBLEM_CODES.programmeFileCannotHold, status: UNPROCESSABLE },
  fileUnusable: { code: PROBLEM_CODES.programmeFileUnusable, status: UNPROCESSABLE },
  versionsFull: { code: PROBLEM_CODES.programmeVersionsFull, status: UNPROCESSABLE },
  weekClosed: { code: PROBLEM_CODES.programmeWeekClosed, status: UNPROCESSABLE },
  weekNotStarted: { code: PROBLEM_CODES.programmeWeekNotStarted, status: UNPROCESSABLE },
  weekFull: { code: PROBLEM_CODES.programmeWeekFull, status: UNPROCESSABLE },
  alreadyCommitted: { code: PROBLEM_CODES.programmeAlreadyCommitted, status: UNPROCESSABLE },
  commitmentAnswered: { code: PROBLEM_CODES.programmeCommitmentAnswered, status: UNPROCESSABLE },
  baselineEmpty: { code: PROBLEM_CODES.programmeBaselineEmpty, status: UNPROCESSABLE },
  baselineNotLeaf: { code: PROBLEM_CODES.programmeBaselineNotLeaf, status: UNPROCESSABLE },
  baselineTwoCompanies: {
    code: PROBLEM_CODES.programmeBaselineTwoCompanies,
    status: UNPROCESSABLE,
  },
  baselineCompany: { code: PROBLEM_CODES.programmeBaselineCompany, status: UNPROCESSABLE },
  baselineText: { code: PROBLEM_CODES.programmeBaselineText, status: UNPROCESSABLE },
  baselineTooLarge: { code: PROBLEM_CODES.programmeBaselineTooLarge, status: UNPROCESSABLE },
  baselineNodeGone: { code: PROBLEM_CODES.programmeBaselineNodeGone, status: UNPROCESSABLE },
  referenceInvalid: { code: PROBLEM_CODES.referenceInvalid, status: UNPROCESSABLE },
  ownerStands: { code: PROBLEM_CODES.programmeOwnerStands, status: UNPROCESSABLE },
  readOnlyParty: { code: PROBLEM_CODES.forbidden, status: 403 },
  notFound: { code: PROBLEM_CODES.notFound, status: 404 },
  /** Still "not found": the code lets the screen say why instead of offering to start one. */
  ofAnotherContractor: { code: PROBLEM_CODES.programmeOfAnotherContractor, status: 404 },
} as const satisfies Record<string, { readonly code: ProblemCode; readonly status: number }>;

export type ProgrammeRefusal = keyof typeof PROGRAMME_REFUSALS;

export class ProgrammeError extends DomainError {
  constructor(
    refusal: ProgrammeRefusal,
    message: string,
    options?: { readonly cause?: unknown; readonly clientParams?: ProblemParams },
  ) {
    const { code, status } = PROGRAMME_REFUSALS[refusal];
    super(code, status, message, options);
  }
}

const FROM_SCHEDULE: Readonly<Record<ScheduleErrorCode, ProgrammeRefusal>> = {
  SCHEDULE_INPUT_INVALID: 'activityInvalid',
  SCHEDULE_CALENDAR_INVALID: 'calendarInvalid',
  SCHEDULE_LINK_UNKNOWN: 'linkInvalid',
  SCHEDULE_LINK_SELF: 'linkInvalid',
  SCHEDULE_LINK_TWICE: 'linkInvalid',
  SCHEDULE_CYCLE: 'cycle',
  SCHEDULE_ACTUAL_INVALID: 'actualInvalid',
  SCHEDULE_OUT_OF_RANGE: 'outOfRange',
  SCHEDULE_TOO_LARGE: 'tooLarge',
};

/** Named activities a refusal carries to the screen, at most this many. */
const NAMED = 20;

/** The calculation's refusal as the API's, naming the activities to look at by code. */
export function refusalOf(error: unknown, codeOf: (id: string) => string | undefined): unknown {
  if (!(error instanceof ScheduleError)) return error;
  const codes = error.activityIds.slice(0, NAMED).map((id) => codeOf(id) ?? id);
  return new ProgrammeError(FROM_SCHEDULE[error.code], error.message, {
    cause: error,
    ...(codes.length === 0 ? {} : { clientParams: { activities: codes.join(', ') } }),
  });
}
