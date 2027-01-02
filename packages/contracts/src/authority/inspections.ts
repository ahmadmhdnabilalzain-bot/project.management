import { z } from 'zod';
import { DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT } from '../blockers/routes.js';
import { LIST_CURSOR_MAX } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';

/**
 * Authority inspection visits (design `authority-approvals-and-inspections.md` §2.6): the visit,
 * who attended, the authority's comments as actions and the re-inspection that follows.
 */

export const AUTHORITY_VISIT_KINDS = [
  'municipality',
  'civil_defence',
  'hse_authority',
  'utility',
  'survey',
  'other',
] as const;
export const AUTHORITY_VISIT_STATUSES = [
  'requested',
  'scheduled',
  'held',
  'result_recorded',
  'cancelled',
] as const;
export type AuthorityVisitStatus = (typeof AUTHORITY_VISIT_STATUSES)[number];
export const AUTHORITY_VISIT_RESULTS = [
  'passed',
  'passed_with_comments',
  'failed',
  'violation_recorded',
  'not_held',
] as const;
export type AuthorityVisitResult = (typeof AUTHORITY_VISIT_RESULTS)[number];
export const AUTHORITY_ATTENDEE_SIDES = ['contractor', 'consultant', 'authority', 'other'] as const;
export const AUTHORITY_ACTION_SEVERITIES = ['minor', 'major', 'critical'] as const;
export const AUTHORITY_ACTION_STATUSES = ['open', 'done', 'closed'] as const;

export const AUTHORITY_VISIT_LIMITS = {
  text: 2000,
  reason: 500,
  label: 120,
  reference: 120,
  actions: 50,
} as const;

const uuid = z.uuid();
const day = z.iso.date();
const instant = z.iso.datetime();
const reason = visibleTextSchema(AUTHORITY_VISIT_LIMITS.reason);
const slug = z
  .string()
  .max(60)
  .regex(/^[a-z][a-z0-9_]*$/, 'Lower-case letters, digits and underscores.');

/** As the rule packs write an authority: `demo.municipality`. */
const authorityKey = z
  .string()
  .max(60)
  .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/, 'A key of a rule pack.');

/** When a visit is booked: the exact time, or the period the authority gave (L-061). */
const slot = {
  scheduledStart: instant.optional(),
  scheduledEnd: instant.optional(),
  windowStart: day.optional(),
  windowEnd: day.optional(),
};
interface Slot {
  scheduledStart?: string | undefined;
  scheduledEnd?: string | undefined;
  windowStart?: string | undefined;
  windowEnd?: string | undefined;
}
const inOrder = (value: Slot) =>
  value.scheduledEnd === undefined ||
  (value.scheduledStart !== undefined &&
    Date.parse(value.scheduledEnd) >= Date.parse(value.scheduledStart));
const ORDER_ERROR = { error: 'The visit ends after it starts.', path: ['scheduledEnd'] };
const wholeWindow = (value: Slot) =>
  (value.windowStart === undefined) === (value.windowEnd === undefined) &&
  (value.windowStart === undefined || (value.windowEnd ?? '') >= value.windowStart);
const WINDOW_ERROR = { error: 'A period has a first day and a last one.', path: ['windowEnd'] };

export const authorityVisitCreateSchema = z
  .strictObject({
    authorityKey,
    authorityKind: z.enum(AUTHORITY_VISIT_KINDS),
    inspectionType: slug,
    inspectionTypeNote: visibleTextSchema(AUTHORITY_VISIT_LIMITS.label).optional(),
    locationNodeId: uuid,
    requirementId: uuid.optional(),
    /** An unannounced visit is recorded with the time it happened, and starts as scheduled. */
    initiator: z.enum(['requested', 'unannounced']).default('requested'),
    ...slot,
  })
  .refine(inOrder, ORDER_ERROR)
  .refine(wholeWindow, WINDOW_ERROR)
  .refine((visit) => visit.inspectionType !== 'other' || visit.inspectionTypeNote !== undefined, {
    error: 'Say what kind of visit it is.',
    path: ['inspectionTypeNote'],
  })
  .refine((visit) => visit.initiator !== 'unannounced' || visit.scheduledStart !== undefined, {
    error: 'Say when the visit happened.',
    path: ['scheduledStart'],
  });
export type AuthorityVisitCreate = z.infer<typeof authorityVisitCreateSchema>;

export const authorityVisitScheduleSchema = z
  .strictObject(slot)
  .refine(inOrder, ORDER_ERROR)
  .refine(wholeWindow, WINDOW_ERROR)
  .refine((visit) => visit.scheduledStart !== undefined || visit.windowStart !== undefined, {
    error: 'Give the time of the visit, or the period the authority gave.',
    path: ['scheduledStart'],
  });
export type AuthorityVisitSchedule = z.infer<typeof authorityVisitScheduleSchema>;

export const authorityVisitCancelSchema = z.strictObject({ reason });
export type AuthorityVisitCancel = z.infer<typeof authorityVisitCancelSchema>;

export const authorityActionReopenSchema = z.strictObject({ reason });
export type AuthorityActionReopen = z.infer<typeof authorityActionReopenSchema>;

export const authorityActionInputSchema = z.strictObject({
  text: visibleTextSchema(AUTHORITY_VISIT_LIMITS.text),
  language: z.enum(['en', 'ar']),
  severity: z.enum(AUTHORITY_ACTION_SEVERITIES),
  assignedOrgId: uuid,
  assignedUserId: uuid.optional(),
  dueOn: day,
});
export type AuthorityActionInput = z.infer<typeof authorityActionInputSchema>;

export const authorityVisitResultSchema = z.strictObject({
  result: z.enum(AUTHORITY_VISIT_RESULTS),
  /** Why the visit did not happen. */
  reason: reason.optional(),
  authorityReference: visibleTextSchema(AUTHORITY_VISIT_LIMITS.reference).optional(),
  /** The authority's report, filed on the visit. Required unless it was not held. */
  reportAttachmentId: uuid.optional(),
  actions: z.array(authorityActionInputSchema).max(AUTHORITY_VISIT_LIMITS.actions).default([]),
});
export type AuthorityVisitResultRequest = z.infer<typeof authorityVisitResultSchema>;

export const authorityAttendeeInputSchema = z
  .strictObject({
    side: z.enum(AUTHORITY_ATTENDEE_SIDES),
    orgId: uuid.optional(),
    userId: uuid.optional(),
    roleLabel: visibleTextSchema(AUTHORITY_VISIT_LIMITS.label).optional(),
    attended: z.boolean().optional(),
  })
  .refine((one) => one.orgId !== undefined || one.roleLabel !== undefined, {
    error: 'Name the company or the role.',
    path: ['roleLabel'],
  })
  .refine((one) => one.userId === undefined || one.orgId !== undefined, {
    error: 'Name the company of the person.',
    path: ['orgId'],
  })
  // The report is the record of who came for the authority: no person of theirs is kept.
  .refine((one) => one.side !== 'authority' || one.userId === undefined, {
    error: 'No person of an authority is named.',
    path: ['userId'],
  });
export type AuthorityAttendeeInput = z.infer<typeof authorityAttendeeInputSchema>;

export const authorityAttendeeSchema = z.object({
  id: uuid,
  side: z.enum(AUTHORITY_ATTENDEE_SIDES),
  orgId: uuid.nullable(),
  userId: uuid.nullable(),
  roleLabel: z.string().nullable(),
  attended: z.boolean().nullable(),
});

export const authorityActionSchema = z.object({
  id: uuid,
  inspectionId: uuid,
  text: z.string(),
  language: z.enum(['en', 'ar']),
  severity: z.enum(AUTHORITY_ACTION_SEVERITIES),
  assignedOrgId: uuid,
  assignedUserId: uuid.nullable(),
  dueOn: day,
  status: z.enum(AUTHORITY_ACTION_STATUSES),
  overdue: z.boolean(),
  doneAt: instant.nullable(),
  closedAt: instant.nullable(),
  rowVersion: z.number().int(),
  may: z.object({ done: z.boolean(), close: z.boolean(), reopen: z.boolean() }),
});
export type AuthorityAction = z.infer<typeof authorityActionSchema>;

export const authorityVisitSchema = z.object({
  id: uuid,
  ref: z.string(),
  authorityKey: z.string(),
  authorityKind: z.enum(AUTHORITY_VISIT_KINDS),
  inspectionType: z.string(),
  inspectionTypeNote: z.string().nullable(),
  initiator: z.enum(['requested', 'unannounced']),
  status: z.enum(AUTHORITY_VISIT_STATUSES),
  result: z.enum(AUTHORITY_VISIT_RESULTS).nullable(),
  resultReason: z.string().nullable(),
  resultRecordedAt: instant.nullable(),
  authorityReference: z.string().nullable(),
  reportAttachmentId: uuid.nullable(),
  scheduledStart: instant.nullable(),
  scheduledEnd: instant.nullable(),
  windowStart: day.nullable(),
  windowEnd: day.nullable(),
  /** The visit was held and the authority's report is still missing (AC-AA-45). */
  reportOverdue: z.boolean(),
  hostOrgId: uuid,
  locationNodeId: uuid,
  requirementId: uuid.nullable(),
  originalInspectionId: uuid.nullable(),
  chainRootId: uuid,
  attemptNo: z.number().int(),
  cancelReason: z.string().nullable(),
  openActionCount: z.number().int(),
  rowVersion: z.number().int(),
  may: z.object({
    schedule: z.boolean(),
    markHeld: z.boolean(),
    recordResult: z.boolean(),
    cancel: z.boolean(),
    reinspect: z.boolean(),
    addAttendee: z.boolean(),
  }),
});
export type AuthorityVisit = z.infer<typeof authorityVisitSchema>;

export const authorityVisitTakeOverSchema = z.strictObject({ orgId: uuid });
export type AuthorityVisitTakeOver = z.infer<typeof authorityVisitTakeOverSchema>;

export const authorityVisitDetailSchema = authorityVisitSchema.extend({
  /** The companies this caller may hand the chain to, once its host left the project. */
  takeOverOrgIds: z.array(uuid),
  attendees: z.array(authorityAttendeeSchema),
  actions: z.array(authorityActionSchema),
});
export type AuthorityVisitDetail = z.infer<typeof authorityVisitDetailSchema>;

export const authorityVisitListSchema = z.object({
  items: z.array(authorityVisitSchema),
  /** May this caller request a visit. */
  mayCreate: z.boolean(),
  /** Give it back as `cursor` for the older visits; `null` on the last page. */
  nextCursor: z.string().nullable(),
});
export type AuthorityVisitList = z.infer<typeof authorityVisitListSchema>;

export const listAuthorityVisitsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  status: z.enum(AUTHORITY_VISIT_STATUSES).optional(),
  authorityKey: authorityKey.optional(),
  inspectionType: slug.optional(),
  reportOverdue: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  /** Days of the scheduled start, UAE time. */
  from: day.optional(),
  to: day.optional(),
  locationNodeId: uuid.optional(),
  requirementId: uuid.optional(),
  hasOpenActions: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
export type ListAuthorityVisitsQuery = z.infer<typeof listAuthorityVisitsQuerySchema>;
