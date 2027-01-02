import type { Database } from '../../../platform/database/database.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import * as repository from './drawing.repository.js';
import { revisionContext } from './drawing.resource.js';
import { DRAWING_REVISION_RECORD_TYPE, drawingRevisions } from './drawings.schema.js';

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
    // Printing marks the canonical copy, never the upload.
    canonicalCopy: true,
    drawingConversion: true,
    modelConversion: true,
    resolve: (scope, id) => database.withScope(scope, (tx) => revisionContext(tx, scope, id)),
    // Locked, so that a share and an upload cannot pass each other.
    admitFile: async (tx, { recordId }) => {
      const [found] = await repository
        .selectRevisionWithDrawing(tx, recordId)
        .for('update', { of: drawingRevisions });
      return found === undefined
        ? undefined
        : { ownerOrgId: found.revision.ownerOrgId, open: found.revision.container === 'wip' };
    },
  };
}
