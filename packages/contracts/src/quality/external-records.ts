/**
 * Certificates and reports an outside body issued (design `docs/design/04-quality.md` §2.5):
 * authorities, laboratories and inspection agencies have no sign-in (L-040, L-042), so someone on
 * the project records what they issued and attaches the file. Authority *inspections* are M12's.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';

export const EXTERNAL_RECORD_KINDS = [
  'authority_certificate',
  'lab_report',
  'tpi_report',
  'tpi_tag',
] as const;
export type ExternalRecordKind = (typeof EXTERNAL_RECORD_KINDS)[number];
export const EXTERNAL_OUTCOMES = ['passed', 'failed', 'conditional', 'not_applicable'] as const;
export type ExternalOutcome = (typeof EXTERNAL_OUTCOMES)[number];

const name = visibleTextSchema(200);
const day = z.iso.date();

const fields = {
  recordKind: z.enum(EXTERNAL_RECORD_KINDS),
  issuerName: name,
  referenceNo: name.optional(),
  issuedOn: day,
  outcome: z.enum(EXTERNAL_OUTCOMES),
  /** The work or material inspection it supports. */
  inspectionRequestId: z.uuid().optional(),
  wbsNodeId: z.uuid().optional(),
  locationNodeId: z.uuid().optional(),
  handoverPrerequisite: z.boolean().default(false),
};

export const createExternalRecordRequestSchema = z.strictObject(fields);
export type CreateExternalRecordRequest = z.infer<typeof createExternalRecordRequestSchema>;

/** The whole record is replaced; its kind is fixed, because the kind decides who may write it. */
export const putExternalRecordRequestSchema = z.strictObject(fields).omit({ recordKind: true });
export type PutExternalRecordRequest = z.infer<typeof putExternalRecordRequestSchema>;

export const externalRecordSchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  recordKind: z.enum(EXTERNAL_RECORD_KINDS),
  issuerName: z.string(),
  referenceNo: z.string().nullable(),
  issuedOn: day,
  outcome: z.enum(EXTERNAL_OUTCOMES),
  inspectionRequestId: z.uuid().nullable(),
  wbsNodeId: z.uuid().nullable(),
  locationNodeId: z.uuid().nullable(),
  handoverPrerequisite: z.boolean(),
  ownerOrgId: z.uuid(),
  rowVersion: z.number().int(),
  /** Whether the caller may change it and add its files. */
  canEdit: z.boolean(),
});
export type ExternalRecord = z.infer<typeof externalRecordSchema>;

export const externalRecordListSchema = z.object({
  items: z.array(externalRecordSchema),
  nextCursor: z.string().nullable(),
});
export type ExternalRecordList = z.infer<typeof externalRecordListSchema>;

export const listExternalRecordsQuerySchema = z.strictObject({
  recordKind: z.enum(EXTERNAL_RECORD_KINDS).optional(),
  inspectionRequestId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListExternalRecordsQuery = z.infer<typeof listExternalRecordsQuerySchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const BASE = '/v1/projects/{projectId}/external-inspection-records';
const ONE = `${BASE}/{recordId}`;
const tags = ['quality'];
const one = { description: 'The record', schema: externalRecordSchema };
const written = {
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: problem('No such record or project for this caller'),
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('A reference does not name a record you can use'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const listExternalRecordsRoute = defineRoute({
  operationId: 'listExternalInspectionRecords',
  method: 'get',
  path: BASE,
  summary: 'Certificates and reports recorded on the project, newest first.',
  tags,
  responses: {
    200: { description: 'The records', schema: externalRecordListSchema },
    400: written[400],
    403: written[403],
    404: written[404],
  },
});

export const getExternalRecordRoute = defineRoute({
  operationId: 'getExternalInspectionRecord',
  method: 'get',
  path: ONE,
  summary: 'One certificate or report.',
  tags,
  responses: { 200: one, 403: written[403], 404: written[404] },
});

export const createExternalRecordRoute = defineRoute({
  operationId: 'createExternalInspectionRecord',
  method: 'post',
  path: BASE,
  summary: 'Record a certificate or report. Needs `Idempotency-Key`.',
  tags,
  responses: { 201: one, ...written },
});

export const putExternalRecordRoute = defineRoute({
  operationId: 'putExternalInspectionRecord',
  method: 'put',
  path: ONE,
  summary: 'Correct a record, by the company that recorded it. Needs `If-Match`.',
  tags,
  responses: { 200: one, ...written },
});

export const EXTERNAL_RECORD_ROUTES = [
  listExternalRecordsRoute,
  getExternalRecordRoute,
  createExternalRecordRoute,
  putExternalRecordRoute,
] as const;
