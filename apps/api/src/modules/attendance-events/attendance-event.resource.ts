import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';
import type { Database } from '../../platform/database/database.js';
import { attendanceEvents } from './attendance-event.schema.js';

/**
 * The project, with the caller's own organisation as the owner: the lists hold only what row
 * security grants that organisation, and an entry is typed for its own workers, so there is no
 * other owner to load.
 */
export const attendanceEventsResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { projectId } = request.params as { projectId?: string };
  if (principal === undefined || projectId === undefined) {
    return undefined;
  }
  return { tenantId: principal.tenantId, projectId, ownerOrgId: principal.orgId };
};

/** Set by the module at start; a route decorator cannot take an injected database. */
let database: Pick<Database, 'withScope'> | undefined;

export function setEventDatabase(value: Pick<Database, 'withScope'> | undefined): void {
  database = value;
}

const ids = z.object({ projectId: z.uuid(), eventId: z.uuid() });

/**
 * The event a co-signing targets, as the caller may see it: its holder owns it and whoever typed it
 * is its maker. A device's event has no maker here, so separation of duties refuses it.
 */
export const attendanceEntryResource: ResourceResolver = async (request) => {
  const principal = getRequestPrincipal(request);
  const parsed = ids.safeParse(request.params);
  if (principal === undefined || !parsed.success || database === undefined) {
    return undefined;
  }
  const { projectId, eventId } = parsed.data;
  const [event] = await database.withScope(
    { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId },
    (tx) =>
      tx
        .select({
          holderOrgId: attendanceEvents.holderOrgId,
          enteredBy: attendanceEvents.enteredBy,
        })
        .from(attendanceEvents)
        .where(and(eq(attendanceEvents.projectId, projectId), eq(attendanceEvents.id, eventId))),
  );
  if (event === undefined) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId,
    ...(event.holderOrgId === null ? {} : { ownerOrgId: event.holderOrgId }),
    ...(event.enteredBy === null ? {} : { makerUserIds: [event.enteredBy] }),
  };
};
