import { Inject, Injectable } from '@nestjs/common';
import { requestCanonicalCopy } from '../../platform/documents/jobs/request-canonical-copy.js';
import { Outbox } from '../../platform/events/outbox.js';
import { AttachableRecordRegistry } from './attachable-record-registry.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { Admission } from './attachment.repository.js';

/**
 * Asks for the canonical copy of a PDF as it turns clean, where its record type wants one. The
 * request runs in the transaction of that change, so there is never a clean file nobody asked for.
 */
@Injectable()
export class CanonicalCopyOnClean {
  constructor(
    @Inject(AttachableRecordRegistry)
    private readonly registry: {
      get(recordType: string): { readonly canonicalCopy?: boolean } | undefined;
    },
    @Inject(Outbox) private readonly outbox: Outbox,
  ) {}

  /** What has to be written along with the verdict; `undefined` when nothing has. */
  for(file: AttachmentRecord): Admission | undefined {
    const { id, recordType, recordId, projectId, protectedFor, sha256 } = file;
    if (
      this.registry.get(recordType)?.canonicalCopy !== true ||
      file.declaredContentType !== 'application/pdf' ||
      protectedFor === undefined
    ) {
      return undefined;
    }
    if (sha256 === undefined || sha256 === null) {
      throw new Error(`Attachment ${id} was scanned but has no hash.`);
    }
    return async (tx) => {
      await requestCanonicalCopy(tx, this.outbox, {
        projectId,
        recordType,
        recordId,
        attachmentId: id,
        orgId: protectedFor,
        sourceSha256: sha256,
      });
    };
  }
}
