/**
 * What follows a classification (design `04-hse-incidents.md` §3.7, §3.8 and §4.2): the
 * investigation, the actions, work resumed and closing. The investigation and its causes are read
 * by the companies that handle the incident only.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';
import { incidentDetailSchema } from './incidents.js';

export const INVESTIGATION_LEVELS = ['basic', 'full'] as const;
export type InvestigationLevel = (typeof INVESTIGATION_LEVELS)[number];
export const INVESTIGATION_METHODS = ['five_whys', 'fishbone', 'barrier', 'other'] as const;
export const INVESTIGATION_STATUSES = ['in_progress', 'submitted', 'accepted'] as const;
export const CAUSE_KINDS = ['immediate', 'contributing', 'root'] as const;
export type CauseKind = (typeof CAUSE_KINDS)[number];
export const CAUSE_CATEGORIES = [
  'task_or_method',
  'people_or_competence',
  'equipment_or_material',
  'site_conditions',
  'supervision_or_planning',
  'management_system',
  'design',
  'third_party',
  'other',
] as const;
export const ACTION_TYPES = ['immediate', 'corrective', 'preventive'] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export const ACTION_STATUSES = ['open', 'done', 'verified'] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];
export const EFFECTIVENESS_RESULTS = ['effective', 'not_effective'] as const;
/** Why an incident cannot be closed yet. */
export const CLOSE_BLOCKERS = [
  'notices',
  'work_not_resumed',
  'investigation',
  'actions',
  'effectiveness',
] as const;
export type CloseBlocker = (typeof CLOSE_BLOCKERS)[number];
export const FOLLOWUP_LIMITS = { text: 1000, causes: 40 } as const;

const instant = z.iso.datetime();
const day = z.iso.date();
const text = visibleTextSchema(FOLLOWUP_LIMITS.text);
const lang = z.enum(['en', 'ar']);

const cause = z.strictObject({
  kind: z.enum(CAUSE_KINDS),
  category: z.enum(CAUSE_CATEGORIES),
  statement: text,
});
export type IncidentCause = z.infer<typeof cause>;

export const investigationSchema = z.object({
  /** `null` until somebody starts it. */
  investigation: z
    .object({
      investigatorUserId: z.uuid(),
      investigatorOrgId: z.uuid(),
      level: z.enum(INVESTIGATION_LEVELS),
      dueOn: day,
      method: z.enum(INVESTIGATION_METHODS).nullable(),
      status: z.enum(INVESTIGATION_STATUSES),
      submittedAt: instant.nullable(),
      acceptedAt: instant.nullable(),
      returnedReason: z.string().nullable(),
      rowVersion: z.number().int(),
    })
    .nullable(),
  causes: z.array(cause),
});
export type Investigation = z.infer<typeof investigationSchema>;

export const setCausesSchema = z.strictObject({
  method: z.enum(INVESTIGATION_METHODS),
  /** The whole list: it replaces what was there. */
  causes: z.array(cause).max(FOLLOWUP_LIMITS.causes),
});
export type SetCauses = z.infer<typeof setCausesSchema>;

export const emptyCommandSchema = z.strictObject({});

export const reviewInvestigationSchema = z.strictObject({
  decision: z.enum(['accepted', 'returned']),
  /** Needed to return it. */
  reason: text.optional(),
});
export type ReviewInvestigation = z.infer<typeof reviewInvestigationSchema>;

export const addActionSchema = z.strictObject({
  type: z.enum(ACTION_TYPES),
  /** Read by the companies that handle the incident and by the owner of the action. */
  description: text,
  /**
   * What other companies read, the client side among them, so no name belongs here: the form says
   * so beside the field.
   */
  sharedDescription: text,
  language: lang,
  ownerOrgId: z.uuid(),
  dueOn: day,
  /** When a preventive action is checked again. */
  effectivenessCheckOn: day.optional(),
});
export type AddAction = z.infer<typeof addActionSchema>;

export const actionDoneSchema = z.strictObject({ note: text.optional() });
export type ActionDone = z.infer<typeof actionDoneSchema>;

export const verifyActionSchema = z.strictObject({
  decision: z.enum(['verified', 'returned']),
  reason: text.optional(),
});
export type VerifyAction = z.infer<typeof verifyActionSchema>;

export const effectivenessSchema = z.strictObject({ result: z.enum(EFFECTIVENESS_RESULTS) });
export type Effectiveness = z.infer<typeof effectivenessSchema>;

export const incidentActionSchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  type: z.enum(ACTION_TYPES),
  status: z.enum(ACTION_STATUSES),
  ownerOrgId: z.uuid(),
  dueOn: day,
  /** `null` to a company that neither handles the incident nor owns the action. */
  description: z.string().nullable(),
  sharedDescription: z.string(),
  language: lang,
  doneAt: instant.nullable(),
  doneNote: z.string().nullable(),
  verifiedAt: instant.nullable(),
  returnedReason: z.string().nullable(),
  effectivenessCheckOn: day.nullable(),
  effectivenessResult: z.enum(EFFECTIVENESS_RESULTS).nullable(),
  rowVersion: z.number().int(),
});
export type IncidentAction = z.infer<typeof incidentActionSchema>;
export const incidentActionListSchema = z.object({ items: z.array(incidentActionSchema) });
export type IncidentActionList = z.infer<typeof incidentActionListSchema>;

export const workResumedSchema = z.strictObject({ resumedAt: instant, note: text });
export type WorkResumed = z.infer<typeof workResumedSchema>;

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
  422: problem('A reference, a text or the state of the record does not allow it; see `code`'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

const change = <Schema extends z.ZodType>(
  operationId: string,
  path: string,
  summary: string,
  schema: Schema,
) =>
  defineRoute({
    operationId,
    method: 'put',
    path: `${BASE}${path}`,
    summary: `${summary} Needs \`If-Match\`.`,
    tags,
    responses: { 200: { description: 'As it is now', schema }, ...changeFailures },
  });

export const getInvestigationRoute = defineRoute({
  operationId: 'getIncidentInvestigation',
  method: 'get',
  path: `${BASE}/investigation`,
  summary: 'The investigation and its causes, to the companies that handle the incident.',
  tags,
  responses: {
    200: { description: 'The investigation', schema: investigationSchema },
    ...failures,
  },
});
export const startInvestigationRoute = change(
  'startIncidentInvestigation',
  '/investigation',
  'Take the investigation of a classified incident. The version is the incident’s.',
  investigationSchema,
);
export const setCausesRoute = change(
  'setIncidentCauses',
  '/investigation/causes',
  'Replace the method and the causes.',
  investigationSchema,
);
export const submitInvestigationRoute = change(
  'submitIncidentInvestigation',
  '/investigation/submission',
  'Submit the investigation.',
  investigationSchema,
);
export const reviewInvestigationRoute = change(
  'reviewIncidentInvestigation',
  '/investigation/review',
  'Accept the investigation, or return it.',
  investigationSchema,
);

export const listActionsRoute = defineRoute({
  operationId: 'listIncidentActions',
  method: 'get',
  path: `${BASE}/actions`,
  summary: 'The actions of an incident.',
  tags,
  responses: { 200: { description: 'The actions', schema: incidentActionListSchema }, ...failures },
});
export const addActionRoute = defineRoute({
  operationId: 'addIncidentAction',
  method: 'post',
  path: `${BASE}/actions`,
  summary: 'Give a company something to do. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The action', schema: incidentActionSchema },
    ...changeFailures,
  },
});
export const actionDoneRoute = change(
  'completeIncidentAction',
  '/actions/{actionId}/done',
  'The owner says the action is done.',
  incidentActionSchema,
);
export const verifyActionRoute = change(
  'verifyIncidentAction',
  '/actions/{actionId}/verification',
  'Another person verifies it, or returns it.',
  incidentActionSchema,
);
export const effectivenessRoute = change(
  'checkIncidentActionEffectiveness',
  '/actions/{actionId}/effectiveness',
  'Whether a preventive action worked.',
  incidentActionSchema,
);
export const workResumedRoute = change(
  'recordIncidentWorkResumed',
  '/work-resumed',
  'Record that the stopped work started again.',
  incidentDetailSchema,
);
export const closeIncidentRoute = change(
  'closeIncident',
  '/closure',
  'Close the incident when nothing is open.',
  incidentDetailSchema,
);

export const INCIDENT_FOLLOWUP_ROUTES = [
  getInvestigationRoute,
  startInvestigationRoute,
  setCausesRoute,
  submitInvestigationRoute,
  reviewInvestigationRoute,
  listActionsRoute,
  addActionRoute,
  actionDoneRoute,
  verifyActionRoute,
  effectivenessRoute,
  workResumedRoute,
  closeIncidentRoute,
] as const;
