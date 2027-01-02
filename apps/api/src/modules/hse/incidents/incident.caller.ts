/** Who calls, and in which scope: the first line of a route of the incidents. */
import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../../platform/authz/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden } from '../hse.errors.js';

export function callerOf(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: Caller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  // The guard answers 401 first; this only protects a route wired without it.
  if (principal === undefined || scope === undefined) throw hseForbidden();
  return { caller: { principal, projectId }, scope };
}
