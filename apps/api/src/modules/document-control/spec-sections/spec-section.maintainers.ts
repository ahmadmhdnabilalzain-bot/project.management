/** Who may change the index: it is the whole project's, so managing one's own register is not it. */
import { PROBLEM_CODES } from '@pm/contracts';
import type { RequestPrincipal } from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { INDEX_MAINTAINER_TYPES } from './index-maintainers.js';

const MAINTAINERS: ReadonlySet<string> = new Set(INDEX_MAINTAINER_TYPES);

export function assertMayMaintainIndex(principal: RequestPrincipal | undefined): void {
  if (principal?.partyTypeId !== undefined && MAINTAINERS.has(principal.partyTypeId)) return;
  throw new DomainError(
    PROBLEM_CODES.forbidden,
    403,
    'The specification index is kept by the lead consultant and the client side.',
  );
}
