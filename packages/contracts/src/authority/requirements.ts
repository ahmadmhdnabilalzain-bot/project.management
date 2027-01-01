import { z } from 'zod';
import { visibleTextSchema } from '../visible-text.js';

/**
 * The authority register (design `authority-approvals-and-inspections.md` §2.4 and §2.5): what the
 * emirate asks of the project, who obtains each item, the file that answers it and the four stage
 * gates.
 */

export const AUTHORITY_STAGES = ['PD', 'DS', 'BC', 'CN', 'TC', 'CP'] as const;
export const AUTHORITY_GATES = [
  'permit_application',
  'site_start',
  'completion_request',
  'handover',
] as const;
export type AuthorityGate = (typeof AUTHORITY_GATES)[number];
export const AUTHORITY_REQUIREMENT_STATES = [
  'withdrawn',
  'not_applicable',
  'unanswered',
  'waived',
  'reapproval_needed',
  'missing',
  'in_progress',
  'awaiting_acceptance',
  'failed',
  'open_actions',
  'expired',
  'met',
] as const;
export type AuthorityRequirementState = (typeof AUTHORITY_REQUIREMENT_STATES)[number];
export const AUTHORITY_REQUIREMENT_KINDS = [
  'approval',
  'noc',
  'permit',
  'certificate',
  'inspection',
  'record',
] as const;

export const AUTHORITY_LIMITS = { text: 500, reference: 120, requirements: 500 } as const;

const words = visibleTextSchema(AUTHORITY_LIMITS.text);
const day = z.iso.date();
const instant = z.iso.datetime();

export const authorityProfileSchema = z.strictObject({
  jurisdiction: z.discriminatedUnion('level', [
    z.strictObject({ level: z.literal('emirate'), emirate: z.string().min(1).max(40) }),
    z.strictObject({
      level: z.literal('free_zone'),
      emirate: z.string().min(1).max(40),
      code: z.string().min(1).max(40),
    }),
  ]),
  /** The facts the rules ask about. An absent or `null` fact is a question, never a "no". */
  attributes: z.record(
    z.string().max(60),
    z.union([z.string().max(60), z.number(), z.boolean(), z.null()]),
  ),
});
export type AuthorityProfile = z.infer<typeof authorityProfileSchema>;

/**
 * What a save sends. `reason` is needed when the new facts take a required item off a stage gate:
 * without it the save answers `AUTHORITY_REASON_REQUIRED` and names the items.
 */
export const authorityProfileSaveSchema = authorityProfileSchema.extend({
  reason: z.string().trim().min(1).max(500).optional(),
  /** How many days before the end of a visit's period its notice goes out. Default 3. */
  visitNoticeDays: z.number().int().min(1).max(30).optional(),
});
export type AuthorityProfileSave = z.infer<typeof authorityProfileSaveSchema>;

export const authorityProfileViewSchema = z.object({
  profile: authorityProfileSchema.nullable(),
  /** The version to send in `If-Match`; `0` when nothing is set yet, and then none is sent. */
  rowVersion: z.number().int(),
  visitNoticeDays: z.number().int(),
});
export type AuthorityProfileView = z.infer<typeof authorityProfileViewSchema>;

export const authorityRefreshResultSchema = z.object({
  inserted: z.number().int(),
  updated: z.number().int(),
  withdrawn: z.number().int(),
  flagged: z.number().int(),
  reinstated: z.number().int(),
  /** Zero means no rule pack covers the jurisdiction. */
  rulesInForce: z.number().int(),
  withdrawalSkipped: z.boolean(),
});
export type AuthorityRefreshResult = z.infer<typeof authorityRefreshResultSchema>;

export const authorityDocumentSchema = z.object({
  id: z.uuid(),
  referenceNo: z.string(),
  issueDate: day,
  expiryDate: day.nullable(),
  noExpiryReason: z.string().nullable(),
  uploadedByOrgId: z.uuid(),
  attachmentId: z.uuid(),
  status: z.enum(['current', 'superseded']),
  /** The scan of its file. A `refused` file is infected or rejected and proves nothing. */
  fileState: z.enum(['checking', 'clean', 'refused']),
  supersedesDocumentId: z.uuid().nullable(),
  correctionReason: z.string().nullable(),
  acceptedAt: instant.nullable(),
  createdAt: instant,
});
export type AuthorityDocument = z.infer<typeof authorityDocumentSchema>;

export const authorityRequirementSchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  requirementKey: z.string(),
  title: z.object({ en: z.string(), ar: z.string().nullable() }),
  authorityKey: z.string(),
  kind: z.enum(AUTHORITY_REQUIREMENT_KINDS),
  evidenceKind: z.enum(['document', 'permit', 'inspection', 'soil_investigation']),
  stage: z.enum(AUTHORITY_STAGES),
  gate: z.enum(AUTHORITY_GATES).nullable(),
  ruleStatus: z.enum(['required', 'conditional', 'informational']),
  state: z.enum(AUTHORITY_REQUIREMENT_STATES),
  applicability: z.enum(['applies', 'not_applicable', 'unanswered']),
  applicabilityReason: z.string().nullable(),
  obtainedByPartyType: z.string(),
  obtainedByOrgId: z.uuid().nullable(),
  obtainedByOrgName: z.string().nullable(),
  /** A person decided and is waiting for the developer's answer. */
  waiverPending: z.boolean(),
  waiverReason: z.string().nullable(),
  /** The step to decide the waiver on, for whoever may decide it. */
  waiverStep: z.object({ stepId: z.uuid(), rowVersion: z.number().int() }).nullable(),
  referenceRequired: z.boolean(),
  needsAcceptance: z.boolean(),
  validityMonths: z.number().int().nullable(),
  dependsOn: z.array(z.string()),
  /** The source the rule cites. `verified: false` is shown as not verified, never as a fact. */
  source: z.object({ title: z.string(), link: z.string(), verified: z.boolean() }).nullable(),
  /** The one filed last: what is accepted, and what a correction corrects. */
  currentDocument: authorityDocumentSchema.nullable(),
  /** The one that counts: an earlier one stays until the newest is scanned and accepted. */
  documentInForce: authorityDocumentSchema.nullable(),
  /** What the caller may do on this row, so the screen offers nothing it would refuse. */
  may: z.object({
    upload: z.boolean(),
    accept: z.boolean(),
    answerApplicability: z.boolean(),
    assignObtainer: z.boolean(),
    requestWaiver: z.boolean(),
  }),
  rowVersion: z.number().int(),
});
export type AuthorityRequirement = z.infer<typeof authorityRequirementSchema>;

export const authorityRequirementListSchema = z.object({
  items: z.array(authorityRequirementSchema),
  /** The caller may set the project's facts and derive the list. */
  mayRefresh: z.boolean(),
});
export type AuthorityRequirementList = z.infer<typeof authorityRequirementListSchema>;

export const listAuthorityRequirementsQuerySchema = z.strictObject({
  stage: z.enum(AUTHORITY_STAGES).optional(),
  gate: z.enum(AUTHORITY_GATES).optional(),
  state: z.enum(AUTHORITY_REQUIREMENT_STATES).optional(),
  obtainedByOrgId: z.uuid().optional(),
  kind: z.enum(AUTHORITY_REQUIREMENT_KINDS).optional(),
});
export type ListAuthorityRequirementsQuery = z.infer<typeof listAuthorityRequirementsQuerySchema>;

/**
 * One change to a requirement (design §6.2): either who obtains it, or whether it applies to this
 * project. Each needs its reason, except "it applies".
 */
export const authorityRequirementPatchSchema = z.union([
  z.strictObject({ obtainedByOrgId: z.uuid(), obtainedByReason: words }),
  z.strictObject({ applicability: z.literal('applies'), applicabilityReason: words.optional() }),
  z.strictObject({ applicability: z.literal('not_applicable'), applicabilityReason: words }),
]);
export type AuthorityRequirementPatch = z.infer<typeof authorityRequirementPatchSchema>;

export const authorityWaiverRequestSchema = z.strictObject({ reason: words });
export type AuthorityWaiverRequest = z.infer<typeof authorityWaiverRequestSchema>;

export const authorityDocumentRequestSchema = z
  .strictObject({
    referenceNo: visibleTextSchema(AUTHORITY_LIMITS.reference),
    issueDate: day,
    expiryDate: day.optional(),
    noExpiryReason: words.optional(),
    /** Needed to file a reference this item already carries. */
    correctionReason: words.optional(),
    attachmentId: z.uuid(),
  })
  .refine((body) => (body.expiryDate === undefined) !== (body.noExpiryReason === undefined), {
    path: ['noExpiryReason'],
    error: 'Give an expiry date or the reason there is none, and only one of them.',
  });
export type AuthorityDocumentRequest = z.infer<typeof authorityDocumentRequestSchema>;

export const authorityGateSchema = z.object({
  gate: z.enum(AUTHORITY_GATES),
  state: z.enum(['open', 'blocked']),
  coverage: z.enum(['verified', 'partial', 'none']),
  counts: z.object({
    missing: z.number().int(),
    expired: z.number().int(),
    openActions: z.number().int(),
    unanswered: z.number().int(),
    unassigned: z.number().int(),
    waived: z.number().int(),
  }),
  items: z.array(
    z.object({
      requirementId: z.uuid(),
      requirementKey: z.string(),
      title: z.object({ en: z.string(), ar: z.string().nullable() }),
      state: z.enum(AUTHORITY_REQUIREMENT_STATES),
      informational: z.boolean(),
      obtainedByOrgId: z.uuid().nullable(),
    }),
  ),
});
export type AuthorityGateResult = z.infer<typeof authorityGateSchema>;

export const authorityGateListSchema = z.object({ items: z.array(authorityGateSchema) });
export type AuthorityGateList = z.infer<typeof authorityGateListSchema>;
