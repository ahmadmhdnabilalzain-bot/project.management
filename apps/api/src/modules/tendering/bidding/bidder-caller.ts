import type { FastifyRequest } from 'fastify';
import type { PrincipalRequest } from '../../../platform/authz/index.js';
import { tenderNotFound } from '../tendering.errors.js';
import type { BidderCaller } from './bid.service.js';

/** Who is calling and what tender they name, from the principal the guard admitted. */
export function bidderCaller(
  request: FastifyRequest,
  projectId: string,
  tenderId: string,
): BidderCaller {
  const { principal } = request as unknown as PrincipalRequest;
  // The guard lets a bidder route through only with both.
  if (principal === undefined) throw tenderNotFound();
  return {
    userId: principal.userId,
    scope: { tenantId: principal.tenantId, partyOrgId: principal.orgId, projectId, tenderId },
  };
}
