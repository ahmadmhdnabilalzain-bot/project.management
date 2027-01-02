import { z } from 'zod';
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from './reference.js';
import {
  DOCUMENT_DOMAINS,
  DOCUMENT_STATES,
  PERSON_EMIRATE_PROFILES,
  PERSON_STATUSES,
  PERSON_SUBJECT_KINDS,
  RESIDENCY_REGIMES,
} from './vocabulary.js';

/** Shapes of the routes of a company's own papers: people, their documents, company documents. */

const paging = {
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(300).optional(),
};
const page = z.object({ limit: z.int(), nextCursor: z.string().nullable() });

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value), 'Control characters are not allowed.');

/** A calendar day the database takes. */
const day = z.iso
  .date()
  .refine((value) => value >= '1900-01-01' && value <= '2200-12-31', 'DATE_OUT_OF_RANGE');

const atLeastOne = (value: object) => Object.keys(value).length > 0;

export const organisationParamSchema = z.uuid();
export const recordParamSchema = z.uuid();

// ---- company documents ----

export const listCompanyDocumentsQuerySchema = z.strictObject({
  ...paging,
  companyOrganisationId: z.uuid().optional(),
  state: z.enum(DOCUMENT_STATES).optional(),
  typeCode: z.string().min(1).max(64).optional(),
});
export type ListCompanyDocumentsQuery = z.infer<typeof listCompanyDocumentsQuerySchema>;

const companyFields = {
  referenceNo: text(100).nullable(),
  issuer: text(120).nullable(),
  issueDate: day.nullable(),
  expiryDate: day.nullable(),
  projectId: z.uuid().nullable(),
};

/**
 * `true`: the draft is submitted in the same transaction, so a refused submission leaves nothing
 * behind.
 */
const submit = z.boolean().optional();

export const createCompanyDocumentSchema = z.strictObject({
  /** Another company only when it is record-only and the caller is its main contractor. */
  companyOrganisationId: z.uuid().optional(),
  documentTypeId: z.uuid(),
  ...z.object(companyFields).partial().shape,
  submit,
});
export type CreateCompanyDocument = z.infer<typeof createCompanyDocumentSchema>;

export const patchCompanyDocumentSchema = z
  .strictObject(z.object(companyFields).partial().shape)
  .refine(atLeastOne, 'Nothing to change.');
export type PatchCompanyDocument = z.infer<typeof patchCompanyDocumentSchema>;

export const renewCompanyDocumentSchema = z.strictObject({
  ...z.object(companyFields).omit({ projectId: true }).partial().shape,
  submit,
});
export type RenewCompanyDocument = z.infer<typeof renewCompanyDocumentSchema>;

export const companyDocumentSchema = z.object({
  id: z.uuid(),
  companyOrganisationId: z.uuid(),
  documentTypeId: z.uuid(),
  typeCode: z.string(),
  state: z.enum(DOCUMENT_STATES),
  supersedesId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  referenceNo: z.string().nullable(),
  issuer: z.string().nullable(),
  issueDate: z.string().nullable(),
  expiryDate: z.string().nullable(),
  submittedAt: z.string().nullable(),
  rowVersion: z.int(),
});
export type CompanyDocumentResponse = z.infer<typeof companyDocumentSchema>;
export const companyDocumentListSchema = z.object({
  data: z.array(companyDocumentSchema),
  page,
});
export type CompanyDocumentList = z.infer<typeof companyDocumentListSchema>;

// ---- people ----

export const listPersonRecordsQuerySchema = z.strictObject({
  ...paging,
  staffRoleId: z.uuid().optional(),
  status: z.enum(PERSON_STATUSES).optional(),
});
export type ListPersonRecordsQuery = z.infer<typeof listPersonRecordsQuerySchema>;

/** In a body and not in the address: what is searched for is a name, and addresses are logged. */
export const searchPersonRecordsSchema = z.strictObject({
  /** Part of a name, or the three or four digits a paper's number ends in. */
  q: text(100).refine((value) => value.length >= 2, 'Search for two characters or more.'),
  ...paging,
});
export type SearchPersonRecords = z.infer<typeof searchPersonRecordsSchema>;

const personFields = {
  staffRoleId: z.uuid(),
  emirateProfile: z.enum(PERSON_EMIRATE_PROFILES),
  residencyRegime: z.enum(RESIDENCY_REGIMES),
};

export const createPersonRecordSchema = z.strictObject({
  fullName: text(200),
  /** Another company only when it is record-only and the caller is its main contractor. */
  employerOrganisationId: z.uuid().optional(),
  ...personFields,
});
export type CreatePersonRecord = z.infer<typeof createPersonRecordSchema>;

export const patchPersonRecordSchema = z
  .strictObject(z.object(personFields).partial().shape)
  .refine(atLeastOne, 'Nothing to change.');
export type PatchPersonRecord = z.infer<typeof patchPersonRecordSchema>;

export const personRecordSchema = z.object({
  id: z.uuid(),
  fullName: z.string(),
  subjectKind: z.enum(PERSON_SUBJECT_KINDS),
  employerOrganisationId: z.uuid(),
  /** Null, like the two below, until the holder enters it for a worker the roster added. */
  staffRoleId: z.uuid().nullable(),
  emirateProfile: z.enum(PERSON_EMIRATE_PROFILES).nullable(),
  /** S3: present only for a caller with `worker:view_identity`, never on a create. */
  residencyRegime: z.enum(RESIDENCY_REGIMES).nullable().optional(),
  status: z.enum(PERSON_STATUSES),
  rowVersion: z.int(),
  /** Current papers the caller may read; absent on the answer of a create. */
  papers: z
    .object({
      onFile: z.int(),
      expired: z.int(),
      expiringSoon: z.int(),
      /** The current paper that expires first, expired ones included. */
      next: z.object({ documentTypeId: z.uuid(), expiryDate: z.string() }).nullable(),
    })
    .optional(),
});
export type PersonRecordResponse = z.infer<typeof personRecordSchema>;
export const personRecordListSchema = z.object({ data: z.array(personRecordSchema), page });
export type PersonRecordList = z.infer<typeof personRecordListSchema>;

// ---- person documents ----

export const listPersonDocumentsQuerySchema = z.strictObject({
  ...paging,
  state: z.enum(DOCUMENT_STATES).optional(),
  typeCode: z.string().min(1).max(64).optional(),
});
export type ListPersonDocumentsQuery = z.infer<typeof listPersonDocumentsQuerySchema>;

const personDocumentFields = {
  number: z
    .string()
    .trim()
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} ./-]{0,59}$/u, 'DOCUMENT_NUMBER_SHAPE')
    .nullable(),
  issuingBody: text(120).nullable(),
  issueDate: day.nullable(),
  expiryDate: day.nullable(),
};

export const createPersonDocumentSchema = z.strictObject({
  documentTypeId: z.uuid(),
  ...z.object(personDocumentFields).partial().shape,
  submit,
});
export type CreatePersonDocument = z.infer<typeof createPersonDocumentSchema>;

export const patchPersonDocumentSchema = z
  .strictObject(z.object(personDocumentFields).partial().shape)
  .refine(atLeastOne, 'Nothing to change.');
export type PatchPersonDocument = z.infer<typeof patchPersonDocumentSchema>;

export const renewPersonDocumentSchema = z.strictObject({
  ...z.object(personDocumentFields).partial().shape,
  submit,
});
export type RenewPersonDocument = z.infer<typeof renewPersonDocumentSchema>;

export const personDocumentSchema = z.object({
  id: z.uuid(),
  personId: z.uuid(),
  documentTypeId: z.uuid(),
  typeCode: z.string(),
  domain: z.enum(DOCUMENT_DOMAINS),
  state: z.enum(DOCUMENT_STATES),
  supersedesId: z.uuid().nullable(),
  /** Never the number itself. */
  numberMask: z.string().nullable(),
  issuingBody: z.string().nullable(),
  issueDate: z.string().nullable(),
  expiryDate: z.string().nullable(),
  submittedAt: z.string().nullable(),
  rowVersion: z.int(),
});
export type PersonDocumentResponse = z.infer<typeof personDocumentSchema>;
export const personDocumentListSchema = z.object({ data: z.array(personDocumentSchema), page });
export type PersonDocumentList = z.infer<typeof personDocumentListSchema>;

/** An empty body: submit and archive take nothing but `If-Match` and the key. */
export const noBodySchema = z.strictObject({}).optional();

/** Why somebody needs the full number. Written to the audit log with each reveal. */
export const REVEAL_REASONS = [
  'document_check',
  'renewal_filing',
  'gate_dispute',
  'audit',
] as const;
export type RevealReason = (typeof REVEAL_REASONS)[number];
export const revealNumberSchema = z.strictObject({ reasonCode: z.enum(REVEAL_REASONS) });
export type RevealNumber = z.infer<typeof revealNumberSchema>;
export const revealedNumberSchema = z.object({ number: z.string() });

/** The person's last day with the employer. The time a record is kept starts here. */
export const offboardPersonSchema = z.strictObject({ endOfServiceAt: day });
export type OffboardPerson = z.infer<typeof offboardPersonSchema>;
