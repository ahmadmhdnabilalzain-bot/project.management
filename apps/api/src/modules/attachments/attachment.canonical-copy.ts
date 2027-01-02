import { Inject, Injectable } from '@nestjs/common';
import { requestCanonicalCopy } from '../../platform/documents/jobs/request-canonical-copy.js';
import { requestPrivateCheck } from '../../platform/documents/jobs/request-private-check.js';
import { requestDocumentText } from '../../platform/documents/jobs/request-document-text.js';
import { textSourceTypeOf } from '../../platform/documents/text/index.js';
import {
  DXF_CONTENT_TYPE,
  requestDrawingConversion,
} from '../../platform/documents/jobs/request-drawing-conversion.js';
import { Outbox } from '../../platform/events/outbox.js';
import { AttachableRecordRegistry } from './attachable-record-registry.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { Admission } from './attachment.repository.js';

/**
 * Asks for what is made of a file as it turns clean: the canonical copy of a PDF, or the PDF of a
 * drawing file, where its record type wants one. The request runs in the transaction of that
 * change, so there is never a clean file nobody asked for.
 */
/** Injection token: whether this installation converts drawing files. */
export const DRAWING_CONVERSION_ENABLED = Symbol('DRAWING_CONVERSION_ENABLED');

@Injectable()
export class CanonicalCopyOnClean {
  constructor(
    @Inject(AttachableRecordRegistry)
    private readonly registry: {
      get(
        recordType: string,
      ): { readonly canonicalCopy?: boolean; readonly drawingConversion?: boolean } | undefined;
    },
    @Inject(Outbox) private readonly outbox: Outbox,
    /** Off unless the installation has the converter. */
    @Inject(DRAWING_CONVERSION_ENABLED) private readonly converts = false,
  ) {}

  /** What has to be written along with the verdict; `undefined` when nothing has. */
  for(file: AttachmentRecord): Admission | undefined {
    const { id, recordType, recordId, projectId, protectedFor, sha256, ownerOrgId } = file;
    // A company's private file: its paper is compared with it (L-057). The request ignores other
    // record types.
    if (ownerOrgId !== undefined) {
      return (tx) =>
        requestPrivateCheck(tx, this.outbox, { orgId: ownerOrgId, recordType, recordId });
    }
    const wants = this.registry.get(recordType);
    const type = file.declaredContentType;
    const request =
      type === 'application/pdf' && wants?.canonicalCopy === true
        ? requestCanonicalCopy
        : type === DXF_CONTENT_TYPE && wants?.drawingConversion === true && this.converts
          ? requestDrawingConversion
          : // An Office file is read as it is; a PDF is read from its canonical copy.
            type !== 'application/pdf' &&
              textSourceTypeOf(type) !== undefined &&
              wants?.canonicalCopy === true
            ? requestDocumentText
            : undefined;
    if (request === undefined || protectedFor === undefined || projectId === undefined) {
      return undefined;
    }
    if (sha256 === undefined || sha256 === null) {
      throw new Error(`Attachment ${id} was scanned but has no hash.`);
    }
    return async (tx) => {
      await request(tx, this.outbox, {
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
