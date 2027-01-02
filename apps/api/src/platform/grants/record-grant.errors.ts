import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';

/**
 * Why a grant or a revoke was refused. Each reason is raised by the database function under its own
 * SQLSTATE (class `GR`, see the P-GRT migration), so the mapping never parses a message.
 */
export const RECORD_GRANT_REASONS = {
  /** The transaction was not opened with `withScope` for a project and a party. A caller bug. */
  scopeMissing: 'SCOPE_MISSING',
  /** An argument the service already validated reached the database invalid. A caller bug. */
  invalidArgument: 'INVALID_ARGUMENT',
  /** The record type names no GRT table. A caller bug: the type is a constant of the module. */
  recordTypeNotDeclared: 'RECORD_TYPE_NOT_DECLARED',
  /** REPEATABLE READ or stricter: the functions refuse it. A caller bug. */
  isolationUnsupported: 'ISOLATION_UNSUPPORTED',
  /** The calling organisation is not `active` on the project with a login. */
  callerNotLive: 'CALLER_NOT_LIVE',
  /** The record is missing, or the caller holds no grant on it: one answer for both. */
  recordNotFound: 'RECORD_NOT_FOUND',
  notController: 'NOT_CONTROLLER',
  granteeNotParticipant: 'GRANTEE_NOT_PARTICIPANT',
  /** A subcontractor or supplier: no login, so nobody could read the grant (L-061). */
  granteeRecordOnly: 'GRANTEE_RECORD_ONLY',
  roleConflict: 'ROLE_CONFLICT',
  lastOriginator: 'LAST_ORIGINATOR',
  /** The deferred trigger of a GRT table: the record was inserted without an originator grant. A module bug. */
  recordWithoutOriginator: 'RECORD_WITHOUT_ORIGINATOR',
  /** A module tried to change id, tenant_id or project_id of a GRT record. A module bug. */
  identityChange: 'IDENTITY_CHANGE',
  /** A module inserted a record under an id that still has grants. A module bug. */
  recordIdReused: 'RECORD_ID_REUSED',
  /**
   * Not an open step of an approval of this record or a part of it: the approval moved on, or a
   * module passed the wrong step or record. One reason for all of them.
   */
  stepNotOpen: 'STEP_NOT_OPEN',
  /** The step names no organisation, or more than one. A chain definition or module bug. */
  stepOrganisationUnclear: 'STEP_ORGANISATION_UNCLEAR',
  /** A record about a named person, asked for a developer or consultant that does not employ them. */
  namedPersonRecord: 'NAMED_PERSON_RECORD',
  /** A hand-over asked for by a company that is not the active host of the project. */
  notHost: 'NOT_HOST',
  /** Only the host or an active main contractor with a login receives records. */
  receiverNotAllowed: 'RECEIVER_NOT_ALLOWED',
  /** The company handing over is the host, or is not suspended. */
  handOverNotAllowed: 'HAND_OVER_NOT_ALLOWED',
  /** The company holds a record type that is not on the list of types a hand-over moves. */
  typeNotHandedOver: 'TYPE_NOT_HANDED_OVER',
} as const;

export type RecordGrantReason = (typeof RECORD_GRANT_REASONS)[keyof typeof RECORD_GRANT_REASONS];

/** SQLSTATE raised by the grant functions -> reason. */
export const SQLSTATE_REASONS: Readonly<Record<string, RecordGrantReason>> = {
  GR001: RECORD_GRANT_REASONS.scopeMissing,
  GR002: RECORD_GRANT_REASONS.invalidArgument,
  GR003: RECORD_GRANT_REASONS.recordTypeNotDeclared,
  GR004: RECORD_GRANT_REASONS.recordNotFound,
  GR005: RECORD_GRANT_REASONS.notController,
  GR006: RECORD_GRANT_REASONS.granteeNotParticipant,
  GR007: RECORD_GRANT_REASONS.roleConflict,
  GR008: RECORD_GRANT_REASONS.lastOriginator,
  GR009: RECORD_GRANT_REASONS.recordWithoutOriginator,
  GR010: RECORD_GRANT_REASONS.identityChange,
  GR011: RECORD_GRANT_REASONS.recordIdReused,
  GR012: RECORD_GRANT_REASONS.granteeRecordOnly,
  GR013: RECORD_GRANT_REASONS.isolationUnsupported,
  GR014: RECORD_GRANT_REASONS.callerNotLive,
  GR016: RECORD_GRANT_REASONS.stepNotOpen,
  GR017: RECORD_GRANT_REASONS.stepOrganisationUnclear,
  GR018: RECORD_GRANT_REASONS.namedPersonRecord,
  GR019: RECORD_GRANT_REASONS.notHost,
  GR020: RECORD_GRANT_REASONS.receiverNotAllowed,
  GR021: RECORD_GRANT_REASONS.handOverNotAllowed,
  GR022: RECORD_GRANT_REASONS.typeNotHandedOver,
};

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const HTTP_INTERNAL = 500;

/**
 * Problem code and status per reason. A grantee that is not a participant is a body reference
 * (422 `REFERENCE_INVALID`, ruling R3). A record that is missing, or that the caller holds
 * no grant on, is 404. A record it holds a grant on but does not control is 403, as is a caller with
 * no live participation. The caller-bug reasons are 500: the message is generic and the
 * cause goes to the log.
 */
const REASON_PROBLEMS: Readonly<
  Record<RecordGrantReason, { readonly code: ProblemCode; readonly status: number }>
> = {
  [RECORD_GRANT_REASONS.scopeMissing]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  [RECORD_GRANT_REASONS.invalidArgument]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  [RECORD_GRANT_REASONS.recordTypeNotDeclared]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  [RECORD_GRANT_REASONS.recordWithoutOriginator]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  [RECORD_GRANT_REASONS.identityChange]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  [RECORD_GRANT_REASONS.recordIdReused]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  [RECORD_GRANT_REASONS.isolationUnsupported]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  [RECORD_GRANT_REASONS.callerNotLive]: { code: PROBLEM_CODES.forbidden, status: HTTP_FORBIDDEN },
  [RECORD_GRANT_REASONS.stepNotOpen]: { code: PROBLEM_CODES.stepNotOpen, status: HTTP_CONFLICT },
  [RECORD_GRANT_REASONS.stepOrganisationUnclear]: {
    code: PROBLEM_CODES.internalError,
    status: HTTP_INTERNAL,
  },
  [RECORD_GRANT_REASONS.recordNotFound]: { code: PROBLEM_CODES.notFound, status: HTTP_NOT_FOUND },
  [RECORD_GRANT_REASONS.notController]: { code: PROBLEM_CODES.forbidden, status: HTTP_FORBIDDEN },
  [RECORD_GRANT_REASONS.granteeNotParticipant]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: HTTP_UNPROCESSABLE,
  },
  [RECORD_GRANT_REASONS.namedPersonRecord]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: HTTP_UNPROCESSABLE,
  },
  [RECORD_GRANT_REASONS.granteeRecordOnly]: {
    code: PROBLEM_CODES.recordOnlyParticipant,
    status: HTTP_UNPROCESSABLE,
  },
  [RECORD_GRANT_REASONS.roleConflict]: {
    code: PROBLEM_CODES.grantRoleConflict,
    status: HTTP_UNPROCESSABLE,
  },
  [RECORD_GRANT_REASONS.lastOriginator]: {
    code: PROBLEM_CODES.lastOriginator,
    status: HTTP_UNPROCESSABLE,
  },
  [RECORD_GRANT_REASONS.notHost]: { code: PROBLEM_CODES.forbidden, status: HTTP_FORBIDDEN },
  [RECORD_GRANT_REASONS.receiverNotAllowed]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: HTTP_UNPROCESSABLE,
  },
  // The service asks only for a company it has just suspended: another removal got there first.
  [RECORD_GRANT_REASONS.handOverNotAllowed]: {
    code: PROBLEM_CODES.conflict,
    status: HTTP_CONFLICT,
  },
  [RECORD_GRANT_REASONS.typeNotHandedOver]: {
    code: PROBLEM_CODES.recordsToHandOver,
    status: HTTP_CONFLICT,
  },
};

const REASON_MESSAGES: Readonly<Record<RecordGrantReason, string>> = {
  [RECORD_GRANT_REASONS.scopeMissing]: 'The record grant could not be processed.',
  [RECORD_GRANT_REASONS.invalidArgument]: 'The record grant could not be processed.',
  [RECORD_GRANT_REASONS.recordTypeNotDeclared]: 'The record grant could not be processed.',
  [RECORD_GRANT_REASONS.recordWithoutOriginator]: 'The record grant could not be processed.',
  [RECORD_GRANT_REASONS.identityChange]: 'The record grant could not be processed.',
  [RECORD_GRANT_REASONS.recordIdReused]: 'The record grant could not be processed.',
  [RECORD_GRANT_REASONS.isolationUnsupported]: 'The record grant could not be processed.',
  [RECORD_GRANT_REASONS.callerNotLive]:
    'Your organisation has no active login participation on this project.',
  [RECORD_GRANT_REASONS.recordNotFound]: 'The record was not found.',
  [RECORD_GRANT_REASONS.notController]:
    'Your organisation does not control who can see this record.',
  [RECORD_GRANT_REASONS.granteeNotParticipant]:
    'The organisation is not a participant of this project.',
  [RECORD_GRANT_REASONS.granteeRecordOnly]:
    'The organisation has no login on this project. Share the record with the organisation that acts for it.',
  [RECORD_GRANT_REASONS.roleConflict]:
    'The organisation already holds another role on this record. Revoke it first.',
  [RECORD_GRANT_REASONS.lastOriginator]: 'A record must keep at least one originator.',
  [RECORD_GRANT_REASONS.stepNotOpen]: 'The approval step is no longer open.',
  [RECORD_GRANT_REASONS.stepOrganisationUnclear]: 'The record grant could not be processed.',
  [RECORD_GRANT_REASONS.namedPersonRecord]:
    'This record concerns a person of another company. It cannot be shared with the client side or a consultant.',
  [RECORD_GRANT_REASONS.notHost]: 'Only the host organisation of the project hands records over.',
  [RECORD_GRANT_REASONS.receiverNotAllowed]:
    'Records can be handed over only to the host or to an active main contractor of this project.',
  [RECORD_GRANT_REASONS.handOverNotAllowed]:
    'This company was changed meanwhile. Load the page again to see where it stands.',
  [RECORD_GRANT_REASONS.typeNotHandedOver]:
    'The company holds records of a kind that cannot be handed over yet. It stays on the project.',
};

/** A grant or revoke the database refused, with a stable reason, problem code and status. */
export class RecordGrantError extends DomainError {
  constructor(
    readonly reason: RecordGrantReason,
    options?: { readonly cause?: unknown },
  ) {
    const { code, status } = REASON_PROBLEMS[reason];
    super(code, status, REASON_MESSAGES[reason], options);
  }
}

/** The SQLSTATE of the Postgres error behind `error` (Drizzle wraps the driver error as `cause`). */
function sqlState(error: unknown): string | undefined {
  const cause = error instanceof Error && error.cause !== undefined ? error.cause : error;
  if (typeof cause === 'object' && cause !== null && 'code' in cause) {
    const { code } = cause;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/** The domain error for a database failure of a grant function, or `undefined` when it is not one. */
export function toRecordGrantError(error: unknown): RecordGrantError | undefined {
  const state = sqlState(error);
  const reason = state === undefined ? undefined : SQLSTATE_REASONS[state];
  return reason === undefined ? undefined : new RecordGrantError(reason, { cause: error });
}
