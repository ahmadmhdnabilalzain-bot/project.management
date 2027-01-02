import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';

/**
 * Milestones, the countdown to handover and the delay alerts (design `live-progress-report.md`
 * §4). Dates, days and responsible companies only: no amount of money is ever part of them.
 */

/** One list holds them all, so a project may not have more. */
export const MAX_MILESTONES = 200;
const MAX_ACTIVITIES = 200;

export const MILESTONE_KINDS = ['contractual', 'payment', 'stage', 'handover'] as const;
export const MILESTONE_STAGES = [
  'mobilisation',
  'construction',
  'testing_commissioning',
  'authority_completion',
  'handover',
] as const;

const day = z.iso.date();
const rowVersion = z.number().int().min(1);

export const milestoneSchema = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  kind: z.enum(MILESTONE_KINDS),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  stage: z.enum(MILESTONE_STAGES).nullable(),
  plannedDate: day,
  /** Worked out from the linked activities where there are any, else the one typed in. */
  forecastDate: day.nullable(),
  forecastSource: z.enum(['activities', 'manual']).nullable(),
  certifiedDate: day.nullable(),
  status: z.enum(['upcoming', 'overdue', 'certified']),
  activityIds: z.array(z.uuid()),
  rowVersion,
});
export type Milestone = z.infer<typeof milestoneSchema>;

export const handoverCountdownSchema = z.strictObject({
  milestoneId: z.uuid(),
  plannedDate: day,
  forecastDate: day.nullable(),
  /** Negative once overdue; both are null when the handover is certified. */
  calendarDays: z.number().int().nullable(),
  workingDays: z.number().int().nullable(),
  certifiedDate: day.nullable(),
});
export type HandoverCountdown = z.infer<typeof handoverCountdownSchema>;

export const milestoneListSchema = z.strictObject({
  today: day,
  /** Null: no handover milestone yet, so "date not set". */
  handover: handoverCountdownSchema.nullable(),
  data: z.array(milestoneSchema).max(MAX_MILESTONES),
});
export type MilestoneList = z.infer<typeof milestoneListSchema>;

const code = moneyFreeText(
  z
    .string()
    .max(32)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'INVALID_FORMAT'),
);
const name = moneyFreeText(z.string().trim().min(1).max(200));
const activityIds = z.array(z.uuid()).max(MAX_ACTIVITIES);
const date = day.refine((value) => value >= '2000-01-01' && value <= '2099-12-31', 'OUT_OF_RANGE');

const editable = {
  nameEn: name,
  nameAr: name.nullable(),
  stage: z.enum(MILESTONE_STAGES).nullable(),
  plannedDate: date,
  forecastDate: date.nullable(),
  activityIds,
};

export const createMilestoneSchema = z.strictObject({
  code,
  kind: z.enum(MILESTONE_KINDS),
  ...editable,
  nameAr: editable.nameAr.default(null),
  stage: editable.stage.default(null),
  forecastDate: editable.forecastDate.default(null),
  activityIds: activityIds.default([]),
});
export type CreateMilestone = z.infer<typeof createMilestoneSchema>;

export const updateMilestoneSchema = z.strictObject(editable).partial();
export type UpdateMilestone = z.infer<typeof updateMilestoneSchema>;

export const certifyMilestoneSchema = z.strictObject({ certifiedDate: date });
export type CertifyMilestone = z.infer<typeof certifyMilestoneSchema>;

export const ALERT_RULE_KEYS = [
  'activity.start_late',
  'activity.finish_late',
  'activity.float_consumed',
  'milestone.at_risk',
  'milestone.missed',
  'project.behind',
] as const;

export const progressAlertSchema = z.strictObject({
  id: z.uuid(),
  ruleKey: z.enum(ALERT_RULE_KEYS),
  severity: z.enum(['watch', 'at_risk', 'missed']),
  subjectType: z.enum(['leaf', 'milestone', 'project']),
  subjectId: z.uuid(),
  /** The code and name of the activity or milestone; null for the project. */
  subjectCode: z.string().nullable(),
  subjectName: z.string().nullable(),
  /** Null where the record has no Arabic name of its own, and for the project. */
  subjectNameAr: z.string().nullable(),
  responsibleOrgId: z.uuid().nullable(),
  responsibleOrgName: z.string().nullable(),
  raisedAt: z.iso.datetime(),
  facts: z.strictObject({
    plannedDate: day.optional(),
    forecastDate: day.optional(),
    workingDaysLate: z.number().int().optional(),
  }),
});
export type ProgressAlert = z.infer<typeof progressAlertSchema>;

export const progressAlertListSchema = z.strictObject({
  data: z.array(progressAlertSchema),
  /** True when there are more open alerts than one answer holds. */
  truncated: z.boolean(),
});
export type ProgressAlertList = z.infer<typeof progressAlertListSchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  400: problem('Bad query.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not see this.'),
  404: problem('The project does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body or header.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the milestone does not exist for the caller.'),
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};
const versioned = { ...writeProblems, 428: problem('`If-Match` is missing.') };

const BASE = '/v1/projects/{projectId}/milestones';
const tags = ['progress'];

export const listMilestonesRoute = defineRoute({
  operationId: 'listMilestones',
  method: 'get',
  path: BASE,
  summary: 'Every milestone of the project and the countdown to handover',
  tags,
  responses: {
    200: { description: 'The milestones by planned date.', schema: milestoneListSchema },
    ...readProblems,
  },
});

export const createMilestoneRoute = defineRoute({
  operationId: 'createMilestone',
  method: 'post',
  path: BASE,
  summary: 'Add a milestone',
  tags,
  responses: { 201: { description: 'The milestone.', schema: milestoneSchema }, ...writeProblems },
});

export const updateMilestoneRoute = defineRoute({
  operationId: 'updateMilestone',
  method: 'patch',
  path: `${BASE}/{milestoneId}`,
  summary: 'Change a milestone that is not certified (`If-Match`)',
  tags,
  responses: { 200: { description: 'The milestone.', schema: milestoneSchema }, ...versioned },
});

export const certifyMilestoneRoute = defineRoute({
  operationId: 'certifyMilestone',
  method: 'post',
  path: `${BASE}/{milestoneId}/certify`,
  summary: 'Certify that a milestone was reached (`If-Match`)',
  tags,
  responses: { 200: { description: 'The milestone.', schema: milestoneSchema }, ...versioned },
});

export const listProgressAlertsRoute = defineRoute({
  operationId: 'listProgressAlerts',
  method: 'get',
  path: '/v1/projects/{projectId}/progress/alerts',
  summary: 'The open delay alerts the caller may see, worst first',
  tags,
  responses: {
    200: { description: 'The alerts.', schema: progressAlertListSchema },
    ...readProblems,
  },
});
