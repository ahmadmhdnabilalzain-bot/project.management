/**
 * Man-hours and the safety figures computed from them (design `04-hse-incidents.md` §3.10, §6).
 * Figures hold counts and rates: no name, no medical value and no amount.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';

export const MAN_HOURS_LIMITS = { hours: 10_000_000, headcount: 100_000, note: 500 } as const;
export const STATISTICS_MAX_MONTHS = 36;

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const figureFields = {
  hoursWorked: z.number().min(0).max(MAN_HOURS_LIMITS.hours).multipleOf(0.1),
  headcountAverage: z.number().min(0).max(MAN_HOURS_LIMITS.headcount).multipleOf(0.1).nullable(),
  /** Where the hours come from. */
  sourceNote: visibleTextSchema(MAN_HOURS_LIMITS.note),
};

export const addManHoursSchema = z.strictObject({
  organisationId: z.uuid(),
  month,
  ...figureFields,
});
export type AddManHours = z.infer<typeof addManHoursSchema>;
export const correctManHoursSchema = z.strictObject(figureFields);
export type CorrectManHours = z.infer<typeof correctManHoursSchema>;

export const manHoursSchema = z.strictObject({
  id: z.uuid(),
  organisationId: z.uuid(),
  month,
  ...figureFields,
  status: z.enum(['provisional', 'confirmed']),
  rowVersion: z.int().positive(),
});
export type ManHours = z.infer<typeof manHoursSchema>;
export const manHoursListSchema = z.strictObject({ items: z.array(manHoursSchema) });
export type ManHoursList = z.infer<typeof manHoursListSchema>;

export const periodQuerySchema = z.strictObject({
  from: month.optional(),
  to: month.optional(),
});
export type PeriodQuery = z.infer<typeof periodQuerySchema>;

const figuresSchema = z.strictObject({
  /**
   * `null` where a month of the period has no entry: no rate is shown then. For the project, also
   * where a company with a workforce or a case has no confirmed hours in a month.
   */
  hoursWorked: z.number().nullable(),
  lostTimeCases: z.int(),
  recordableCases: z.int(),
  nearMisses: z.int(),
  ltifr: z.number().nullable(),
  trir: z.number().nullable(),
  /** A month without an entry, an unconfirmed entry or an open incident. */
  provisional: z.boolean(),
});
export type SafetyFigures = z.infer<typeof figuresSchema>;

export const safetyStatisticsSchema = z.strictObject({
  from: month,
  to: month,
  definitionVersion: z.int(),
  normaliser: z.strictObject({ ltifr: z.int(), trir: z.int() }),
  ltiMinDaysAway: z.int(),
  /**
   * `null` to a company that reads only itself, where the total would let it work out another
   * company's figures.
   */
  project: figuresSchema.nullable(),
  /** The companies this caller may see one by one. */
  organisations: z.array(figuresSchema.extend({ organisationId: z.uuid() })),
  lastLostTime: z.strictObject({
    /** `null` where no lost-time incident is recorded. */
    on: z.iso.date().nullable(),
    daysSince: z.int().nullable(),
  }),
});
export type SafetyStatistics = z.infer<typeof safetyStatisticsSchema>;

const BASE = '/v1/projects/{projectId}';
const tags = ['hse'];
const problem = (description: string) => ({
  description,
  contentType: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});
const failures = {
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: problem('Missing, or not one the caller may see'),
};
const changeFailures = {
  ...failures,
  409: problem('The month already has an entry, or the version is stale; see `code`'),
  422: problem('A company, a month or a text does not allow it; see `code`'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const listManHoursRoute = defineRoute({
  operationId: 'listManHours',
  method: 'get',
  path: `${BASE}/man-hours`,
  summary: 'The hours entries the caller’s company reads.',
  tags,
  responses: { 200: { description: 'The entries', schema: manHoursListSchema }, ...failures },
});
export const addManHoursRoute = defineRoute({
  operationId: 'addManHours',
  method: 'post',
  path: `${BASE}/man-hours`,
  summary: 'Enter a company’s hours of one month. Needs `Idempotency-Key`.',
  tags,
  responses: { 201: { description: 'The entry', schema: manHoursSchema }, ...changeFailures },
});
export const correctManHoursRoute = defineRoute({
  operationId: 'correctManHours',
  method: 'put',
  path: `${BASE}/man-hours/{entryId}`,
  summary: 'Correct an entry, which then waits for confirmation again. Needs `If-Match`.',
  tags,
  responses: { 200: { description: 'As it is now', schema: manHoursSchema }, ...changeFailures },
});
export const confirmManHoursRoute = defineRoute({
  operationId: 'confirmManHours',
  method: 'put',
  path: `${BASE}/man-hours/{entryId}/confirmation`,
  summary: 'The HSE manager or project manager who did not enter it confirms. Needs `If-Match`.',
  tags,
  responses: { 200: { description: 'As it is now', schema: manHoursSchema }, ...changeFailures },
});
export const safetyStatisticsRoute = defineRoute({
  operationId: 'getSafetyStatistics',
  method: 'get',
  path: `${BASE}/safety-statistics`,
  summary: 'Safety counts and rates of the project and of companies.',
  tags,
  responses: { 200: { description: 'The figures', schema: safetyStatisticsSchema }, ...failures },
});

export const SAFETY_STATISTICS_ROUTES = [
  listManHoursRoute,
  addManHoursRoute,
  correctManHoursRoute,
  confirmManHoursRoute,
  safetyStatisticsRoute,
] as const;
