import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';
import type {
  InvitationRefusal,
  InvitationRefusalReason,
} from '../../../platform/auth/invitation.js';

/** Stable machine-readable reasons, carried in `rule` so callers can branch without parsing messages. */
export const TENANCY_RULES = {
  staleVersion: 'STALE_VERSION',
  duplicate: 'DUPLICATE',
  referenceInvalid: 'REFERENCE_INVALID',
  illegalTransition: 'ILLEGAL_TRANSITION',
  parentCycle: 'PARENT_CYCLE',
  notInOrganisation: 'NOT_IN_ORGANISATION',
  participantNotActive: 'PARTICIPANT_NOT_ACTIVE',
  partyTypeNotAllowed: 'PARTY_TYPE_NOT_ALLOWED',
  invitationInvalid: 'INVITATION_INVALID',
  recordOnlyParticipant: 'RECORD_ONLY_PARTICIPANT',
  roleConditionsIncomplete: 'ROLE_CONDITIONS_INCOMPLETE',
  companyRole: 'COMPANY_ROLE',
  ownRole: 'OWN_ROLE',
  recordsToHandOver: 'RECORDS_TO_HAND_OVER',
  lastAdministrator: 'LAST_ADMINISTRATOR',
  unknownRole: 'UNKNOWN_ROLE',
  notAccepted: 'NOT_ACCEPTED',
  hostCompanyStays: 'HOST_COMPANY_STAYS',
  companySuspended: 'COMPANY_SUSPENDED',
  lastClientCompany: 'LAST_CLIENT_COMPANY',
  openStepHeldAlone: 'OPEN_STEP_HELD_ALONE',
  projectCodeTaken: 'PROJECT_CODE_TAKEN',
  secondFactorResetUnavailable: 'SECOND_FACTOR_RESET_UNAVAILABLE',
} as const;
export type TenancyRule = (typeof TENANCY_RULES)[keyof typeof TENANCY_RULES];

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
export const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

/** Problem code and HTTP status per rule. State clashes are 409; input that cannot apply is 422. */
const RULE_PROBLEMS = {
  [TENANCY_RULES.staleVersion]: { code: PROBLEM_CODES.staleVersion, status: HTTP_CONFLICT },
  [TENANCY_RULES.openStepHeldAlone]: {
    code: PROBLEM_CODES.openStepHeldAlone,
    status: HTTP_CONFLICT,
  },
  [TENANCY_RULES.lastAdministrator]: {
    code: PROBLEM_CODES.lastAdministrator,
    status: HTTP_CONFLICT,
  },
  [TENANCY_RULES.unknownRole]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [TENANCY_RULES.ownRole]: { code: PROBLEM_CODES.ownRole, status: HTTP_FORBIDDEN },
  [TENANCY_RULES.projectCodeTaken]: { code: PROBLEM_CODES.projectCodeTaken, status: HTTP_CONFLICT },
  [TENANCY_RULES.secondFactorResetUnavailable]: {
    code: PROBLEM_CODES.secondFactorResetUnavailable,
    status: HTTP_CONFLICT,
  },
  [TENANCY_RULES.notAccepted]: { code: PROBLEM_CODES.notAccepted, status: HTTP_CONFLICT },
  [TENANCY_RULES.companySuspended]: {
    code: PROBLEM_CODES.companySuspended,
    status: HTTP_CONFLICT,
  },
  [TENANCY_RULES.hostCompanyStays]: {
    code: PROBLEM_CODES.hostCompanyStays,
    status: HTTP_CONFLICT,
  },
  [TENANCY_RULES.lastClientCompany]: {
    code: PROBLEM_CODES.lastClientCompany,
    status: HTTP_CONFLICT,
  },
  [TENANCY_RULES.duplicate]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [TENANCY_RULES.illegalTransition]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [TENANCY_RULES.participantNotActive]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [TENANCY_RULES.recordsToHandOver]: {
    code: PROBLEM_CODES.recordsToHandOver,
    status: HTTP_CONFLICT,
  },
  [TENANCY_RULES.referenceInvalid]: {
    code: PROBLEM_CODES.referenceInvalid,
    status: HTTP_UNPROCESSABLE,
  },
  [TENANCY_RULES.parentCycle]: { code: PROBLEM_CODES.validationFailed, status: HTTP_UNPROCESSABLE },
  [TENANCY_RULES.notInOrganisation]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [TENANCY_RULES.partyTypeNotAllowed]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [TENANCY_RULES.recordOnlyParticipant]: {
    code: PROBLEM_CODES.recordOnlyParticipant,
    status: HTTP_UNPROCESSABLE,
  },
  [TENANCY_RULES.companyRole]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [TENANCY_RULES.roleConditionsIncomplete]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [TENANCY_RULES.invitationInvalid]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
} as const satisfies Record<TenancyRule, { code: ProblemCode; status: number }>;

/** Nobody gives themselves a role (threat model T-03, control 2). Giving one up is allowed. */
export function ownRoleRefused(): TenancyRuleError {
  return new TenancyRuleError(
    TENANCY_RULES.ownRole,
    'Nobody gives themselves a role. Ask another administrator, or appoint a colleague.',
  );
}

/**
 * The object does not exist for this tenant. Rows of other tenants are
 * invisible under RLS, so they report exactly like missing rows (D-04).
 */
export class TenancyNotFoundError extends DomainError {
  constructor(entity: string, options?: { readonly cause?: unknown }) {
    super(PROBLEM_CODES.notFound, HTTP_NOT_FOUND, `${entity} not found.`, options);
  }
}

/** A business rule refused the change. `rule` is the machine-readable reason; code and status follow from it. */
export class TenancyRuleError extends DomainError {
  readonly rule: TenancyRule;

  constructor(rule: TenancyRule, message: string, options?: { readonly cause?: unknown }) {
    const { code, status } = RULE_PROBLEMS[rule];
    super(code, status, message, options);
    this.rule = rule;
  }
}

/**
 * An id in the request body names something that does not exist for this
 * tenant (422). Ids in the URL path use `TenancyNotFoundError` (404) instead.
 * Rows of other tenants are invisible under RLS, so they report the same way.
 */
export function referenceInvalid(
  entity: string,
  options?: { readonly cause?: unknown },
): TenancyRuleError {
  return new TenancyRuleError(
    TENANCY_RULES.referenceInvalid,
    `The referenced ${entity} does not exist.`,
    options,
  );
}

/** The invitation token cannot be redeemed. One answer for unknown, used, expired and other-tenant tokens, so a caller learns nothing by probing. */
/** One answer for the caller; `refusalReason` is for the audit trail, the metric and the log. */
export class InvitationRefusedError extends TenancyRuleError implements InvitationRefusal {
  constructor(readonly refusalReason: InvitationRefusalReason) {
    super(TENANCY_RULES.invitationInvalid, 'The invitation is invalid, expired or already used.');
  }
}
