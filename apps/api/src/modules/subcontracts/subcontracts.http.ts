/** What both controllers share: who is asking, their scope, and how an answer is written. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { SubcontractCaller } from './subcontracts.decisions.js';
import { subcontractNotFound } from './subcontracts.errors.js';

/** `404` unless the caller is a participant of the project the path names. */
export function subcontractRequest(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: SubcontractCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw subcontractNotFound();
  if (scope.projectId !== projectId) throw subcontractNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

export interface Exchange {
  readonly database: Database;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
}

/** Runs `work` in the caller's scope. Every answer is money, so none is cached. */
export function scoped<T>(
  { database, request, reply, projectId }: Exchange,
  work: (tx: TenantTransaction, caller: SubcontractCaller) => Promise<T>,
): Promise<T> {
  const { caller, scope } = subcontractRequest(request, projectId);
  reply.header('cache-control', 'no-store');
  return database.withScope(scope, (tx) => work(tx, caller));
}

/** A record, with its version as the `ETag` the next change must send back. */
export async function answer<T extends { rowVersion: number }>(
  exchange: Exchange,
  work: (tx: TenantTransaction, caller: SubcontractCaller) => Promise<T>,
): Promise<T> {
  const record = await scoped(exchange, work);
  exchange.reply.header('etag', formatRowVersionEtag(record.rowVersion));
  return record;
}
