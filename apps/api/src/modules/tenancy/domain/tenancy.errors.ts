import { PROBLEM_CODES, type ProblemCode } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** Stable machine-readable reasons, carried in `rule` so callers can branch without parsing messages. */
export const TENANCY_RULES = {
  staleVersion: 'STALE_VERSION',
  duplicate: 'DUPLICATE',
  referenceInvalid: 'REFERENCE_INVALID',
  illegalTransition: 'ILLEGAL_TRANSITION',
  parentCycle: 'PARENT_CYCLE',
  notInOrganisation: 'NOT_IN_ORGANISATION',
  participantNotActive: 'PARTICIPANT_NOT_ACTIVE',
} as const;
export type TenancyRule = (typeof TENANCY_RULES)[keyof typeof TENANCY_RULES];

const HTTP_NOT_FOUND = 404;
export const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

/** Problem code and HTTP status per rule. State clashes are 409; input that cannot apply is 422. */
const RULE_PROBLEMS = {
  [TENANCY_RULES.staleVersion]: { code: PROBLEM_CODES.staleVersion, status: HTTP_CONFLICT },
  [TENANCY_RULES.duplicate]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [TENANCY_RULES.illegalTransition]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [TENANCY_RULES.participantNotActive]: { code: PROBLEM_CODES.conflict, status: HTTP_CONFLICT },
  [TENANCY_RULES.referenceInvalid]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
  [TENANCY_RULES.parentCycle]: { code: PROBLEM_CODES.validationFailed, status: HTTP_UNPROCESSABLE },
  [TENANCY_RULES.notInOrganisation]: {
    code: PROBLEM_CODES.validationFailed,
    status: HTTP_UNPROCESSABLE,
  },
} as const satisfies Record<TenancyRule, { code: ProblemCode; status: number }>;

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
