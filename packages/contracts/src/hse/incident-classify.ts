/**
 * Classifying an incident and telling the authority about it (design `04-hse-incidents.md` §2 and
 * §4). A deadline is a computed fact with its source and its mark; nothing says "late".
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { emirateSchema } from '../tenancy/index.js';
import { visibleTextSchema } from '../visible-text.js';
import { incidentDetailSchema } from './incidents.js';
import { INCIDENT_CLASSES, INJURY_CLASSES, OCCURRENCE_TYPES } from './incident-values.js';

export const NOTICE_STATUSES = ['pending', 'sent', 'not_required', 'superseded'] as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[number];
export const NOTICE_METHODS = [
  'phone',
  'website',
  'app',
  'service_centre',
  'email',
  'form',
  'in_person',
] as const;
export const NOTICE_DISPLAY_STATES = [
  'call_now',
  'upcoming',
  'due_soon',
  'computed_deadline_passed',
  'sent',
  'not_required',
  'superseded',
] as const;
export type NoticeDisplayState = (typeof NOTICE_DISPLAY_STATES)[number];
export const NOTICE_LIMITS = { reference: 100, reason: 500 } as const;

const instant = z.iso.datetime();
const lostDays = z.number().int().min(0).max(32_000);

export const classifyIncidentSchema = z.strictObject({
  class: z.enum(INCIDENT_CLASSES),
  /** Every case of the incident, once. */
  cases: z.array(
    z.strictObject({ caseId: z.uuid(), injuryClass: z.enum(INJURY_CLASSES), lostDays }),
  ),
  occurrenceType: z.enum(OCCURRENCE_TYPES).optional(),
  /** Where the site is: it picks the authorities and their time limits. */
  emirate: emirateSchema,
  /** The authority below the emirate that permits the plot, such as `dda`. */
  authorityArea: z
    .string()
    .regex(/^[a-z][a-z_]{1,40}$/u)
    .optional(),
  /** Needed when a class changes. */
  reason: visibleTextSchema(NOTICE_LIMITS.reason).optional(),
});
export type ClassifyIncident = z.infer<typeof classifyIncidentSchema>;

export const incidentNoticeSchema = z.object({
  id: z.uuid(),
  ruleKey: z.string(),
  /** 0 is the call to make at once; 1 and up are the written times of the rule. */
  step: z.number().int(),
  sourceTitle: z.string(),
  sourceUrl: z.string(),
  /** How far the limit is proven. No value means a professional confirmed it. */
  mark: z.enum(['official_source_named', 'unverified']),
  recipients: z.array(z.string()),
  dueAt: instant.nullable(),
  /** False when the working days of the authority are not confirmed. */
  calendarConfirmed: z.boolean(),
  status: z.enum(NOTICE_STATUSES),
  displayState: z.enum(NOTICE_DISPLAY_STATES),
  sentAt: instant.nullable(),
  /** To the reporting company's notifiers only. */
  method: z.enum(NOTICE_METHODS).nullable(),
  referenceNo: z.string().nullable(),
  notRequiredReason: z.string().nullable(),
  rowVersion: z.number().int(),
});
export type IncidentNotice = z.infer<typeof incidentNoticeSchema>;

export const incidentNoticeListSchema = z.object({
  /** `false` until somebody classified the incident, or when no rule is loaded. */
  rulesLoaded: z.boolean(),
  items: z.array(incidentNoticeSchema),
});
export type IncidentNoticeList = z.infer<typeof incidentNoticeListSchema>;

export const recordNoticeSentSchema = z.strictObject({
  sentAt: instant,
  method: z.enum(NOTICE_METHODS),
  referenceNo: visibleTextSchema(NOTICE_LIMITS.reference).optional(),
});
export type RecordNoticeSent = z.infer<typeof recordNoticeSentSchema>;

export const noticeNotRequiredSchema = z.strictObject({
  reason: visibleTextSchema(NOTICE_LIMITS.reason),
});
export type NoticeNotRequired = z.infer<typeof noticeNotRequiredSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const BASE = '/v1/projects/{projectId}/incidents/{incidentId}';
const tags = ['hse'];
const failures = {
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: problem('Missing, or not one the caller may see'),
};
const changeFailures = {
  ...failures,
  409: problem('The stage does not allow it, or the version is stale; see `code`'),
  422: problem('A reference or a text is not accepted; see `code`'),
  428: problem('`If-Match` is missing'),
};

export const classifyIncidentRoute = defineRoute({
  operationId: 'classifyIncident',
  method: 'put',
  path: `${BASE}/classification`,
  summary: 'Classify or reclassify, and compute the authority notices. Needs `If-Match`.',
  tags,
  responses: {
    200: { description: 'The incident', schema: incidentDetailSchema },
    ...changeFailures,
  },
});

export const listIncidentNoticesRoute = defineRoute({
  operationId: 'listIncidentNotices',
  method: 'get',
  path: `${BASE}/notices`,
  summary: 'Whether the authorities were told, and by when each limit computes.',
  tags,
  responses: { 200: { description: 'The notices', schema: incidentNoticeListSchema }, ...failures },
});

export const recordNoticeSentRoute = defineRoute({
  operationId: 'recordIncidentNoticeSent',
  method: 'put',
  path: `${BASE}/notices/{noticeId}/sent`,
  summary: 'Record that a person told the authority. Needs `If-Match` of the notice.',
  tags,
  responses: {
    200: { description: 'The notices', schema: incidentNoticeListSchema },
    ...changeFailures,
  },
});

export const noticeNotRequiredRoute = defineRoute({
  operationId: 'markIncidentNoticeNotRequired',
  method: 'put',
  path: `${BASE}/notices/{noticeId}/not-required`,
  summary: 'Record a judgement that a notice is not needed. Needs `If-Match` of the notice.',
  tags,
  responses: {
    200: { description: 'The notices', schema: incidentNoticeListSchema },
    ...changeFailures,
  },
});

export const INCIDENT_CLASSIFY_ROUTES = [
  classifyIncidentRoute,
  listIncidentNoticesRoute,
  recordNoticeSentRoute,
  noticeNotRequiredRoute,
] as const;
