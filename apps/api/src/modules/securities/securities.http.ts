/** What both controllers share: who is asking, their scope, and how an answer is written. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { SecurityCaller } from './securities.decisions.js';
import { securityNotFound } from './securities.errors.js';

/** Amounts are never cached on the way to the caller. */
export const NO_STORE = 'no-store';

/** `404` unless the caller is a participant of the project the path names. */
export function securityRequest(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: SecurityCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw securityNotFound();
  if (scope.projectId !== projectId) throw securityNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

export interface Exchange {
  readonly database: Database;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
}

/** Runs `work` in the caller's scope. */
export function scoped<T>(
  { database, request, projectId }: Exchange,
  work: (tx: TenantTransaction, caller: SecurityCaller) => Promise<T>,
): Promise<T> {
  const { caller, scope } = securityRequest(request, projectId);
  return database.withScope(scope, (tx) => work(tx, caller));
}

/** A record, with its version as the `ETag` the next change must send back. */
export async function answer<T extends { rowVersion: number }>(
  exchange: Exchange,
  work: (tx: TenantTransaction, caller: SecurityCaller) => Promise<T>,
): Promise<T> {
  const record = await scoped(exchange, work);
  exchange.reply.header('etag', formatRowVersionEtag(record.rowVersion));
  return record;
}

export async function answerValue<T extends { rowVersion: number }>(
  exchange: Exchange,
  work: (tx: TenantTransaction, caller: SecurityCaller) => Promise<T>,
): Promise<T> {
  const value = await answer(exchange, work);
  exchange.reply.header('cache-control', NO_STORE);
  return value;
}

/** `204` with the new version: a stored amount is never repeated back. */
export async function stored(
  exchange: Exchange,
  work: (
    tx: TenantTransaction,
    caller: SecurityCaller,
    ifMatch: number | undefined,
  ) => Promise<number>,
): Promise<void> {
  const header = exchange.request.headers['if-match'];
  const ifMatch = header === undefined ? undefined : parseIfMatch(header);
  const version = await scoped(exchange, (tx, caller) => work(tx, caller, ifMatch));
  exchange.reply.status(204);
  exchange.reply.header('etag', formatRowVersionEtag(version));
}
