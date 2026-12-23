import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../../platform/database/database.js';
import { grtAttachments } from '../../../platform/database/schema/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  readCanonicalCopy,
  requestCanonicalCopy,
  restartCanonicalCopy,
} from '../../../platform/documents/jobs/request-canonical-copy.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { CopyRequests } from './submittal.commands.js';

/**
 * Asks for copies that a submit is waiting for, so that asking to submit is also what gets a file
 * going. A file that has no job, uploaded before copies were made, gets one. A queued job is sent
 * again; one that is being made, or was asked for a moment ago, is left alone.
 */
export function copyRequests(database: Pick<Database, 'withScope'>, outbox: Outbox): CopyRequests {
  return {
    askAgain: (scope, attachmentIds) =>
      database.withScope(scope, async (tx) => {
        for (const file of await filesOf(tx, attachmentIds)) {
          if ((await readCanonicalCopy(tx, file.attachmentId)) !== undefined) {
            await restartCanonicalCopy(tx, outbox, file.attachmentId);
            continue;
          }
          const { sourceSha256 } = file;
          if (sourceSha256 === null) {
            throw new Error(`Attachment ${file.attachmentId} was scanned but has no hash.`);
          }
          await requestCanonicalCopy(tx, outbox, { ...file, sourceSha256 });
        }
      }),
  };
}

const filesOf = (tx: TenantTransaction, attachmentIds: readonly string[]) =>
  tx
    .select({
      attachmentId: grtAttachments.id,
      projectId: grtAttachments.projectId,
      recordType: grtAttachments.recordType,
      recordId: grtAttachments.recordId,
      orgId: grtAttachments.uploadedOrgId,
      sourceSha256: grtAttachments.sha256,
    })
    .from(grtAttachments)
    .where(
      and(
        inArray(grtAttachments.id, [...attachmentIds]),
        eq(grtAttachments.status, 'clean'),
        // A drawing file has its PDF made by another job, which was asked when it passed its scan.
        eq(grtAttachments.declaredContentType, 'application/pdf'),
      ),
    );
