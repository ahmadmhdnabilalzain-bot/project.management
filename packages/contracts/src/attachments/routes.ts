import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX, type RouteContract } from '../route-contract.js';

/**
 * Files on a record (ADR-0007): the one contract the API serves and the clients call. The bytes go
 * straight to and from object storage over the presigned requests returned here.
 */

export const ATTACHMENT_STATUSES = [
  'pending_upload',
  'quarantined',
  'clean',
  'infected',
  'scan_failed',
  'rejected',
  'deleted',
] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];

/**
 * Why the platform refused a file that a scan could not pass. Kept on the row, so that whoever
 * added the file learns why, also when the scan ran after an outage.
 */
export const ATTACHMENT_REFUSAL_REASONS = ['encrypted'] as const;
export type AttachmentRefusalReason = (typeof ATTACHMENT_REFUSAL_REASONS)[number];

const RECORD_TYPE_PATTERN = /^[a-z][a-z0-9_]{1,62}$/;

export const createAttachmentRequestSchema = z.strictObject({
  /** Owning record's type, as its module names it (for example `rfi`). */
  recordType: z.string().regex(RECORD_TYPE_PATTERN),
  recordId: z.uuid(),
  /** Display name only. It is normalised on the server and never used in a storage key. */
  // Typed by a person and shown project-wide, so it may not carry a price (conventions 7.8).
  filename: moneyFreeText(z.string().min(1).max(1024)),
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

const DEFAULT_PAGE = 50;
const MAX_PAGE = 200;

export const listAttachmentsQuerySchema = z.strictObject({
  recordType: z.string().regex(RECORD_TYPE_PATTERN),
  recordId: z.uuid(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE).default(DEFAULT_PAGE),
  cursor: z.string().max(LIST_CURSOR_MAX).optional(),
});
export type ListAttachmentsQuery = z.infer<typeof listAttachmentsQuerySchema>;
export const projectIdParamSchema = z.uuid();

export const attachmentSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  recordType: z.string(),
  recordId: z.uuid(),
  filename: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  status: z.enum(ATTACHMENT_STATUSES),
  /** Why the file was refused for good, when it was: `encrypted` is a password-protected file. */
  refusalReason: z.enum(ATTACHMENT_REFUSAL_REASONS).nullable(),
  createdAt: z.iso.datetime(),
});
export type AttachmentResponse = z.infer<typeof attachmentSchema>;

export const attachmentListSchema = z.object({
  items: z.array(attachmentSchema),
  nextCursor: z.string().nullable(),
});
export type AttachmentListResponse = z.infer<typeof attachmentListSchema>;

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
  path: '/v1/projects/{projectId}/attachments',
  summary: 'Request an upload slot (presigned PUT) for a file on a record',
  tags: ['attachments'],
  responses: {
    201: { description: 'Upload slot issued.', schema: uploadSlotSchema },
    413: problem('The file is larger than allowed.'),
    415: problem('The file type is not accepted.'),
    422: problem(
      'REFERENCE_INVALID: the record does not exist or cannot be attached to. VALIDATION_FAILED: the filename is unusable. ATTACHMENT_RECORD_CLOSED: the record takes no more files.',
    ),
  },
});

export const listAttachmentsRoute = defineRoute({
  operationId: 'listAttachments',
  method: 'get',
  path: '/v1/projects/{projectId}/attachments',
  summary: 'The files of one record, newest first, without the rejected and deleted ones',
  tags: ['attachments'],
  query: listAttachmentsQuerySchema,
  responses: {
    200: { description: 'A page of files.', schema: attachmentListSchema },
    404: problem('No such record, or the caller cannot read it.'),
  },
});

export const completeAttachmentRoute = defineRoute({
  operationId: 'completeAttachmentUpload',
  method: 'post',
  path: '/v1/projects/{projectId}/attachments/{attachmentId}/complete',
  summary:
    'Confirm the upload; the file is scanned and is served only once it is clean. Calling it again retries a failed scan',
  tags: ['attachments'],
  idempotency: 'optional',
  responses: {
    200: { description: 'Upload confirmed (or already confirmed).', schema: attachmentSchema },
    404: problem('No such attachment.'),
    422: problem(
      'UPLOAD_INCOMPLETE: nothing was uploaded yet. UPLOAD_CONTENT_MISMATCH: the file did not match its declared size, type or SHA-256, or carried a content encoding, and was rejected. ATTACHMENT_STATE_CHANGED: a concurrent change won; retry. ATTACHMENT_RECORD_CLOSED: the record takes no more files.',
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
  path: '/v1/projects/{projectId}/attachments/{attachmentId}',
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
  path: '/v1/projects/{projectId}/attachments/{attachmentId}/download',
  summary: 'Short-lived presigned download link (clean files only)',
  tags: ['attachments'],
  responses: {
    200: { description: 'Download link.', schema: downloadLinkSchema },
    404: problem('No such attachment, or it is not clean (pending, scanning, infected, failed).'),
  },
});

export const ATTACHMENT_ROUTES: readonly RouteContract[] = [
  createAttachmentRoute,
  listAttachmentsRoute,
  completeAttachmentRoute,
  getAttachmentRoute,
  downloadAttachmentRoute,
];
