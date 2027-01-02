/** What the controllers share: who is asking, their scope, and how a creation is answered. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { CreateCommand, TermsCommands } from './commercial-terms.commands.js';
import type { TermsCaller } from './commercial-terms.decisions.js';
import { termsNotFound } from './commercial-terms.errors.js';

/** Rates and amounts are never cached on the way to the caller. */
export const NO_STORE = 'no-store';

/** `404` unless the caller is a participant of the project the path names. */
export function termsRequest(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: TermsCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw termsNotFound();
  if (scope.projectId !== projectId) throw termsNotFound();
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
  work: (tx: TenantTransaction, caller: TermsCaller) => Promise<T>,
): Promise<T> {
  const { caller, scope } = termsRequest(request, projectId);
  return database.withScope(scope, (tx) => work(tx, caller));
}

export async function created(
  commands: TermsCommands,
  { request, reply, projectId }: Omit<Exchange, 'database'>,
  command: Omit<CreateCommand, 'create'> & {
    readonly create: (
      tx: TenantTransaction,
      caller: TermsCaller,
    ) => ReturnType<CreateCommand['create']>;
  },
): Promise<unknown> {
  const { caller, scope } = termsRequest(request, projectId);
  const { response, replayed } = await commands.create(
    { caller, scope, headers: request.headers },
    { ...command, create: (tx) => command.create(tx, caller) },
  );
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body ?? undefined;
}
