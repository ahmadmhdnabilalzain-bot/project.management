import { z } from 'zod';
import {
  ATTACHMENT_REFUSAL_REASONS,
  ATTACHMENT_STATUSES,
  completeAttachmentRequestSchema,
} from '../attachments/routes.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, type RouteContract } from '../route-contract.js';
import { REVEAL_REASONS } from './documents.js';

/**
 * The scanned copies of a company's papers. A file is as private as its document: only the holding
 * company sees that it exists. The bytes go straight to and from object storage over the presigned
 * requests returned here, and a file is served only once it passed the virus scan.
 */

export const scanSchema = z.object({
  id: z.uuid(),
  filename: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  status: z.enum(ATTACHMENT_STATUSES),
  /** Why the file was refused for good, when it was: `encrypted` is a password-protected file. */
  refusalReason: z.enum(ATTACHMENT_REFUSAL_REASONS).nullable(),
  createdAt: z.iso.datetime(),
});
export type ScanResponse = z.infer<typeof scanSchema>;

export const CHECKED_FIELDS = ['number', 'issue_date', 'expiry_date'] as const;

/**
 * The automatic comparison of the paper with its files (L-057): notes, never a verdict. `done`
 * with nothing in `differs` means every field looked for was found. `null` without a clean file.
 */
export const documentCheckSchema = z.object({
  state: z.enum(['pending', 'done', 'not_run']),
  differs: z.array(z.enum(CHECKED_FIELDS)),
});
export type DocumentCheck = z.infer<typeof documentCheckSchema>;

export const scanListSchema = z.object({
  items: z.array(scanSchema),
  check: documentCheckSchema.nullable(),
});
export type ScanListResponse = z.infer<typeof scanListSchema>;

export const createScanSchema = z.strictObject({
  /** Display name only. It is normalised on the server and never used in a storage key. */
  filename: z.string().min(1).max(1024),
  /** Declared type. It is checked against an allow-list and re-checked after upload. */
  contentType: z.string().min(3).max(255),
  sizeBytes: z.number().int().positive(),
});
export type CreateScan = z.infer<typeof createScanSchema>;

export const completeScanSchema = completeAttachmentRequestSchema;
export type CompleteScan = z.infer<typeof completeScanSchema>;

const presignedRequestSchema = z.object({
  url: z.url(),
  method: z.enum(['GET', 'PUT']),
  /** Send these headers unchanged; they are part of the signature. */
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});

export const scanSlotSchema = z.object({ scan: scanSchema, upload: presignedRequestSchema });
export type ScanSlotResponse = z.infer<typeof scanSlotSchema>;

export const scanLinkSchema = z.object({ filename: z.string(), download: presignedRequestSchema });
export type ScanLinkResponse = z.infer<typeof scanLinkSchema>;

/** A person's paper shows identity data: opening its scan needs a reason, as a reveal does. */
export const personScanLinkRequestSchema = z.strictObject({ reasonCode: z.enum(REVEAL_REASONS) });
export type PersonScanLinkRequest = z.infer<typeof personScanLinkRequestSchema>;

export const removedScanSchema = z.object({ scanId: z.uuid() });
export type RemovedScanResponse = z.infer<typeof removedScanSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['staff-documents'];
const missing = problem('No such document or file, or the caller may not know of it.');

/** The routes of the files of one kind of document, under the document itself. */
function scanRoutes(document: string, name: string, what: string) {
  const base = `${document}/scans`;
  const item = `${base}/{scanId}`;
  return {
    list: defineRoute({
      operationId: `list${name}Scans`,
      method: 'get',
      path: base,
      summary: `The files of ${what}, without the rejected and removed ones`,
      tags,
      responses: { 200: { description: 'The files.', schema: scanListSchema }, 404: missing },
    }),
    create: defineRoute({
      operationId: `create${name}Scan`,
      method: 'post',
      path: base,
      summary: `Request an upload slot for a file of ${what} (Idempotency-Key required)`,
      tags,
      responses: {
        201: { description: 'Upload slot issued.', schema: scanSlotSchema },
        404: missing,
        413: problem('The file is larger than allowed.'),
        415: problem('The file type is not accepted.'),
        422: problem(
          'VALIDATION_FAILED: the filename is unusable. DOCUMENT_STATE_INVALID: the document is no longer current.',
        ),
      },
    }),
    complete: defineRoute({
      operationId: `complete${name}Scan`,
      method: 'post',
      path: `${item}/complete`,
      summary: 'Confirm the upload; the file is scanned. Calling it again retries a failed scan',
      tags,
      idempotency: 'optional',
      responses: {
        200: { description: 'Confirmed.', schema: scanSchema },
        404: missing,
        422: problem(
          'UPLOAD_INCOMPLETE, UPLOAD_CONTENT_MISMATCH, ATTACHMENT_STATE_CHANGED or an encrypted file.',
        ),
        429: problem('RATE_LIMITED: this file is already being confirmed; see Retry-After.'),
        503: problem('SERVICE_UNAVAILABLE: storage or the scanner failed; see Retry-After.'),
      },
    }),
    link: defineRoute({
      operationId: `open${name}Scan`,
      method: 'post',
      path: `${item}/link`,
      summary: 'A short-lived download link to a clean file (audited)',
      tags,
      idempotency: 'optional',
      responses: {
        200: { description: 'The link.', schema: scanLinkSchema },
        404: missing,
        429: problem('Too many reveals in the last hour; see Retry-After.'),
      },
    }),
    remove: defineRoute({
      operationId: `remove${name}Scan`,
      method: 'delete',
      path: item,
      summary: 'Remove a file of a current or draft document',
      tags,
      responses: {
        200: { description: 'Removed.', schema: removedScanSchema },
        404: missing,
        422: problem('DOCUMENT_STATE_INVALID: the document is no longer current.'),
      },
    }),
  };
}

const ORGANISATION = '/v1/organisations/{organisationId}';

export const companyScanRoutes = scanRoutes(
  `${ORGANISATION}/company-documents/{documentId}`,
  'CompanyDocument',
  'a company document',
);

export const personScanRoutes = scanRoutes(
  `${ORGANISATION}/people/{personId}/documents/{documentId}`,
  'PersonDocument',
  'a document of a person',
);

export const SCAN_ROUTES: readonly RouteContract[] = [
  ...Object.values(companyScanRoutes),
  ...Object.values(personScanRoutes),
];
