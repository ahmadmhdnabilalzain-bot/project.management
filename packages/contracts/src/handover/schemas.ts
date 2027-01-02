/** Wire shapes of the handover package. Nothing here carries an amount (L-049). */
import { z } from 'zod';
import { LIST_CURSOR_MAX } from '../route-contract.js';
import { typedLine } from '../typed-line.js';
import {
  CLOSEOUT_ACTIONS,
  CLOSEOUT_CATEGORIES,
  HANDOVER_METER_COMPONENTS,
  HANDOVER_METER_STATES,
  HANDOVER_METER_WARNINGS,
  CLOSEOUT_ROUND_OUTCOMES,
  CLOSEOUT_DUE_REQUEST_OUTCOMES,
  CLOSEOUT_WAIVER_OUTCOMES,
  CLOSEOUT_STATUSES,
  HANDOVER_ATTESTATION_KINDS,
} from './values.js';

export const CLOSEOUT_PAGE_MAX = 200;
const CLOSEOUT_PAGE_DEFAULT = 50;
export const CLOSEOUT_TITLE_MAX = 200;
export const CLOSEOUT_NOTE_MAX = 500;
export const CLOSEOUT_ROUND_FILES_MAX = 50;
const REVIEW_SLA_DAYS_MAX = 60;
const BPS = 10_000;

const title = typedLine(CLOSEOUT_TITLE_MAX);
const note = typedLine(CLOSEOUT_NOTE_MAX);
const weight = z.int().min(0).max(BPS);

export const handoverSettingsSchema = z.strictObject({
  weightAuthorityBps: weight,
  weightPackageBps: weight,
  weightQualityBps: weight,
  reviewSlaDays: z.int().min(1).max(REVIEW_SLA_DAYS_MAX),
  /** `0` while the project still runs on the product defaults. */
  rowVersion: z.int().min(0),
});
export type HandoverSettings = z.infer<typeof handoverSettingsSchema>;

export const updateHandoverSettingsSchema = handoverSettingsSchema
  .omit({ rowVersion: true })
  .refine(
    (value) => value.weightAuthorityBps + value.weightPackageBps + value.weightQualityBps === BPS,
    { error: 'the three weights must add up to 10000', path: ['weightPackageBps'] },
  );
export type UpdateHandoverSettings = z.infer<typeof updateHandoverSettingsSchema>;

const company = z.strictObject({
  organisationId: z.uuid(),
  name: z.string(),
  nameAr: z.string().nullable(),
});
export type HandoverCompany = z.infer<typeof company>;

export const closeoutItemSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  category: z.enum(CLOSEOUT_CATEGORIES),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  systemLabel: z.string().nullable(),
  disciplineCode: z.string().nullable(),
  provider: company,
  /** The subcontractor or supplier the item is for. It has no login (L-061). */
  namedCompany: company.nullable(),
  reviewer: company.nullable(),
  required: z.boolean(),
  status: z.enum(CLOSEOUT_STATUSES),
  dueOn: z.iso.date().nullable(),
  overdue: z.boolean(),
  currentRoundNo: z.int().min(0),
  notApplicableReason: z.string().nullable(),
  rowVersion: z.int().min(1),
  actions: z.array(z.enum(CLOSEOUT_ACTIONS)),
});
export type CloseoutItem = z.infer<typeof closeoutItemSchema>;

export const listCloseoutItemsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(CLOSEOUT_PAGE_MAX).default(CLOSEOUT_PAGE_DEFAULT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListCloseoutItemsQuery = z.infer<typeof listCloseoutItemsQuerySchema>;

export const closeoutItemListSchema = z.strictObject({
  data: z.array(closeoutItemSchema),
  page: z.strictObject({ limit: z.int(), nextCursor: z.string().nullable() }),
  /** Whether the caller may add an item, in one of its disciplines at least. */
  mayCreate: z.boolean(),
  /** Whether the caller may fill the list from the standard one. */
  mayGenerate: z.boolean(),
});
export type CloseoutItemList = z.infer<typeof closeoutItemListSchema>;

export const closeoutRoundSchema = z.strictObject({
  roundNo: z.int().min(1),
  submittedBy: company,
  submittedAt: z.iso.datetime(),
  note: z.string().nullable(),
  outcome: z.enum(CLOSEOUT_ROUND_OUTCOMES),
  decidedAt: z.iso.datetime().nullable(),
  /** What the reviewer wrote with the decision. */
  comment: z.string().nullable(),
  manifestSha256: z.string(),
  files: z.array(
    z.strictObject({
      attachmentId: z.uuid().nullable(),
      drawingRevisionId: z.uuid().nullable(),
      name: z.string(),
    }),
  ),
});
export type CloseoutRound = z.infer<typeof closeoutRoundSchema>;

/** One move of an item's due date, oldest first. */
export const closeoutDueChangeSchema = z.strictObject({
  from: z.iso.date().nullable(),
  to: z.iso.date().nullable(),
  changedBy: company,
  changedAt: z.iso.datetime(),
});

const decisionStep = z.strictObject({ stepId: z.uuid(), rowVersion: z.int().min(1) });

export const closeoutWaiverSchema = z.strictObject({
  reason: z.string(),
  requestedBy: company,
  requestedAt: z.iso.datetime(),
  outcome: z.enum(CLOSEOUT_WAIVER_OUTCOMES),
  decidedAt: z.iso.datetime().nullable(),
  comment: z.string().nullable(),
});
export type CloseoutWaiver = z.infer<typeof closeoutWaiverSchema>;

/** A provider's request to move its item's due date, oldest first. */
export const closeoutDueRequestSchema = z.strictObject({
  dueOn: z.iso.date(),
  reason: z.string(),
  requestedBy: company,
  requestedAt: z.iso.datetime(),
  outcome: z.enum(CLOSEOUT_DUE_REQUEST_OUTCOMES),
  decidedAt: z.iso.datetime().nullable(),
  comment: z.string().nullable(),
});
export type CloseoutDueRequest = z.infer<typeof closeoutDueRequestSchema>;

export const requestCloseoutDueDateSchema = z.strictObject({ dueOn: z.iso.date(), reason: note });
export type RequestCloseoutDueDate = z.infer<typeof requestCloseoutDueDateSchema>;

export const closeoutReopeningSchema = z.strictObject({
  /** The accepted round that was reopened; it stays as it was. */
  roundNo: z.int().min(1),
  reason: z.string(),
  reopenedBy: company,
  reopenedAt: z.iso.datetime(),
});
export type CloseoutReopening = z.infer<typeof closeoutReopeningSchema>;

/** Why a waiver is asked for, or an accepted item is reopened. */
export const closeoutReasonSchema = z.strictObject({ reason: note });
export type CloseoutReason = z.infer<typeof closeoutReasonSchema>;

export const closeoutItemDetailSchema = closeoutItemSchema.extend({
  rounds: z.array(closeoutRoundSchema),
  dueChanges: z.array(closeoutDueChangeSchema),
  /** The review step the caller may decide now (`recordWorkflowDecision`); null for others. */
  review: decisionStep.nullable(),
  waivers: z.array(closeoutWaiverSchema),
  /** The waiver step the caller may decide now; null for others. */
  waiverDecision: decisionStep.nullable(),
  reopenings: z.array(closeoutReopeningSchema),
  dueRequests: z.array(closeoutDueRequestSchema),
  /** The due date step the caller may decide now; null for others. */
  dueDateDecision: decisionStep.nullable(),
});
export type CloseoutItemDetail = z.infer<typeof closeoutItemDetailSchema>;

const itemFields = {
  titleEn: title.nullable(),
  titleAr: title.nullable(),
  systemLabel: note.nullable(),
  disciplineCode: z
    .string()
    .regex(/^[A-Z0-9]{1,10}$/)
    .nullable(),
  providerOrgId: z.uuid(),
  namedOrgId: z.uuid().nullable(),
  reviewerOrgId: z.uuid().nullable(),
  dueOn: z.iso.date().nullable(),
};

export const createCloseoutItemSchema = z
  .strictObject({
    category: z.enum(CLOSEOUT_CATEGORIES),
    ...z.strictObject(itemFields).partial().shape,
  })
  .refine((item) => (item.titleEn ?? item.titleAr ?? null) !== null, {
    error: 'a title in English or in Arabic is needed',
    path: ['titleEn'],
  });
export type CreateCloseoutItem = z.infer<typeof createCloseoutItemSchema>;

export const updateCloseoutItemSchema = z
  .strictObject({
    ...itemFields,
    providerOrgId: z.uuid(),
    required: z.boolean(),
  })
  .partial();
export type UpdateCloseoutItem = z.infer<typeof updateCloseoutItemSchema>;

export const generateCloseoutItemsResultSchema = z.strictObject({
  created: z.int().min(0),
  existing: z.int().min(0),
});
export type GenerateCloseoutItemsResult = z.infer<typeof generateCloseoutItemsResultSchema>;

export const submitCloseoutItemSchema = z.strictObject({
  attachmentIds: z.array(z.uuid()).max(CLOSEOUT_ROUND_FILES_MAX),
  /** Published as-built revisions of the drawing register, linked and never copied. */
  drawingRevisionIds: z.array(z.uuid()).max(CLOSEOUT_ROUND_FILES_MAX),
  /** Stated at every submission: no file of this round carries a price (design 2.5). */
  priceFreeDeclared: z.boolean(),
  note: note.optional(),
});
export type SubmitCloseoutItem = z.infer<typeof submitCloseoutItemSchema>;

export const closeoutApplicabilitySchema = z.discriminatedUnion('applies', [
  z.strictObject({ applies: z.literal(false), reason: note }),
  z.strictObject({ applies: z.literal(true) }),
]);
export type CloseoutApplicability = z.infer<typeof closeoutApplicabilitySchema>;

export const handoverAttestationSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(HANDOVER_ATTESTATION_KINDS),
  reason: z.string(),
  attestedBy: company,
  attestedAt: z.iso.datetime(),
  revokedAt: z.iso.datetime().nullable(),
});
export type HandoverAttestation = z.infer<typeof handoverAttestationSchema>;

export const handoverAttestationListSchema = z.strictObject({
  items: z.array(handoverAttestationSchema),
  mayAttest: z.boolean(),
});
export type HandoverAttestationList = z.infer<typeof handoverAttestationListSchema>;

export const recordHandoverAttestationSchema = z.strictObject({
  kind: z.enum(HANDOVER_ATTESTATION_KINDS),
  reason: note,
});
export type RecordHandoverAttestation = z.infer<typeof recordHandoverAttestationSchema>;

const count = z.int().min(0);
const componentReading = z.strictObject({ applicable: z.boolean(), met: count, total: count });

/** One thing that still stands between the project and its handover. */
export const handoverBlockingSchema = z.strictObject({
  component: z.enum(HANDOVER_METER_COMPONENTS),
  /** An item of the package, an authority requirement, or an attestation the employer owes. */
  kind: z.enum(['closeout_item', 'requirement', 'attestation']),
  /** The record the screen links to; none for an attestation, which is not yet made. */
  recordId: z.uuid().nullable(),
  attestation: z.enum(HANDOVER_ATTESTATION_KINDS).nullable(),
  ref: z.string().nullable(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  state: z.string(),
  /** Whose move it is. */
  heldByRole: z.enum(['provider', 'reviewer', 'employer', 'unassigned']),
  heldBy: company.nullable(),
  dueOn: z.iso.date().nullable(),
});
export type HandoverBlocking = z.infer<typeof handoverBlockingSchema>;

export const handoverMeterSchema = z.strictObject({
  readinessBp: z.int().min(0).max(10_000),
  blockingCount: count,
  waivedUnits: count,
  state: z.enum(HANDOVER_METER_STATES),
  components: z.strictObject({
    authority: componentReading,
    package: componentReading,
    quality: componentReading,
  }),
  warnings: z.array(z.enum(HANDOVER_METER_WARNINGS)),
  blocking: z.array(handoverBlockingSchema),
  truncated: z.boolean(),
});
export type HandoverMeter = z.infer<typeof handoverMeterSchema>;

export const MAX_PACKAGE_ISSUE_RECIPIENTS = 10;
/** The most files one issue carries: what its transmittal sheet can list. */
export const MAX_PACKAGE_ISSUE_FILES = 500;
export const MAX_PACKAGE_ISSUES_LISTED = 100;

export const issueHandoverPackageSchema = z.strictObject({
  recipientParticipantIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_PACKAGE_ISSUE_RECIPIENTS)
    .refine((ids) => new Set(ids).size === ids.length, { error: 'A company is named twice.' }),
});
export type IssueHandoverPackage = z.infer<typeof issueHandoverPackageSchema>;

/** One company's issue of its package. It is never changed; its next one supersedes it. */
export const handoverPackageIssueSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  /** Readable only by the sender and the companies it was addressed to. */
  transmittalId: z.uuid(),
  itemCount: z.int().positive(),
  /** SHA-256 over the sorted lines `item ref:round:file SHA-256`. */
  manifestSha256: z.string(),
  supersedesIssueId: z.uuid().nullable(),
  issuedByOrgId: z.uuid(),
  /** Blank once the company is no longer on the project. */
  issuedByName: z.string(),
  issuedByNameAr: z.string().nullable(),
  issuedAt: z.iso.datetime(),
});
export type HandoverPackageIssue = z.infer<typeof handoverPackageIssueSchema>;

export const handoverPackageIssueListSchema = z.strictObject({
  /** Newest first. */
  data: z.array(handoverPackageIssueSchema),
});
export type HandoverPackageIssueList = z.infer<typeof handoverPackageIssueListSchema>;
