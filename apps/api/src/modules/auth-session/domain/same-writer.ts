import { ACTING_AS_HEADER, PROBLEM_CODES } from '@pm/contracts';
import type { PrincipalRequest } from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** See {@link ACTING_AS_HEADER}. Checked before anything is read or written for the route. */
export function requireSameWriter({ principal, headers }: PrincipalRequest): void {
  const named = headers[ACTING_AS_HEADER.toLowerCase()];
  if (named === undefined || principal === undefined) return;
  if (named !== `${principal.userId}:${principal.orgId}`) {
    throw new DomainError(
      PROBLEM_CODES.actingAsChanged,
      409,
      'This was written under another sign-in. Nothing was done.',
    );
  }
}
