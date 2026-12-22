import { and, eq } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { drawingDimensions } from './drawing.resource.js';
import { DRAWING_REVISION_RECORD_TYPE, drawingRevisions, drawings } from './drawings.schema.js';

/** The revision and its drawing, as far as the caller's company holds a grant on the revision. */
function selectRevision(tx: TenantTransaction, revisionId: string) {
  return tx
    .select({ revision: drawingRevisions, drawing: drawings })
    .from(drawingRevisions)
    .innerJoin(
      drawings,
      and(
        eq(drawings.tenantId, drawingRevisions.tenantId),
        eq(drawings.id, drawingRevisions.drawingId),
      ),
    )
    .where(eq(drawingRevisions.id, revisionId))
    .$dynamic();
}

/**
 * The file of a drawing revision. The originating company adds it while the revision is work in
 * progress. It is downloaded only through the register, which knows whether it is still current.
 */
export function drawingRevisionAttachments(
  database: Pick<Database, 'withScope'>,
): AttachableRecordType {
  return {
    recordType: DRAWING_REVISION_RECORD_TYPE,
    recordClass: 'GRT',
    parentViewPermission: 'drawing:view',
    parentWritePermission: 'drawing:create',
    generalDownload: 'refused',
    resolve: (scope, id) =>
      database.withScope(scope, async (tx) => {
        const [found] = await selectRevision(tx, id);
        if (found === undefined) return undefined;
        const { revision, drawing } = found;
        return {
          tenantId: revision.tenantId,
          projectId: revision.projectId,
          id: revision.id,
          ownerOrgId: revision.ownerOrgId,
          ...(await drawingDimensions(tx, scope.projectId, drawing)),
        };
      }),
    // Locked, so that a share and an upload cannot pass each other.
    admitFile: async (tx, { recordId }) => {
      const [found] = await selectRevision(tx, recordId).for('update', { of: drawingRevisions });
      return found === undefined
        ? undefined
        : { ownerOrgId: found.revision.ownerOrgId, open: found.revision.container === 'wip' };
    },
  };
}
