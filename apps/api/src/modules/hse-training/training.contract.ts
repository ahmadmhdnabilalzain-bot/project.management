import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import { INDUCTION_RESULTS, LANGUAGES, TALK_STATUSES } from './vocabulary.js';

/**
 * Toolbox talks and inductions (design 04 HSE core, sections 2.3, 2.4 and 6.3). Workers appear as
 * ids only: their names stay on the roster, which only the company that holds them reads.
 */

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;
export const MAX_PEOPLE_PER_REQUEST = 200;
export const MAX_VALIDITY_DAYS = 1825;

export const TOPICS_PATH = '/v1/projects/{projectId}/tbt-topics';
export const TALKS_PATH = '/v1/projects/{projectId}/tbt-sessions';
export const TALK_ATTENDANCE_PATH = `${TALKS_PATH}/{sessionId}/attendance`;
export const TALK_CLOSE_PATH = `${TALKS_PATH}/{sessionId}/close`;
export const INDUCTIONS_PATH = '/v1/projects/{projectId}/induction-sessions';
export const INDUCTION_RESULTS_PATH = `${INDUCTIONS_PATH}/{sessionId}/results`;

export const INDUCTION_CLOSE_PATH = `${INDUCTIONS_PATH}/{sessionId}/close`;
export const INDUCTION_CORRECTIONS_PATH = `${INDUCTION_RESULTS_PATH}/{resultId}/corrections`;

export const uuidParamSchema = z.uuid();
const language = z.enum(LANGUAGES);
const title = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((value) => !/\p{Cc}/u.test(value), 'must not contain control characters');
const workerIds = z
  .array(z.uuid())
  .min(1)
  .max(MAX_PEOPLE_PER_REQUEST)
  .refine((ids) => new Set(ids).size === ids.length, 'a worker is listed once');

export const listQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.uuid().optional(),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const createTopicRequestSchema = z.strictObject({
  title,
  language,
  contentVersion: z.number().int().min(1).max(10_000),
});
export type CreateTopicRequest = z.infer<typeof createTopicRequestSchema>;

export const topicSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  language,
  contentVersion: z.number().int(),
});
export type Topic = z.infer<typeof topicSchema>;

const sessionInput = {
  language,
  heldOn: z.iso.date(),
  locationNodeId: z.uuid().nullable().default(null),
  /** Somebody of the caller's organisation on this project. The caller, when left out. */
  presenterUserId: z.uuid().optional(),
};

export const createTalkRequestSchema = z.strictObject({ ...sessionInput, topicId: z.uuid() });
export type CreateTalkRequest = z.infer<typeof createTalkRequestSchema>;

export const createInductionRequestSchema = z.strictObject({
  ...sessionInput,
  contentVersion: z.number().int().min(1).max(10_000),
  validForDays: z.number().int().min(1).max(MAX_VALIDITY_DAYS),
});
export type CreateInductionRequest = z.infer<typeof createInductionRequestSchema>;

const sessionShape = {
  id: z.uuid(),
  ref: z.string(),
  language,
  heldOn: z.iso.date(),
  locationNodeId: z.uuid().nullable(),
  ownerOrgId: z.uuid(),
  presenterUserId: z.uuid(),
  /**
   * How many people are recorded. The company that ran the session reads the exact number; any
   * other company reads `null` while it is under five.
   */
  peopleCount: z.number().int().nonnegative().nullable(),
};

export const talkSchema = z.strictObject({
  ...sessionShape,
  topicId: z.uuid(),
  status: z.enum(TALK_STATUSES),
});
export type Talk = z.infer<typeof talkSchema>;

export const inductionSchema = z.strictObject({
  ...sessionShape,
  contentVersion: z.number().int(),
  validForDays: z.number().int(),
  status: z.enum(TALK_STATUSES),
});
export type Induction = z.infer<typeof inductionSchema>;

export const recordAttendanceRequestSchema = z.strictObject({ workerIds });
export type RecordAttendanceRequest = z.infer<typeof recordAttendanceRequestSchema>;

export const recordResultsRequestSchema = z.strictObject({
  results: z
    .array(z.strictObject({ workerId: z.uuid(), result: z.enum(INDUCTION_RESULTS) }))
    .min(1)
    .max(MAX_PEOPLE_PER_REQUEST)
    .refine(
      (rows) => new Set(rows.map((row) => row.workerId)).size === rows.length,
      'a worker is listed once',
    ),
});
export type RecordResultsRequest = z.infer<typeof recordResultsRequestSchema>;

export const recordedSchema = z.strictObject({
  sessionId: z.uuid(),
  recorded: z.number().int().nonnegative(),
});
export type Recorded = z.infer<typeof recordedSchema>;

export const attendanceRowSchema = z.strictObject({
  id: z.uuid(),
  workerId: z.uuid(),
  employerOrgId: z.uuid(),
});
export type AttendanceRow = z.infer<typeof attendanceRowSchema>;

export const resultRowSchema = z.strictObject({
  ...attendanceRowSchema.shape,
  result: z.enum(INDUCTION_RESULTS),
  validUntil: z.iso.date().nullable(),
  /** Set on a correction: the entry it replaces, and why. */
  correctsId: z.uuid().nullable(),
  reason: z.string().nullable(),
});
export type ResultRow = z.infer<typeof resultRowSchema>;

export const correctResultRequestSchema = z.strictObject({
  result: z.enum(INDUCTION_RESULTS),
  reason: z.string().trim().min(1).max(500),
});
export type CorrectResultRequest = z.infer<typeof correctResultRequestSchema>;

export const correctedSchema = z.strictObject({ id: z.uuid(), correctsId: z.uuid() });
export type Corrected = z.infer<typeof correctedSchema>;

const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    data: z.array(item),
    page: z.strictObject({ limit: z.number().int(), nextCursor: z.uuid().nullable() }),
  });

const problem = (description: string) => ({
  description,
  content: PROBLEM_CONTENT_TYPE,
  schema: problemDetailsSchema,
});
const refused = {
  404: problem('No such project or session for your organisation.'),
  409: problem(
    'INDUCTION_SESSION_CLOSED, or CONFLICT: the talk is closed, or the person, topic or correction is already recorded.',
  ),
  422: problem('REFERENCE_INVALID (topic, location, worker), or there is nobody to close on.'),
};
const tags = ['hse'];

const get = (operationId: string, path: string, summary: string, schema: z.ZodType) =>
  defineRoute({
    operationId,
    method: 'get',
    path,
    summary,
    tags,
    responses: { 200: { description: summary, schema }, 404: refused[404] },
  });

const post = (
  operationId: string,
  path: string,
  summary: string,
  status: 200 | 201,
  schema: z.ZodType,
) =>
  defineRoute({
    operationId,
    method: 'post',
    path,
    summary: `${summary} (Idempotency-Key required)`,
    tags,
    responses: { [status]: { description: summary, schema }, ...refused },
  });

export const listTopicsRoute = get('listTbtTopics', TOPICS_PATH, 'Talk topics', page(topicSchema));
export const createTopicRoute = post(
  'createTbtTopic',
  TOPICS_PATH,
  'Add a topic',
  201,
  topicSchema,
);
export const listTalksRoute = get('listTbtSessions', TALKS_PATH, 'Toolbox talks', page(talkSchema));
export const createTalkRoute = post('createTbtSession', TALKS_PATH, 'Plan a talk', 201, talkSchema);
export const recordAttendanceRoute = post(
  'recordTbtAttendance',
  TALK_ATTENDANCE_PATH,
  'Record who attended a talk',
  200,
  recordedSchema,
);
export const listAttendanceRoute = get(
  'listTbtAttendance',
  TALK_ATTENDANCE_PATH,
  'The attendance of your own people',
  page(attendanceRowSchema),
);
export const closeTalkRoute = post(
  'closeTbtSession',
  TALK_CLOSE_PATH,
  'Close a talk',
  200,
  talkSchema,
);
export const listInductionsRoute = get(
  'listInductionSessions',
  INDUCTIONS_PATH,
  'Induction sessions',
  page(inductionSchema),
);
export const createInductionRoute = post(
  'createInductionSession',
  INDUCTIONS_PATH,
  'Plan an induction',
  201,
  inductionSchema,
);
export const recordResultsRoute = post(
  'recordInductionResults',
  INDUCTION_RESULTS_PATH,
  'Record induction results',
  200,
  recordedSchema,
);
export const listResultsRoute = get(
  'listInductionResults',
  INDUCTION_RESULTS_PATH,
  'The induction results of your own people',
  page(resultRowSchema),
);

export const closeInductionRoute = post(
  'closeInductionSession',
  INDUCTION_CLOSE_PATH,
  'Close an induction session',
  200,
  inductionSchema,
);
export const correctResultRoute = post(
  'correctInductionResult',
  INDUCTION_CORRECTIONS_PATH,
  'Correct an induction result with a new entry and a reason',
  201,
  correctedSchema,
);

export const TRAINING_ROUTES = [
  listTopicsRoute,
  createTopicRoute,
  listTalksRoute,
  createTalkRoute,
  recordAttendanceRoute,
  listAttendanceRoute,
  closeTalkRoute,
  listInductionsRoute,
  createInductionRoute,
  recordResultsRoute,
  listResultsRoute,
  closeInductionRoute,
  correctResultRoute,
] as const;
