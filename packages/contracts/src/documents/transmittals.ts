/**
 * Transmittals (design 02 §2.8): the record of what one company passed to another. A company sees
 * those it sent and those addressed to it, and no other.
 */
import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';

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
  /** The day an answer is wanted by, when the sender asked for one. */
  responseRequiredBy: z.iso.date().nullable(),
  /** The earlier transmittal this one corrects. */
  correctsTransmittalId: z.uuid().nullable(),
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

/** Why the one file of a hand-over was not made: too much to join, or anything else. */
export const PACK_FAILURES = ['too_large', 'not_made'] as const;
export type PackFailure = (typeof PACK_FAILURES)[number];

export const transmittalDetailSchema = transmittalSchema.extend({
  items: z.array(transmittalItemSchema),
  /** Whether the caller may acknowledge it now. */
  canAcknowledge: z.boolean(),
  /** The PDF of the transmittal; null until it is made, and for one the system issued alone. */
  sheetAttachmentId: z.uuid().nullable(),
  /** The one file of a hand-over on paper; null for any other, and until it is made. */
  packAttachmentId: z.uuid().nullable(),
  /** Set once the worker has given that file up; no later look will find it. */
  packFailure: z.enum(PACK_FAILURES).nullable(),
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

export const MAX_TRANSMITTAL_ITEMS = 50;
export const MAX_TRANSMITTAL_RECIPIENTS = 100;

export const transmittalAddresseeSchema = z.strictObject({
  participantId: z.uuid(),
  kind: z.enum(['to', 'cc']),
});
export type TransmittalAddressee = z.infer<typeof transmittalAddresseeSchema>;

/** Whether every entry is named once. */
export const namedOnce = <T>(items: readonly T[], key: (item: T) => string): boolean =>
  new Set(items.map(key)).size === items.length;

/** A file of a submittal revision or of a drawing revision, by the id of the file. */
const items = z
  .array(z.strictObject({ attachmentId: z.uuid() }))
  .min(1)
  .max(MAX_TRANSMITTAL_ITEMS)
  .refine((list) => namedOnce(list, (item) => item.attachmentId), {
    error: 'Each file may be named once.',
  });

const sending = {
  items,
  responseRequiredBy: z.iso.date().optional(),
  correctsTransmittalId: z.uuid().optional(),
};

export const sendTransmittalSchema = z.strictObject({
  ...sending,
  purpose: z.enum(TRANSMITTAL_PURPOSES),
  recipients: z
    .array(transmittalAddresseeSchema)
    .min(1)
    .max(MAX_TRANSMITTAL_RECIPIENTS)
    .refine((list) => namedOnce(list, (recipient) => recipient.participantId), {
      error: 'Each recipient may be named once.',
    }),
});
export type SendTransmittal = z.infer<typeof sendTransmittalSchema>;

export const sendFromListSchema = z.strictObject({
  ...sending,
  distributionListId: z.uuid(),
  /** The list's own when left out. */
  purpose: z.enum(TRANSMITTAL_PURPOSES).optional(),
});
export type SendFromList = z.infer<typeof sendFromListSchema>;

/** What the send form offers. The send itself checks every choice again. */
export const transmittalChoicesSchema = z.object({
  /** The other companies of the project that sign in. */
  addressees: z.array(z.object({ participantId: z.uuid(), ...organisation })),
  files: z.array(
    z.object({
      attachmentId: z.uuid(),
      kind: z.enum(['drawing', 'submittal']),
      number: z.string().nullable(),
      titleEn: z.string().nullable(),
      titleAr: z.string().nullable(),
      revision: z.string(),
      fileName: z.string(),
    }),
  ),
});
export type TransmittalChoices = z.infer<typeof transmittalChoicesSchema>;

export const MAX_TRANSMITTAL_FILE_CHOICES = 50;

export const transmittalChoicesQuerySchema = z.strictObject({
  /** Words of a document's number or title. */
  q: z.string().trim().min(2).max(100).optional(),
});
export type TransmittalChoicesQuery = z.infer<typeof transmittalChoicesQuerySchema>;

export const transmittalListSchema = z.object({
  data: z.array(transmittalSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type TransmittalList = z.infer<typeof transmittalListSchema>;

const problem = (description: string) => ({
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

const sendResponses = {
  201: { description: 'The transmittal.', schema: transmittalDetailSchema },
  400: problem('Bad body or `Idempotency-Key`.'),
  409: problem('The same `Idempotency-Key` is still in progress.'),
  422: problem(
    'An item or a recipient the caller may not use, or a company that may not read an item ' +
      '(`TRANSMITTAL_RECIPIENT_NOT_ENTITLED`).',
  ),
  ...readProblems,
};

export const sendTransmittalRoute = defineRoute({
  operationId: 'sendTransmittal',
  method: 'post',
  path: BASE,
  summary: 'Send files the companies addressed may already read (`Idempotency-Key`)',
  tags,
  responses: sendResponses,
});

export const sendTransmittalFromListRoute = defineRoute({
  operationId: 'sendTransmittalFromList',
  method: 'post',
  path: `${BASE}/from-list`,
  summary: 'Send files to a distribution list (`Idempotency-Key`)',
  tags,
  responses: sendResponses,
});

export const getTransmittalChoicesRoute = defineRoute({
  operationId: 'getTransmittalChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/transmittal-choices',
  summary: 'Whom the caller’s company may address, and the newest files it may send',
  tags,
  responses: {
    200: { description: 'The choices.', schema: transmittalChoicesSchema },
    400: problem('Bad search words.'),
    ...readProblems,
  },
});

export const TRANSMITTAL_ROUTES = [
  getTransmittalChoicesRoute,
  sendTransmittalRoute,
  sendTransmittalFromListRoute,
  listTransmittalsRoute,
  getTransmittalRoute,
  acknowledgeTransmittalRoute,
] as const;
