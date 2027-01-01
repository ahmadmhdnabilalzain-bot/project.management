/**
 * The files of an import. The record and its file need `schedule:import`, which only the main
 * contractor's planners hold: a file may carry cost and resource rows nobody else may read.
 */
import { FILE_LIMITS } from '@pm/schedule-files';
import type { Database } from '../../platform/database/database.js';
import { type ObjectStorage, ObjectTooLargeError } from '../../platform/storage/object-storage.js';
import type { AttachableRecordType } from '../attachments/attachable-record-registry.js';
import { planResourceOf } from '../progress/plan.resource.js';
import type { ProgressRepository } from '../progress/progress.repository.js';
import { IMPORT_RECORD_TYPE, type ProgrammeImportRepository } from './import.repository.js';
import { ProgrammeError } from './programme.errors.js';

export function programmeImportAttachments(
  database: Pick<Database, 'withScope'>,
  imports: ProgrammeImportRepository,
  participants: ProgressRepository,
): AttachableRecordType {
  return {
    recordType: IMPORT_RECORD_TYPE,
    recordClass: 'WSH',
    parentViewPermission: 'schedule:import',
    parentWritePermission: 'schedule:import',
    resolve: ({ tenantId, projectId }, id) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        if ((await imports.find(tx, projectId, id)) === null) return undefined;
        const [owner] = await participants.mainContractors(tx, projectId);
        return owner === undefined ? undefined : planResourceOf(tenantId, projectId, owner);
      }),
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
