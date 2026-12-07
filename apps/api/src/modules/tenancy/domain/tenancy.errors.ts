import { PROBLEM_CODES } from '@pm/contracts';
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
/** Status for a rule violation caused by the current state of the data. */
export const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

/**
 * The object does not exist for this tenant. Rows of other tenants are
 * invisible under RLS, so they report exactly like missing rows (D-04).
 */
export class TenancyNotFoundError extends DomainError {
  constructor(entity: string, options?: { readonly cause?: unknown }) {
    super(PROBLEM_CODES.notFound, HTTP_NOT_FOUND, `${entity} not found.`, options);
  }
}

/** A business rule refused the change. 409 when the state clashes, 422 when the input cannot apply. */
export class TenancyRuleError extends DomainError {
  readonly rule: TenancyRule;

  constructor(
    rule: TenancyRule,
    message: string,
    options?: {
      readonly cause?: unknown;
      readonly status?: typeof HTTP_CONFLICT | typeof HTTP_UNPROCESSABLE;
    },
  ) {
    super(PROBLEM_CODES.validationFailed, options?.status ?? HTTP_UNPROCESSABLE, message, options);
    this.rule = rule;
  }
}
