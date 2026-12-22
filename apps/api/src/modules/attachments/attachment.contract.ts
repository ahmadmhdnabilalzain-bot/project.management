import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import { ATTACHMENT_STATUSES } from '../../platform/database/schema/index.js';

// TODO(P3-contracts): move these schemas and routes into `@pm/contracts` (and `ALL_ROUTES`) so
// they appear in the published OpenAPI document. They live here because this slice may not
// edit that package.

const RECORD_TYPE_PATTERN = /^[a-z][a-z0-9_]{1,62}$/;

export const createAttachmentRequestSchema = z.strictObject({
  /** Owning record's type, as its module names it (for example `rfi`). */
  recordType: z.string().regex(RECORD_TYPE_PATTERN),
  recordId: z.uuid(),
  /** Display name only. It is normalised on the server and never used in a storage key. */
  filename: z.string().min(1).max(1024),
  /** Declared type. It is checked against an allow-list and re-checked after upload. */
  contentType: z.string().min(3).max(255),
  sizeBytes: z.number().int().positive(),
});
export type CreateAttachmentRequest = z.infer<typeof createAttachmentRequestSchema>;

export const completeAttachmentRequestSchema = z.strictObject({
  /** SHA-256 of the uploaded file's bytes, as 64 lowercase hex characters. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type CompleteAttachmentRequest = z.infer<typeof completeAttachmentRequestSchema>;

export const attachmentIdParamSchema = z.uuid();

export const attachmentSchema = z.object({
  id: z.uuid(),
  recordType: z.string(),
  recordId: z.uuid(),
  filename: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  status: z.enum(ATTACHMENT_STATUSES),
  createdAt: z.iso.datetime(),
});
export type AttachmentResponse = z.infer<typeof attachmentSchema>;

const presignedRequestSchema = z.object({
  url: z.url(),
  method: z.enum(['GET', 'PUT']),
  /** Send these headers unchanged; they are part of the signature. */
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});

export const uploadSlotSchema = z.object({
  attachment: attachmentSchema,
  upload: presignedRequestSchema,
});
export type UploadSlotResponse = z.infer<typeof uploadSlotSchema>;

export const downloadLinkSchema = z.object({
  filename: z.string(),
  download: presignedRequestSchema,
});
export type DownloadLinkResponse = z.infer<typeof downloadLinkSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const createAttachmentRoute = defineRoute({
  operationId: 'createAttachment',
  method: 'post',
  path: '/v1/attachments',
  summary: 'Request an upload slot (presigned PUT) for a file on a record',
  tags: ['attachments'],
  responses: {
    201: { description: 'Upload slot issued.', schema: uploadSlotSchema },
    413: problem('The file is larger than allowed.'),
    415: problem('The file type is not accepted.'),
    422: problem(
      'REFERENCE_INVALID: the record does not exist or cannot be attached to. VALIDATION_FAILED: the filename is unusable.',
    ),
  },
});

export const completeAttachmentRoute = defineRoute({
  operationId: 'completeAttachmentUpload',
  method: 'post',
  path: '/v1/attachments/{attachmentId}/complete',
  summary: 'Confirm the upload; the file moves to quarantine until it is scanned',
  tags: ['attachments'],
  responses: {
    200: { description: 'Upload confirmed (or already confirmed).', schema: attachmentSchema },
    404: problem('No such attachment.'),
    422: problem(
      'UPLOAD_INCOMPLETE: nothing was uploaded yet. UPLOAD_CONTENT_MISMATCH: the file did not match its declared size, type or SHA-256, or carried a content encoding, and was rejected. ATTACHMENT_STATE_CHANGED: a concurrent change won; retry.',
    ),
    429: problem('RATE_LIMITED: this file is already being confirmed; see Retry-After.'),
    503: problem(
      'SERVICE_UNAVAILABLE: storage failed, or too many large files are being checked; see Retry-After.',
    ),
  },
});

export const getAttachmentRoute = defineRoute({
  operationId: 'getAttachment',
  method: 'get',
  path: '/v1/attachments/{attachmentId}',
  summary: 'Attachment metadata and status',
  tags: ['attachments'],
  responses: {
    200: { description: 'The attachment.', schema: attachmentSchema },
    404: problem('No such attachment.'),
  },
});

export const downloadAttachmentRoute = defineRoute({
  operationId: 'downloadAttachment',
  method: 'get',
  path: '/v1/attachments/{attachmentId}/download',
  summary: 'Short-lived presigned download link (clean files only)',
  tags: ['attachments'],
  responses: {
    200: { description: 'Download link.', schema: downloadLinkSchema },
    404: problem('No such attachment, or it is not clean yet.'),
  },
});

export const markAttachmentCleanRoute = defineRoute({
  operationId: 'markAttachmentCleanForLocalDevelopment',
  method: 'post',
  path: '/v1/attachments/{attachmentId}/mark-clean',
  summary:
    'Development only: stands in for the malware scan; refused unless DEPLOYMENT_PROFILE=local',
  tags: ['attachments'],
  responses: {
    200: { description: 'Marked clean.', schema: attachmentSchema },
    403: problem('Not available outside the local profile.'),
    404: problem('No such attachment.'),
  },
});
