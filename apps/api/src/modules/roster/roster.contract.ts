import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import { WORKER_STATUSES, ASSIGNMENT_STATUSES } from './vocabulary.js';

/**
 * The project's people, for the organisation that holds them. Only the list carries names: a
 * write answers ids, so that no name is kept in the idempotency store.
 */

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

export const projectIdParamSchema = z.uuid();
export const projectPersonIdParamSchema = z.uuid();

export const listPeopleQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(200).optional(),
  status: z.enum(ASSIGNMENT_STATUSES).optional(),
  employerOrganisationId: z.uuid().optional(),
});
export type ListPeopleQuery = z.infer<typeof listPeopleQuerySchema>;

const fullName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/\p{Cc}/u.test(value), 'must not contain control characters');
export const tradeCodeSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const openStatus = z.enum(['planned', 'active']);

const assignmentFields = {
  tradeCode: tradeCodeSchema,
  fromDate: z.iso.date(),
  toDate: z.iso.date().optional(),
  status: openStatus.default('planned'),
};

/** Either a new person (`fullName`), or one this organisation already holds (`workerId`). */
export const addPersonRequestSchema = z.union([
  z.strictObject({
    ...assignmentFields,
    fullName,
    /** Defaults to the caller's own organisation. A record-only subcontractor is named here. */
    employerOrganisationId: z.uuid().optional(),
  }),
  z.strictObject({ ...assignmentFields, workerId: z.uuid() }),
]);
export type AddPersonRequest = z.infer<typeof addPersonRequestSchema>;

export const changePersonRequestSchema = z
  .strictObject({
    tradeCode: tradeCodeSchema.optional(),
    fromDate: z.iso.date().optional(),
    toDate: z.iso.date().nullable().optional(),
    /** An assignment is ended by its own route, which asks for `worker:offboard`. */
    status: openStatus.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'at least one field is required');
export type ChangePersonRequest = z.infer<typeof changePersonRequestSchema>;

/** The person has left the site: the last day they were on it. */
export const endPersonRequestSchema = z.strictObject({ toDate: z.iso.date() });
export type EndPersonRequest = z.infer<typeof endPersonRequestSchema>;

export const listTradesQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(200).optional(),
});
export type ListTradesQuery = z.infer<typeof listTradesQuerySchema>;

export const tradeSchema = z.strictObject({
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string(),
});
export type Trade = z.infer<typeof tradeSchema>;

export const tradeListSchema = z.strictObject({
  data: z.array(tradeSchema),
  page: z.strictObject({ limit: z.int(), nextCursor: z.string().nullable() }),
});
export type TradeListResponse = z.infer<typeof tradeListSchema>;

export const rosterEntrySchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  workerId: z.uuid(),
  employerOrganisationId: z.uuid(),
  tradeCode: z.string(),
  status: z.enum(ASSIGNMENT_STATUSES),
  fromDate: z.iso.date(),
  toDate: z.iso.date().nullable(),
  /** Send it back in `If-Match` (also in the `ETag` header). */
  rowVersion: z.number().int(),
});
export type RosterEntry = z.infer<typeof rosterEntrySchema>;

export const rosterPersonSchema = rosterEntrySchema.extend({
  fullName: z.string(),
  workerStatus: z.enum(WORKER_STATUSES),
});
export type RosterPerson = z.infer<typeof rosterPersonSchema>;

export const peopleListSchema = z.strictObject({
  data: z.array(rosterPersonSchema),
  page: z.strictObject({ limit: z.int(), nextCursor: z.string().nullable() }),
});
export type PeopleListResponse = z.infer<typeof peopleListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const PEOPLE_PATH = '/v1/projects/{projectId}/people';
const tags = ['roster'];

export const listPeopleRoute = defineRoute({
  operationId: 'listProjectPeople',
  method: 'get',
  path: PEOPLE_PATH,
  summary: 'The people your organisation holds on this project (keyset pagination)',
  tags,
  responses: {
    200: { description: 'A page of people.', schema: peopleListSchema },
    400: problem('VALIDATION_FAILED, including CURSOR_INVALID.'),
  },
});

export const addPersonRoute = defineRoute({
  operationId: 'addProjectPerson',
  method: 'post',
  path: PEOPLE_PATH,
  summary: 'Put a person on the project (Idempotency-Key required)',
  tags,
  responses: {
    201: { description: 'Added. `ETag` is its rowVersion.', schema: rosterEntrySchema },
    409: problem('CONFLICT: the person already has an open assignment on the project.'),
    422: problem('REFERENCE_INVALID (employer, worker, trade), or the dates cannot apply.'),
  },
});

export const changePersonRoute = defineRoute({
  operationId: 'changeProjectPerson',
  method: 'patch',
  path: `${PEOPLE_PATH}/{projectPersonId}`,
  summary: 'Change an assignment (If-Match required)',
  tags,
  responses: {
    200: { description: 'The assignment after the change.', schema: rosterEntrySchema },
    404: problem('No such assignment among your organisation’s people.'),
    409: problem('STALE_VERSION, or CONFLICT: another open assignment exists.'),
    422: problem(
      'The assignment has ended, the dates cannot apply, the change takes the person off the ' +
        'site (use the end route), ' +
        'or the employer has left.',
    ),
    428: problem('PRECONDITION_REQUIRED: send If-Match.'),
  },
});

export const END_PERSON_PATH = `${PEOPLE_PATH}/{projectPersonId}/end`;

export const endPersonRoute = defineRoute({
  operationId: 'endProjectPerson',
  method: 'post',
  path: END_PERSON_PATH,
  summary: 'The person has left the site (If-Match and Idempotency-Key required)',
  tags,
  responses: {
    200: { description: 'The ended assignment.', schema: rosterEntrySchema },
    404: problem('No such assignment among your organisation’s people.'),
    409: problem('STALE_VERSION.'),
    422: problem(
      'The assignment has already ended, or the last day is before the first or after today.',
    ),
    428: problem('PRECONDITION_REQUIRED: send If-Match.'),
  },
});

export const TRADES_PATH = '/v1/projects/{projectId}/trades';

export const listTradesRoute = defineRoute({
  operationId: 'listProjectTrades',
  method: 'get',
  path: TRADES_PATH,
  summary: 'The trades a person can be put in, by code (keyset pagination)',
  tags,
  responses: {
    200: { description: 'A page of trades.', schema: tradeListSchema },
    400: problem('VALIDATION_FAILED, including CURSOR_INVALID.'),
  },
});
