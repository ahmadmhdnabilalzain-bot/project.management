/** Who is asking, and their transaction: the start of every chat route. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { asChatAnswer } from './chat.database-errors.js';
import { chatForbidden, ChatRateLimitedError } from './chat.errors.js';
import type { ChatViewer } from './chat.model.js';

/**
 * The caller on this project. A person whose seat is on another project, or who has none, has no
 * scope here and is refused.
 */
export function viewerOf(request: FastifyRequest, projectId: string): ChatViewer {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (
    principal === undefined ||
    scope?.projectId !== projectId ||
    scope.userId === undefined ||
    scope.participantId === undefined
  ) {
    throw chatForbidden();
  }
  const { userId, participantId } = scope;
  return { principal, tenantId: principal.tenantId, projectId, userId, participantId, scope };
}

/** The caller's own transaction: their conversations, and the database's rules on them. */
export function asViewer<T>(
  database: Database,
  viewer: ChatViewer,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  return asChatAnswer(() => database.withScope(viewer.scope, work));
}

/** Sends `Retry-After` with a refusal of the send limits. */
export async function limited<T>(reply: FastifyReply, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ChatRateLimitedError) {
      void reply.header('retry-after', String(error.retryAfterSeconds));
    }
    throw error;
  }
}
