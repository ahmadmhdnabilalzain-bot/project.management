import { createHash } from 'node:crypto';
import {
  type ObjectStorage,
  ObjectTooLargeError,
} from '../../../platform/storage/object-storage.js';
import type { AttachableRecordType } from '../../attachments/attachable-record-registry.js';
import { planResourceOf } from '../plan.resource.js';
import type { Database } from '../../../platform/database/database.js';
import { ProgressCommandError } from '../progress.errors.js';
import type { ProgressRepository } from '../progress.repository.js';
import type { BaselineImportRepository } from './import.repository.js';

export const IMPORT_RECORD_TYPE = 'baseline_import';
/** Design §3.1: at most 5 MB. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/**
 * The files of an import. Both the record and its file need `schedule:import`, which only the main
 * contractor's planners hold: a raw file may carry columns, costs among them, that nobody else may
 * read (L-062).
 */
export function baselineImportAttachments(
  database: Pick<Database, 'withScope'>,
  imports: BaselineImportRepository,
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

export interface FileContent {
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

/** Reads a stored file, outside any transaction. */
export async function readImportFile(
  storage: Pick<ObjectStorage, 'readBytes'>,
  key: string,
): Promise<FileContent> {
  try {
    const bytes = await storage.readBytes(key, MAX_IMPORT_BYTES);
    return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch (error) {
    if (!(error instanceof ObjectTooLargeError)) throw error;
    throw new ProgressCommandError('importFileUnusable', 'The file is larger than 5 MB.', {
      cause: error,
    });
  }
}
