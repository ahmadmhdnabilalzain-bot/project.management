/**
 * The weekly plan: what each company commits to do in a week, what it did, and the percent plan
 * complete (design programme.md §6, U-54).
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/index.js';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/** Commitments one week may hold. */
export const COMMITMENTS_PER_WEEK = 500;

const civilDate = z.iso.date();

/** A day whose week a plan may be kept for; outside it a week would end past the last date. */
const weekDay = civilDate.refine((day) => day >= '2000-01-01' && day <= '2100-12-31', {
  error: 'Choose a week between 2000 and 2100.',
});

export const weeklyPlanQuerySchema = z.strictObject({
  /** Any day of the wanted week; today's week without one. */
  week: weekDay.optional(),
});
export type WeeklyPlanQuery = z.infer<typeof weeklyPlanQuerySchema>;

export const commitActivitySchema = z.strictObject({
  week: weekDay,
  activityId: z.uuid(),
  companyOrgId: z.uuid(),
  note: moneyFreeText(z.string().trim().min(1).max(200)).optional(),
});
export type CommitActivity = z.infer<typeof commitActivitySchema>;

export const commitmentResultSchema = z
  .strictObject({
    isDone: z.boolean(),
    reason: moneyFreeText(z.string().trim().min(1).max(200)).optional(),
  })
  .refine(({ isDone, reason }) => isDone === (reason === undefined), {
    path: ['reason'],
    error: 'Say why when it was not done, and only then.',
  });
export type CommitmentResult = z.infer<typeof commitmentResultSchema>;

const company = { orgId: z.uuid(), nameEn: z.string(), nameAr: z.string().nullable() };

const score = {
  committed: z.int().min(0),
  done: z.int().min(0),
  /** Done over committed, rounded down; null when nothing was committed. */
  percent: z.int().min(0).max(100).nullable(),
};

export const commitmentSchema = z.object({
  id: z.uuid(),
  activityId: z.uuid(),
  /** As the activity was named when it was committed. */
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  company: z.object(company),
  note: z.string().nullable(),
  /** Null while nobody has said. */
  isDone: z.boolean().nullable(),
  reason: z.string().nullable(),
  /** The caller's company may remove it, while its week is open and nobody has answered. */
  isRemovable: z.boolean(),
});
export type Commitment = z.infer<typeof commitmentSchema>;

export const weeklyPlanSchema = z.object({
  /** A Monday, and the Sunday after it. */
  weekStart: civilDate,
  weekEnd: civilDate,
  /** The week has not ended: commitments may still be added and removed. */
  isOpenForCommitments: z.boolean(),
  /** The week has started and ended no more than 14 days ago: what was done may be recorded. */
  isOpenForResults: z.boolean(),
  commitments: z.array(commitmentSchema),
  total: z.object(score),
  companies: z.array(z.object({ ...company, ...score })),
  /** The companies one may commit for. */
  contractors: z.array(z.object(company)),
});
export type WeeklyPlan = z.infer<typeof weeklyPlanSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const writeProblems = {
  400: problem('Bad body or `Idempotency-Key`.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project, its programme or the commitment does not exist for the caller.'),
  409: problem('The same `Idempotency-Key` is still in progress.'),
  422: problem('A rule refused it; see `code`. Nothing was saved.'),
};

const PROGRAMME = '/v1/projects/{projectId}/programme';

export const getWeeklyPlanRoute = defineRoute({
  operationId: 'getProgrammeWeeklyPlan',
  method: 'get',
  path: `${PROGRAMME}/weekly-plan`,
  summary: 'The commitments of a week and the percent plan complete',
  tags: ['programme'],
  request: { query: weeklyPlanQuerySchema },
  responses: {
    200: { description: 'The weekly plan.', schema: weeklyPlanSchema },
    400: problem('`week` is not a date.'),
    401: problem('Authentication required.'),
    403: problem('The caller may not see this.'),
    404: problem('The project, or its programme, does not exist for the caller.'),
  },
});

export const commitActivityRoute = defineRoute({
  operationId: 'commitProgrammeActivity',
  method: 'post',
  path: `${PROGRAMME}/commitments`,
  summary: 'Commit a company to an activity in a week (`Idempotency-Key`)',
  tags: ['programme'],
  responses: {
    201: { description: 'Committed.', schema: commitmentSchema },
    ...writeProblems,
  },
});

export const recordCommitmentResultRoute = defineRoute({
  operationId: 'recordProgrammeCommitmentResult',
  method: 'post',
  path: `${PROGRAMME}/commitments/{commitmentId}/result`,
  summary: 'Record whether a commitment was kept (`Idempotency-Key`)',
  tags: ['programme'],
  responses: {
    200: { description: 'Recorded.', schema: commitmentSchema },
    ...writeProblems,
  },
});

export const removeCommitmentRoute = defineRoute({
  operationId: 'removeProgrammeCommitment',
  method: 'delete',
  path: `${PROGRAMME}/commitments/{commitmentId}`,
  summary: 'Take back a commitment that nobody has answered yet',
  tags: ['programme'],
  responses: {
    200: { description: 'Removed.', schema: z.object({ id: z.uuid() }) },
    ...writeProblems,
  },
});
