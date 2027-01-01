/** Who may change the index: it is the whole project's, so managing one's own register is not it. */
import { PROBLEM_CODES, type PartyType } from '@pm/contracts';
import type { RequestPrincipal } from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** The lead consultant and the client side, which holds the project's administration. */
const INDEX_MAINTAINERS: ReadonlySet<string> = new Set([
  'developer',
  'pmc',
  'lead_consultant',
] satisfies PartyType[]);

export function assertMayMaintainIndex(principal: RequestPrincipal | undefined): void {
  if (principal?.partyTypeId !== undefined && INDEX_MAINTAINERS.has(principal.partyTypeId)) return;
  throw new DomainError(
    PROBLEM_CODES.forbidden,
    403,
    'The specification index is kept by the lead consultant and the client side.',
  );
}
