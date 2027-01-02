import type { AttachmentResponse } from '@pm/contracts';
import type { AttachmentRecord } from './attachment.model.js';

/** The public shape of an attachment: no tenant, uploader or storage key. */
export function toAttachmentResponse(attachment: AttachmentRecord): AttachmentResponse {
  const { projectId } = attachment;
  // A private file has its own routes and shape.
  if (projectId === undefined) throw new Error('Not the file of a project record.');
  return {
    id: attachment.id,
    projectId,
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
