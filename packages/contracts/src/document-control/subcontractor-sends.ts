import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/**
 * Sending a consultant's answer to a subcontractor by email
 * (docs/design/send-to-subcontractor.md). Only the company that sends reads any of it.
 */

export const CONTACT_NAME_MAX_LENGTH = 120;
export const SEND_NOTE_MAX_LENGTH = 500;
/** The two documents a send may attach, at most one of each kind per file of a revision. */
export const SEND_FILES_MAX = 20;

export const CONTACT_STATES = ['unconfirmed', 'confirmed', 'retired'] as const;
/** `unknown`: not sure it arrived. It is not tried again by itself. */
export const SEND_STATES = ['waiting', 'sent', 'failed', 'suppressed', 'unknown'] as const;
export const SENT_DOCUMENT_KINDS = ['stamped', 'sheet'] as const;

/** Why a send failed or was stopped; the screen has words for each. */
export const SEND_FAILURE_CODES = [
  'SEND_NOT_CONFIGURED',
  'SEND_ADDRESS_REFUSED',
  'SEND_SERVER_REFUSED',
  'SEND_SERVER_UNAVAILABLE',
  'SEND_SENDER_INACTIVE',
  'SEND_CONTACT_RETIRED',
  'SEND_FILE_CHANGED',
  'SEND_TOO_OLD',
  'SEND_NOT_ALLOWED',
  'SEND_ADDRESS_UNREADABLE',
  'SEND_OUTCOME_UNKNOWN',
  'SEND_ANSWER_SUPERSEDED',
  'SEND_REPLACED',
  'SEND_NEVER_REACHED',
  'SEND_FAILED',
] as const;
export type SendFailureCode = (typeof SEND_FAILURE_CODES)[number];

const email = z.email().max(254);
const name = z.string().trim().min(1).max(CONTACT_NAME_MAX_LENGTH);

export const createContactBodySchema = z.strictObject({
  subcontractorOrganisationId: z.uuid(),
  name,
  email,
});
export type CreateContactBody = z.infer<typeof createContactBodySchema>;

/** The second person types the address again; it has to be the one that was added. */
export const confirmContactBodySchema = z.strictObject({ email });
export type ConfirmContactBody = z.infer<typeof confirmContactBodySchema>;

export const contactSchema = z.object({
  id: z.uuid(),
  subcontractorOrganisationId: z.uuid(),
  subcontractorName: z.string(),
  /** Null once a retired contact's thirty days are over. */
  name: z.string().nullable(),
  /**
   * Shown once confirmed, and to whoever added it: the person who confirms types it without
   * seeing it. Null once retired, when the address is deleted.
   */
  email: z.string().nullable(),
  /** No key held opens the stored address: the contact is retired and added again. */
  addressUnreadable: z.boolean(),
  state: z.enum(CONTACT_STATES),
  addedByName: z.string(),
  addedByMe: z.boolean(),
  confirmedByName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  rowVersion: z.number().int(),
});
export type Contact = z.infer<typeof contactSchema>;

export const contactListSchema = z.object({ data: z.array(contactSchema) });
export type ContactList = z.infer<typeof contactListSchema>;

export const contactListQuerySchema = z.strictObject({
  'filter[organisationId]': z.uuid().optional(),
});

export const createSendBodySchema = z.strictObject({
  revisionNo: z.number().int().min(0),
  contactId: z.uuid(),
  attachmentIds: z.array(z.uuid()).min(1).max(SEND_FILES_MAX),
  note: z.string().trim().min(1).max(SEND_NOTE_MAX_LENGTH).optional(),
});
export type CreateSendBody = z.infer<typeof createSendBodySchema>;

/** Printing carries no contact, no line and no size limit: a person hands the pages over. */
export const createPrintBodySchema = z.strictObject({
  revisionNo: z.number().int().min(0),
  attachmentIds: z.array(z.uuid()).min(1).max(SEND_FILES_MAX),
});
export type CreatePrintBody = z.infer<typeof createPrintBodySchema>;

export const printSchema = z.object({
  transmittalId: z.uuid(),
  transmittalRef: z.string(),
});
export type Print = z.infer<typeof printSchema>;

export const sentDocumentSchema = z.object({
  attachmentId: z.uuid(),
  kind: z.enum(SENT_DOCUMENT_KINDS),
  filename: z.string(),
  sizeBytes: z.number().int(),
});

export const sendSchema = z.object({
  id: z.uuid(),
  revisionNo: z.number().int(),
  contactId: z.uuid(),
  contactName: z.string().nullable(),
  subcontractorName: z.string(),
  note: z.string().nullable(),
  files: z.array(sentDocumentSchema),
  /** `sent` means handed to the mail server; nobody can say it was received. */
  state: z.enum(SEND_STATES),
  failureCode: z.enum(SEND_FAILURE_CODES).nullable(),
  sentByName: z.string(),
  /** The transmittal of this send; null for what was sent before sends had one. */
  transmittalRef: z.string().nullable(),
  createdAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
});
export type Send = z.infer<typeof sendSchema>;

export const sendListSchema = z.object({ data: z.array(sendSchema) });
export type SendList = z.infer<typeof sendListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['subcontractor-sends'];
const invalid = problem('The request or a header is not valid');
const forbidden = problem('Not allowed');
const hidden = problem('Missing, or not shared with the caller’s company');
const CONTACTS = '/v1/projects/{projectId}/subcontractor-contacts';
const SENDS = '/v1/projects/{projectId}/submittals/{submittalId}/sends';

export const listContactsRoute = defineRoute({
  operationId: 'listSubcontractorContacts',
  method: 'get',
  path: CONTACTS,
  summary: 'The contacts the caller’s company holds at its subcontractors.',
  tags,
  responses: {
    200: { description: 'Every contact', schema: contactListSchema },
    400: invalid,
    403: forbidden,
  },
});

export const createContactRoute = defineRoute({
  operationId: 'createSubcontractorContact',
  method: 'post',
  path: CONTACTS,
  summary: 'Add a contact, not yet usable. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'Added, waiting for a second person', schema: contactSchema },
    400: invalid,
    403: forbidden,
    409: problem('The same key is in progress'),
    422: problem('The company cannot have a contact, or the address is already held'),
  },
});

export const confirmContactRoute = defineRoute({
  operationId: 'confirmSubcontractorContact',
  method: 'post',
  path: `${CONTACTS}/{contactId}/confirm`,
  summary:
    'Confirm a contact somebody else added, by typing its address again. Needs a fresh sign-in, ' +
    '`Idempotency-Key` and `If-Match`.',
  tags,
  responses: {
    200: { description: 'Confirmed', schema: contactSchema },
    400: invalid,
    403: problem('Not allowed, a fresh sign-in is needed, or the caller added it'),
    404: hidden,
    409: problem('Changed by someone else, or the same key is in progress'),
    422: problem('The address does not match, or the contact is retired'),
    428: problem('`If-Match` is missing'),
  },
});

export const retireContactRoute = defineRoute({
  operationId: 'retireSubcontractorContact',
  method: 'post',
  path: `${CONTACTS}/{contactId}/retire`,
  summary: 'Retire a contact and delete its address. Needs `Idempotency-Key` and `If-Match`.',
  tags,
  responses: {
    200: { description: 'Retired', schema: contactSchema },
    400: invalid,
    403: forbidden,
    404: hidden,
    409: problem('Changed by someone else, or the same key is in progress'),
    428: problem('`If-Match` is missing'),
  },
});

export const listSendsRoute = defineRoute({
  operationId: 'listSubmittalSends',
  method: 'get',
  path: SENDS,
  summary: 'What the caller’s company sent of this submittal, newest first.',
  tags,
  responses: {
    200: { description: 'Every send', schema: sendListSchema },
    400: invalid,
    403: forbidden,
    404: hidden,
  },
});

export const createSendRoute = defineRoute({
  operationId: 'sendSubmittalToSubcontractor',
  method: 'post',
  path: SENDS,
  summary:
    'Email the documents of an answered revision to a subcontractor. Needs `Idempotency-Key`.',
  tags,
  responses: {
    202: { description: 'Recorded; the worker hands it to the mail server', schema: sendSchema },
    400: invalid,
    403: forbidden,
    404: hidden,
    409: problem('The same key is in progress'),
    422: problem('The answer, the company, the contact or a file does not allow it'),
    429: problem('Too many sends in an hour'),
  },
});

export const createPrintRoute = defineRoute({
  operationId: 'printSubmittalForSubcontractor',
  method: 'post',
  path: '/v1/projects/{projectId}/submittals/{submittalId}/prints',
  summary:
    'Record that the documents of an answered revision are handed to its subcontractor on ' +
    'paper. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'Recorded as a transmittal', schema: printSchema },
    400: invalid,
    403: forbidden,
    404: hidden,
    409: problem('The same key is in progress'),
    422: problem('The answer, the company or a file does not allow it'),
  },
});
