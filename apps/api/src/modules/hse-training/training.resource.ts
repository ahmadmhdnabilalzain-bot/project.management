import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';
import type { Database } from '../../platform/database/database.js';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { inductionSessions, tbtSessions } from './training.schema.js';

/** The project, for the caller's own organisation: what it plans is its own. */
export const ownProjectResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) return undefined;
  return { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};

/** Set by the module at start; a route decorator cannot take an injected database. */
let database: Pick<Database, 'withScope'> | undefined;

export function setTrainingDatabase(value: Pick<Database, 'withScope'>): void {
  database = value;
}

const ids = z.object({ projectId: z.uuid(), sessionId: z.uuid() });

/** A session being written to: its owner owns it, and its presenter is named for the policy. */
const sessionResource =
  (table: typeof tbtSessions | typeof inductionSessions): ResourceResolver =>
  async (request) => {
    const principal = getRequestPrincipal(request);
    const parsed = ids.safeParse(request.params);
    if (principal === undefined || !parsed.success || database === undefined) return undefined;
    const { projectId, sessionId } = parsed.data;
    const [session] = await database.withScope(
      { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId },
      (tx) =>
        tx
          .select({ ownerOrgId: table.ownerOrgId, presenterId: table.presenterUserId })
          .from(table)
          .where(and(eq(table.projectId, projectId), eq(table.id, sessionId))),
    );
    if (session === undefined) return undefined;
    return { tenantId: principal.tenantId, projectId, ...session };
  };

export const talkResource = sessionResource(tbtSessions);
export const inductionResource = sessionResource(inductionSessions);
