import type { AttachmentResponse } from './attachment.contract.js';
import type { AttachmentRecord } from './attachment.model.js';

/** The public shape of an attachment: no tenant, uploader or storage key. */
export function toAttachmentResponse(attachment: AttachmentRecord): AttachmentResponse {
  return {
    id: attachment.id,
    projectId: attachment.projectId,
    recordType: attachment.recordType,
    recordId: attachment.recordId,
    filename: attachment.originalFilename,
    contentType: attachment.declaredContentType,
    sizeBytes: attachment.sizeBytes,
    status: attachment.status,
    refusalReason: attachment.refusalReason ?? null,
    createdAt: attachment.createdAt.toISOString(),
  };
}
