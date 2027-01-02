/** The look-ahead: what is due in the coming weeks and what holds it (design programme.md §6). */
import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { LINK_TYPES } from './schemas.js';

export const LOOK_AHEAD_WEEKS = ['2', '4', '6'] as const;

export const lookAheadQuerySchema = z.strictObject({
  weeks: z.enum(LOOK_AHEAD_WEEKS).default('4'),
});
export type LookAheadQuery = z.infer<typeof lookAheadQuerySchema>;

const civilDate = z.iso.date();
const activity = {
  activityId: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
};

export const lookAheadSchema = z.object({
  /** The data date of the programme, or today in Dubai without one. */
  from: civilDate,
  to: civilDate,
  /** Not finished and starting by `to`, the earliest start first. */
  activities: z.array(
    z.object({
      ...activity,
      start: civilDate,
      finish: civilDate,
      isStarted: z.boolean(),
      /** Should have finished before the window. */
      isOverdue: z.boolean(),
      isCritical: z.boolean(),
      /** Predecessors that still hold it. */
      waitingOn: z.array(z.object({ ...activity, type: z.enum(LINK_TYPES) })),
      /** Open site blockers on its WBS node that the caller may see. */
      /** Only in an own-company view: work of another company still holds it. */
      isHeldByOthers: z.boolean(),
      blockers: z.array(
        z.object({
          id: z.uuid(),
          ref: z.string(),
          titleEn: z.string().nullable(),
          titleAr: z.string().nullable(),
        }),
      ),
    }),
  ),
});
export type LookAhead = z.infer<typeof lookAheadSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const getLookAheadRoute = defineRoute({
  operationId: 'getProgrammeLookAhead',
  method: 'get',
  path: '/v1/projects/{projectId}/programme/look-ahead',
  summary: 'The activities of the coming weeks and what holds them',
  tags: ['programme'],
  request: { query: lookAheadQuerySchema },
  responses: {
    200: { description: 'The look-ahead.', schema: lookAheadSchema },
    400: problem('`weeks` is not 2, 4 or 6.'),
    401: problem('Authentication required.'),
    403: problem('The caller may not see this.'),
    404: problem('The project, or its programme, does not exist for the caller.'),
  },
});
