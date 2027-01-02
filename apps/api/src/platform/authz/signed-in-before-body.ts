import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../errors/domain-error.js';
import type { PrincipalSource } from './principal-source.js';
import { getRequestPrincipal, type PrincipalRequest } from './request-principal.js';

/**
 * Authentication of a project route, asked before its body is read: the same 401, 403 and 404 the
 * guard would give afterwards. Without a principal source there are no sessions to check, and the
 * guard alone decides.
 */
export async function requireSignedInBeforeBody(
  source: PrincipalSource | undefined,
  request: PrincipalRequest,
): Promise<void> {
  if (source === undefined) return;
  await source.authenticate(request, {
    bidder: false,
    ownData: false,
    company: false,
    reference: false,
  });
  if (getRequestPrincipal(request) === undefined) {
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
}
