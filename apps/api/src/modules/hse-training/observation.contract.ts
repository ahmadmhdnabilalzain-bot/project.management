import {
  defineRoute,
  moneyFreeText,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';
import {
  LANGUAGES,
  OBSERVATION_CATEGORIES,
  OBSERVATION_STATUSES,
  OBSERVATION_TYPES,
  RISK_RATINGS,
} from './vocabulary.js';

/** Safety observations (design 04 HSE core, section 6.3). */

export const OBSERVATIONS_PATH = '/v1/projects/{projectId}/observations';
export const OBSERVATION_PATH = `${OBSERVATIONS_PATH}/{observationId}`;
export const OBSERVATION_ASSIGN_PATH = `${OBSERVATION_PATH}/assign`;
export const OBSERVATION_DONE_PATH = `${OBSERVATION_PATH}/done`;
export const OBSERVATION_CLOSE_PATH = `${OBSERVATION_PATH}/close`;
export const OBSERVATION_SEND_BACK_PATH = `${OBSERVATION_PATH}/send-back`;

const freeText = moneyFreeText(z.string().trim().min(1).max(2000));

const details = {
  category: z.enum(OBSERVATION_CATEGORIES),
  riskRating: z.enum(RISK_RATINGS).nullable(),
  locationNodeId: z.uuid(),
  description: freeText,
  descriptionLanguage: z.enum(LANGUAGES),
};

const rated = (body: { obsType?: string; riskRating?: string | null }) =>
  body.obsType !== 'unsafe_condition' || (body.riskRating ?? null) !== null;

export const raiseObservationRequestSchema = z
  .strictObject({
    obsType: z.enum(OBSERVATION_TYPES),
    ...details,
    riskRating: details.riskRating.default(null),
    /** A worker of the caller's company, deployed today, whom the caller reports for. */
    reportedForWorkerId: z.uuid().optional(),
  })
  .refine(rated, { path: ['riskRating'], error: 'Rate the risk of an unsafe condition.' });
export type RaiseObservationRequest = z.infer<typeof raiseObservationRequestSchema>;

export const editObservationRequestSchema = z
  .strictObject(details)
  .partial()
  .refine((body) => Object.keys(body).length > 0, { error: 'Change something.' });
export type EditObservationRequest = z.infer<typeof editObservationRequestSchema>;

export const assignObservationRequestSchema = z.strictObject({
  assigneeOrgId: z.uuid(),
  assigneeUserId: z.uuid().nullable().default(null),
  actionText: freeText,
  dueAt: z.iso.datetime().nullable().default(null),
});
export type AssignObservationRequest = z.infer<typeof assignObservationRequestSchema>;

export const sendBackRequestSchema = z.strictObject({ reason: freeText });
export type SendBackRequest = z.infer<typeof sendBackRequestSchema>;

export const observationSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  obsType: z.enum(OBSERVATION_TYPES),
  category: details.category,
  riskRating: details.riskRating,
  locationNodeId: z.uuid(),
  description: z.string(),
  descriptionLanguage: z.enum(LANGUAGES),
  ownerOrgId: z.uuid(),
  raisedByUserId: z.uuid(),
  assigneeOrgId: z.uuid().nullable(),
  assigneeUserId: z.uuid().nullable(),
  actionText: z.string().nullable(),
  dueAt: z.iso.datetime().nullable(),
  doneByUserId: z.uuid().nullable(),
  doneAt: z.iso.datetime().nullable(),
  sentBackReason: z.string().nullable(),
  status: z.enum(OBSERVATION_STATUSES),
  closedAt: z.iso.datetime().nullable(),
  rowVersion: z.number().int(),
});
export type Observation = z.infer<typeof observationSchema>;

export const observationDetailSchema = observationSchema.extend({
  /** Only for the company that raised it; `null` otherwise. */
  reportedForWorkerId: z.uuid().nullable(),
});
export type ObservationDetail = z.infer<typeof observationDetailSchema>;

const page = z.strictObject({
  data: z.array(observationSchema),
  page: z.strictObject({ limit: z.number().int(), nextCursor: z.uuid().nullable() }),
});

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const tags = ['observations'];

const command = (operationId: string, path: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path,
    summary: `${summary} (Idempotency-Key required)`,
    tags,
    responses: {
      200: { description: 'The observation.', schema: observationSchema },
      422: problem(
        'OBSERVATION_NOT_ASSIGNED, OBSERVATION_NOT_DONE, OBSERVATION_PHOTO_REQUIRED, REFERENCE_INVALID or MONEY_IN_TEXT.',
      ),
    },
  });

export const listObservationsRoute = defineRoute({
  operationId: 'listObservations',
  method: 'get',
  path: OBSERVATIONS_PATH,
  summary: 'Safety observations within your reach (keyset pagination)',
  tags,
  responses: { 200: { description: 'A page.', schema: page } },
});
export const raiseObservationRoute = defineRoute({
  operationId: 'raiseObservation',
  method: 'post',
  path: OBSERVATIONS_PATH,
  summary: 'Raise a safety observation (Idempotency-Key required)',
  tags,
  responses: {
    201: { description: 'The observation.', schema: observationSchema },
    422: problem('REFERENCE_INVALID or MONEY_IN_TEXT.'),
  },
});
export const getObservationRoute = defineRoute({
  operationId: 'getObservation',
  method: 'get',
  path: OBSERVATION_PATH,
  summary: 'One safety observation',
  tags,
  responses: { 200: { description: 'The observation.', schema: observationDetailSchema } },
});
export const editObservationRoute = defineRoute({
  operationId: 'editObservation',
  method: 'patch',
  path: OBSERVATION_PATH,
  summary: 'Correct an open observation of your company (If-Match required)',
  tags,
  responses: {
    200: { description: 'The observation.', schema: observationSchema },
    409: problem('STALE_VERSION.'),
    422: problem('OBSERVATION_NOT_OPEN, REFERENCE_INVALID or MONEY_IN_TEXT.'),
  },
});
export const assignObservationRoute = command(
  'assignObservation',
  OBSERVATION_ASSIGN_PATH,
  'Give the corrective action to a company',
);
export const reportObservationDoneRoute = command(
  'reportObservationDone',
  OBSERVATION_DONE_PATH,
  'Report the action done, with a photo',
);
export const closeObservationRoute = command(
  'closeObservation',
  OBSERVATION_CLOSE_PATH,
  'Accept the action and close',
);
export const sendBackObservationRoute = command(
  'sendBackObservation',
  OBSERVATION_SEND_BACK_PATH,
  'Refuse the closure and send it back',
);

export const OBSERVATION_ROUTES = [
  listObservationsRoute,
  raiseObservationRoute,
  getObservationRoute,
  editObservationRoute,
  assignObservationRoute,
  reportObservationDoneRoute,
  closeObservationRoute,
  sendBackObservationRoute,
] as const;
