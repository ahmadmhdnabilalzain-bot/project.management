import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal } from '../../../platform/authz/index.js';
import { contextOf } from '../../document-control/index.js';
import { registerAccess } from './register.access.js';
import { registerClosedToSuspended } from './register.errors.js';
import type { RegisterRequest } from './register.service.js';

/** Who is asking about the register, and what they may do in it. */
export function requestOf(request: FastifyRequest, projectId: string): RegisterRequest {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) throw new Error('A register route has no principal.');
  // A suspended company neither reads nor writes the register, whichever route it asks.
  if (principal.suspended === true) throw registerClosedToSuspended();
  const { caller } = contextOf(request, projectId);
  return { caller, projectId, access: registerAccess(principal, projectId) };
}
