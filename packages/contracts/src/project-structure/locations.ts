import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

/**
 * The locations of a project, for whoever has to name one: a form, or the dialog that limits a
 * role. Codes and names only. It is served twice, to a person on the project and to the set-up
 * screens, which act without a seat.
 */
export const DEFAULT_LOCATION_LIST_LIMIT = 200;
export const MAX_LOCATION_LIST_LIMIT = 500;

export const listLocationsQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_LOCATION_LIST_LIMIT)
    .default(DEFAULT_LOCATION_LIST_LIMIT),
  cursor: z.string().min(1).max(2048).optional(),
});
export type ListLocationsQuery = z.infer<typeof listLocationsQuerySchema>;

export const locationChoiceSchema = z.strictObject({
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  parentId: z.uuid().nullable(),
  /** 1 for the top of a tree. */
  level: z.number().int().min(1),
});
export type LocationChoice = z.infer<typeof locationChoiceSchema>;

export const locationPageSchema = z.object({
  data: z.array(locationChoiceSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type LocationPage = z.infer<typeof locationPageSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const responses = {
  200: { description: 'A page, in tree order', schema: locationPageSchema },
  400: problem('Invalid query or cursor'),
  401: problem('Authentication is required'),
  403: problem('Not allowed'),
  404: problem('The project does not exist for the caller'),
};

export const listProjectLocationsRoute = defineRoute({
  operationId: 'listProjectLocations',
  method: 'get',
  path: '/v1/projects/{projectId}/locations',
  summary: 'The locations of a project, for a person who may prepare records on it.',
  tags: ['submittals'],
  responses: {
    ...responses,
    422: problem('`STAGE_GATE_CLOSED`: at this stage of the project nothing can be submitted'),
  },
});

export const listRegisterLocationsRoute = defineRoute({
  operationId: 'listRegisterLocations',
  method: 'get',
  path: '/v1/project-register/{projectId}/locations',
  summary: 'The locations of a project, for whoever gives roles on it at set-up.',
  tags: ['project-register'],
  responses,
});
