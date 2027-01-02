import { Inject, Injectable } from '@nestjs/common';
import { requestCanonicalCopy } from '../../platform/documents/jobs/request-canonical-copy.js';
import {
  DXF_CONTENT_TYPE,
  requestDrawingConversion,
} from '../../platform/documents/jobs/request-drawing-conversion.js';
import {
  IFC_CONTENT_TYPE,
  requestModelConversion,
} from '../../platform/documents/jobs/request-model-conversion.js';
import { Outbox } from '../../platform/events/outbox.js';
import { AttachableRecordRegistry } from './attachable-record-registry.js';
import type { AttachmentRecord } from './attachment.model.js';
import type { Admission } from './attachment.repository.js';

/** What a record type wants made of its files. */
interface ConversionWishes {
  readonly canonicalCopy?: boolean;
  readonly drawingConversion?: boolean;
  readonly modelConversion?: boolean;
}

/**
 * Asks for what is made of a file as it turns clean: the canonical copy of a PDF, or the PDF of a
 * drawing file, where its record type wants one. The request runs in the transaction of that
 * change, so there is never a clean file nobody asked for.
 */
/** Injection token: whether this installation converts drawing files. */
export const DRAWING_CONVERSION_ENABLED = Symbol('DRAWING_CONVERSION_ENABLED');

/** Injection token: whether this installation converts models. */
export const MODEL_CONVERSION_ENABLED = Symbol('MODEL_CONVERSION_ENABLED');

@Injectable()
export class CanonicalCopyOnClean {
  constructor(
    @Inject(AttachableRecordRegistry)
    private readonly registry: {
      get(recordType: string): ConversionWishes | undefined;
    },
    @Inject(Outbox) private readonly outbox: Outbox,
    /** Off unless the installation has the converter. */
    @Inject(DRAWING_CONVERSION_ENABLED) private readonly converts = false,
    /** Off unless the installation converts models. */
    @Inject(MODEL_CONVERSION_ENABLED) private readonly convertsModels = false,
  ) {}

  private requestFor(type: string, wants: ConversionWishes | undefined) {
    if (type === 'application/pdf' && wants?.canonicalCopy === true) return requestCanonicalCopy;
    if (type === DXF_CONTENT_TYPE && wants?.drawingConversion === true && this.converts) {
      return requestDrawingConversion;
    }
    if (type === IFC_CONTENT_TYPE && wants?.modelConversion === true && this.convertsModels) {
      return requestModelConversion;
    }
    return undefined;
  }

  /** What has to be written along with the verdict; `undefined` when nothing has. */
  for(file: AttachmentRecord): Admission | undefined {
    const { id, recordType, recordId, projectId, protectedFor, sha256 } = file;
    const wants = this.registry.get(recordType);
    const type = file.declaredContentType;
    const request = this.requestFor(type, wants);
    if (request === undefined || protectedFor === undefined) {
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
