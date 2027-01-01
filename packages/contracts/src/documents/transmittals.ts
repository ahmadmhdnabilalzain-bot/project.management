/**
 * Transmittals (design 02 §2.8): the record of what one company passed to another. A company sees
 * those it sent and those addressed to it, and no other.
 */
import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX, type ResponseContract } from '../route-contract.js';

export const TRANSMITTAL_ORIGINS = ['automatic', 'from_list', 'manual'] as const;
export const TRANSMITTAL_STATES = ['draft', 'issued', 'void'] as const;
export const HAND_OFF_TRIGGERS = ['submit', 'forward', 'return', 'issue_for_construction'] as const;
export const TRANSMITTAL_PURPOSES = [
  'for_information',
  'for_approval',
  'for_construction',
  'for_record',
] as const;

export const DEFAULT_TRANSMITTAL_LIST_LIMIT = 50;
export const MAX_TRANSMITTAL_LIST_LIMIT = 200;

const organisation = { organisationId: z.uuid(), name: z.string(), nameAr: z.string().nullable() };

export const transmittalRecipientSchema = z.object({
  ...organisation,
  kind: z.enum(['to', 'cc']),
  deliveredAt: z.iso.datetime().nullable(),
  firstViewedAt: z.iso.datetime().nullable(),
  acknowledgedAt: z.iso.datetime().nullable(),
});

export const transmittalSchema = z.object({
  id: z.uuid(),
  ref: z.string().nullable(),
  purpose: z.enum(TRANSMITTAL_PURPOSES),
  state: z.enum(TRANSMITTAL_STATES),
  origin: z.enum(TRANSMITTAL_ORIGINS),
  trigger: z.enum(HAND_OFF_TRIGGERS).nullable(),
  from: z.object(organisation),
  issuedAt: z.iso.datetime().nullable(),
  /** The submittal whose revision was passed on, when one was. */
  submittal: z
    .object({
      id: z.uuid(),
      ref: z.string().nullable(),
      titleEn: z.string().nullable(),
      titleAr: z.string().nullable(),
      revisionNo: z.int(),
    })
    .nullable(),
  recipients: z.array(transmittalRecipientSchema),
});
export type Transmittal = z.infer<typeof transmittalSchema>;

export const transmittalItemSchema = z.object({
  attachmentId: z.uuid(),
  /** Null once the file is no longer shown to the caller; the record of it stays. */
  fileName: z.string().nullable(),
  revisionRef: z.string().nullable(),
  fileSha256: z.string(),
});

export const transmittalDetailSchema = transmittalSchema.extend({
  items: z.array(transmittalItemSchema),
  /** Whether the caller may acknowledge it now. */
  canAcknowledge: z.boolean(),
});
export type TransmittalDetail = z.infer<typeof transmittalDetailSchema>;

export const listTransmittalsQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_TRANSMITTAL_LIST_LIMIT)
    .default(DEFAULT_TRANSMITTAL_LIST_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  'filter[origin]': z.enum(TRANSMITTAL_ORIGINS).optional(),
  'filter[trigger]': z.enum(HAND_OFF_TRIGGERS).optional(),
  'filter[submittalId]': z.uuid().optional(),
});
export type ListTransmittalsQuery = z.infer<typeof listTransmittalsQuerySchema>;

export const transmittalListSchema = z.object({
  data: z.array(transmittalSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type TransmittalList = z.infer<typeof transmittalListSchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the transmittal does not exist for the caller.'),
};
const BASE = '/v1/projects/{projectId}/transmittals';
const tags = ['transmittals'];

export const listTransmittalsRoute = defineRoute({
  operationId: 'listTransmittals',
  method: 'get',
  path: BASE,
  summary: 'The register: what the caller’s company sent and received',
  tags,
  responses: {
    200: { description: 'A page.', schema: transmittalListSchema },
    400: problem('Bad filter or cursor.'),
    ...readProblems,
  },
});

export const getTransmittalRoute = defineRoute({
  operationId: 'getTransmittal',
  method: 'get',
  path: `${BASE}/{transmittalId}`,
  summary: 'One transmittal with its items; a recipient’s first look is recorded',
  tags,
  responses: {
    200: { description: 'The transmittal.', schema: transmittalDetailSchema },
    ...readProblems,
  },
});

export const acknowledgeTransmittalRoute = defineRoute({
  operationId: 'acknowledgeTransmittal',
  method: 'post',
  path: `${BASE}/{transmittalId}/acknowledge`,
  summary: 'The receiving company acknowledges it, once',
  tags,
  responses: {
    200: { description: 'The transmittal.', schema: transmittalDetailSchema },
    ...readProblems,
  },
});

export const TRANSMITTAL_ROUTES = [
  listTransmittalsRoute,
  getTransmittalRoute,
  acknowledgeTransmittalRoute,
] as const;
