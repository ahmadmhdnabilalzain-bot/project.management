import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getRequestPrincipal, type ResourceResolver } from '../../platform/authz/index.js';
import type { Database } from '../../platform/database/database.js';
import { attendanceImports } from './import.schema.js';

/** Set by the module at start; a route decorator cannot take an injected database. */
let database: Pick<Database, 'withScope'> | undefined;

export function setImportDatabase(value: Pick<Database, 'withScope'> | undefined): void {
  database = value;
}

const ids = z.object({ projectId: z.uuid(), importId: z.uuid() });

/**
 * The import a decision targets, as its owner sees it: whoever uploaded it is its maker, so
 * separation of duties refuses them. Another company's is not found.
 */
export const attendanceImportResource: ResourceResolver = async (request) => {
  const principal = getRequestPrincipal(request);
  const parsed = ids.safeParse(request.params);
  if (principal === undefined || !parsed.success || database === undefined) {
    return undefined;
  }
  const { projectId, importId } = parsed.data;
  const [found] = await database.withScope(
    { tenantId: principal.tenantId, projectId, partyOrgId: principal.orgId },
    (tx) =>
      tx
        .select({
          ownerOrgId: attendanceImports.ownerOrgId,
          uploadedBy: attendanceImports.uploadedBy,
        })
        .from(attendanceImports)
        .where(and(eq(attendanceImports.projectId, projectId), eq(attendanceImports.id, importId))),
  );
  if (found === undefined) return undefined;
  return {
    tenantId: principal.tenantId,
    projectId,
    ownerOrgId: found.ownerOrgId,
    makerUserIds: [found.uploadedBy],
  };
};
