/**
 * The files of an import. The record and its file need `schedule:import`, which only the main
 * contractor's planners hold: a file may carry cost and resource rows nobody else may read.
 */
import { FILE_LIMITS } from '@pm/schedule-files';
import type { Database } from '../../platform/database/database.js';
import { type ObjectStorage, ObjectTooLargeError } from '../../platform/storage/object-storage.js';
import type { AttachableRecordType } from '../attachments/attachable-record-registry.js';
import { planResourceOf } from '../progress/plan.resource.js';
import { IMPORT_RECORD_TYPE, type ProgrammeImportRepository } from './import.repository.js';
import { partyScope } from './programme.caller.js';
import { ProgrammeError } from './programme.errors.js';

export function programmeImportAttachments(
  database: Pick<Database, 'withScope'>,
  imports: ProgrammeImportRepository,
): AttachableRecordType {
  return {
    recordType: IMPORT_RECORD_TYPE,
    // The files are rows of the WSH table; who reaches them is decided by this record, which is
    // private to its company (PRV). Not `generalDownload: 'refused'`: that shows a file to the
    // uploading company only, and this table records none, so nobody would see it.
    recordClass: 'WSH',
    parentViewPermission: 'schedule:import',
    parentWritePermission: 'schedule:import',
    resolve: ({ tenantId, projectId, principal }, id) => {
      if (principal === undefined) return undefined;
      return database.withScope(
        partyScope({ tenantId, orgId: principal.orgId }, projectId),
        async (tx) => {
          const row = await imports.find(tx, projectId, id);
          return row === null ? undefined : planResourceOf(tenantId, projectId, row.ownerOrgId);
        },
      );
    },
  };
}

/** Reads a stored file, outside any transaction. */
export async function readProgrammeFile(
  storage: Pick<ObjectStorage, 'readBytes'>,
  key: string,
): Promise<Uint8Array> {
  try {
    return await storage.readBytes(key, FILE_LIMITS.bytes);
  } catch (error) {
    if (!(error instanceof ObjectTooLargeError)) throw error;
    throw new ProgrammeError('fileUnusable', 'The file is larger than the limit.', {
      cause: error,
    });
  }
}
