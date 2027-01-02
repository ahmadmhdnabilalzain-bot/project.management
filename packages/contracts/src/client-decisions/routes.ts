import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { typedTitle } from '../typed-text.js';
import {
  changed,
  forbidden,
  hidden,
  ITEM,
  COLLECTION,
  lang,
  problem,
  tags,
  text,
} from './route-parts.js';
import {
  DECISION_CATEGORIES,
  DECISION_DUE_BASES,
  DECISION_DUE_REASONS,
  DECISION_EFFECT_AREAS,
  DECISION_FILE_ROLES,
  DECISION_LINK_KINDS,
  DECISION_LINK_RELATIONS,
  DECISION_RESPONSE_KINDS,
  DECISION_SOURCE_KINDS,
  DECISION_STATES,
  DECISION_UPDATE_KINDS,
  DEFAULT_DECISION_LIST_LIMIT,
  MAX_DECISION_LEAD_TIME_DAYS,
  MAX_DECISION_LIST_LIMIT,
  MAX_SLIP_DAYS_PER_DAY_LATE,
} from './values.js';

/**
 * The client decisions and selections log (design `client-decisions-and-owner-brief.md` §2, §6).
 * A decision never carries an amount: `hasCostIfLate` is the whole cost fact. Every free-text
 * field runs the money guard. Files are the attachment routes with the record type
 * `client_decision`, then given a role here.
 */
const title = () => moneyFreeText(typedTitle(200));
const optionLabel = () => moneyFreeText(typedTitle(120));
const decisionFields = {
  titleEn: title().nullable(),
  titleAr: title().nullable(),
  category: z.enum(DECISION_CATEGORIES),
  responseKind: z.enum(DECISION_RESPONSE_KINDS),
  description: text().nullable(),
  lang,
  /** Any text is read: a kind that is never a source is refused with its own code (R-CD-1). */
  sourceKind: z.string().max(40),
  sourceRefId: z.uuid().nullable(),
  affectedOrganisationId: z.uuid(),
  addressedOrganisationId: z.uuid(),
  wbsNodeId: z.uuid().nullable(),
  locationNodeId: z.uuid().nullable(),
  disciplineCode: z
    .string()
    .regex(/^[A-Z0-9]{1,10}$/)
    .nullable(),
  leadTimeWorkingDays: z.number().int().min(0).max(MAX_DECISION_LEAD_TIME_DAYS).nullable(),
  dueDate: z.iso.date(),
  dueReasonCode: z.enum(DECISION_DUE_REASONS).nullable(),
  effectAreas: z.array(z.enum(DECISION_EFFECT_AREAS)).max(DECISION_EFFECT_AREAS.length),
  criticalToHandover: z.boolean(),
  slipDaysPerDayLate: z.number().min(0).max(MAX_SLIP_DAYS_PER_DAY_LATE).multipleOf(0.1),
  hasCostIfLate: z.boolean(),
  lateEffectText: text().nullable(),
  lateEffectLang: lang.nullable(),
};

export const createDecisionRequestSchema = z.strictObject({
  ...z.strictObject(decisionFields).partial().shape,
  category: decisionFields.category,
  lang,
  addressedOrganisationId: decisionFields.addressedOrganisationId,
  /** Left out, the date comes from the programme: the activity's start less the lead time. */
  dueDate: decisionFields.dueDate.optional(),
});
export type CreateDecisionRequest = z.infer<typeof createDecisionRequestSchema>;

export const updateDecisionRequestSchema = z
  .strictObject({
    ...z.strictObject(decisionFields).partial().shape,
    /** `null` takes the date from the programme again. */
    dueDate: decisionFields.dueDate.nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'Send at least one field.' });
export type UpdateDecisionRequest = z.infer<typeof updateDecisionRequestSchema>;

const optionFields = {
  labelEn: optionLabel().nullable(),
  labelAr: optionLabel().nullable(),
  description: text().nullable(),
  lang,
  recommended: z.boolean(),
};

export const createDecisionOptionRequestSchema = z.strictObject({
  ...z.strictObject(optionFields).partial().shape,
  lang,
});
export type CreateDecisionOptionRequest = z.infer<typeof createDecisionOptionRequestSchema>;

export const updateDecisionOptionRequestSchema = z
  .strictObject(z.strictObject(optionFields).partial().shape)
  .refine((body) => Object.keys(body).length > 0, { error: 'Send at least one field.' });
export type UpdateDecisionOptionRequest = z.infer<typeof updateDecisionOptionRequestSchema>;

export const createDecisionLinkRequestSchema = z.strictObject({
  linkedKind: z.string().max(40),
  linkedId: z.uuid(),
  relation: z.enum(DECISION_LINK_RELATIONS),
});
export type CreateDecisionLinkRequest = z.infer<typeof createDecisionLinkRequestSchema>;

export const createDecisionFileRequestSchema = z.strictObject({
  attachmentId: z.uuid(),
  role: z.enum(DECISION_FILE_ROLES),
  optionId: z.uuid().optional(),
  /** The uploader says so. A priced file belongs to a variation and is refused here. */
  containsPrices: z.boolean(),
});
export type CreateDecisionFileRequest = z.infer<typeof createDecisionFileRequestSchema>;

const decisionOptionSchema = z.object({
  id: z.uuid(),
  optionNo: z.number().int(),
  labelEn: z.string().nullable(),
  labelAr: z.string().nullable(),
  description: z.string().nullable(),
  lang,
  recommended: z.boolean(),
});

const decisionLinkSchema = z.object({
  id: z.uuid(),
  linkedKind: z.enum(DECISION_LINK_KINDS),
  linkedId: z.uuid(),
  relation: z.enum(DECISION_LINK_RELATIONS),
});

const decisionFileSchema = z.object({
  id: z.uuid(),
  attachmentId: z.uuid(),
  role: z.enum(DECISION_FILE_ROLES),
  optionId: z.uuid().nullable(),
});

export const DECISION_ACTIONS = [
  'edit',
  'submit',
  'answer',
  'return',
  'withdraw',
  'supersede',
] as const;
export type DecisionAction = (typeof DECISION_ACTIONS)[number];

export const decisionSchema = z.object({
  id: z.uuid(),
  /** Given when the decision is submitted. */
  reference: z.string().nullable(),
  status: z.enum(DECISION_STATES),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  category: z.enum(DECISION_CATEGORIES),
  responseKind: z.enum(DECISION_RESPONSE_KINDS),
  description: z.string().nullable(),
  lang,
  sourceKind: z.enum(DECISION_SOURCE_KINDS),
  sourceRefId: z.uuid().nullable(),
  raisedByOrganisationId: z.uuid(),
  raisedByOrganisationName: z.string(),
  affectedOrganisationId: z.uuid(),
  affectedOrganisationName: z.string(),
  addressedOrganisationId: z.uuid(),
  addressedOrganisationName: z.string(),
  wbsNodeId: z.uuid().nullable(),
  locationNodeId: z.uuid().nullable(),
  disciplineCode: z.string().nullable(),
  leadTimeWorkingDays: z.number().int().nullable(),
  dueDate: z.iso.date(),
  dueBasis: z.enum(DECISION_DUE_BASES),
  dueReasonCode: z.enum(DECISION_DUE_REASONS).nullable(),
  effectAreas: z.array(z.enum(DECISION_EFFECT_AREAS)),
  criticalToHandover: z.boolean(),
  slipDaysPerDayLate: z.number(),
  hasCostIfLate: z.boolean(),
  lateEffectText: z.string().nullable(),
  lateEffectLang: lang.nullable(),
  /** The planned start the due date was derived from; null for a date somebody typed. */
  activityPlannedStart: z.iso.date().nullable(),
  /** Working days past the due date while it is still undecided; 0 when on time. */
  daysLate: z.number().int(),
  declaredSlipDays: z.number().int(),
  /** Effects are declared by the requester, never scheduled (R-CD-4). */
  effectBasis: z.literal('declared'),
  /** Open or returned, and at least one working day past the due date. Never a state of its own. */
  overdue: z.boolean(),
  /** The answer: the option chosen, and the note or the text answer. */
  selectedOptionId: z.uuid().nullable(),
  decisionNote: z.string().nullable(),
  decisionNoteLang: lang.nullable(),
  decidedAt: z.iso.datetime().nullable(),
  /** Set while a question of the company asked waits for its reply. */
  questionOpenSince: z.iso.datetime().nullable(),
  supersedesDecisionId: z.uuid().nullable(),
  supersededByDecisionId: z.uuid().nullable(),
  rowVersion: z.number().int(),
  actions: z.array(z.enum(DECISION_ACTIONS)),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type DecisionResponse = z.infer<typeof decisionSchema>;

export const decisionDetailSchema = decisionSchema.extend({
  options: z.array(decisionOptionSchema),
  links: z.array(decisionLinkSchema),
  files: z.array(decisionFileSchema),
});
export type DecisionDetail = z.infer<typeof decisionDetailSchema>;

export const decisionListSchema = z.object({
  data: z.array(decisionSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type DecisionListResponse = z.infer<typeof decisionListSchema>;

export const decisionUpdateListSchema = z.object({
  data: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum(DECISION_UPDATE_KINDS),
      dueDateBefore: z.iso.date().nullable(),
      dueDateAfter: z.iso.date().nullable(),
      reasonCode: z.string().nullable(),
      /** The words of a question or of its reply. */
      body: z.string().nullable(),
      bodyLang: lang.nullable(),
      organisationId: z.uuid().nullable(),
      at: z.iso.datetime(),
    }),
  ),
});
export type DecisionUpdateList = z.infer<typeof decisionUpdateListSchema>;

const decisionCompanySchema = z.object({ organisationId: z.uuid(), name: z.string() });

/** The companies a request of the caller’s can name. */
export const decisionPartiesSchema = z.object({
  /** The owner’s side: the developer, or the project manager acting for it. */
  addressees: z.array(decisionCompanySchema),
  /** Whose work may be waiting: a contractor names itself or a company it appointed. */
  affected: z.array(decisionCompanySchema),
});
export type DecisionParties = z.infer<typeof decisionPartiesSchema>;

const flag = () => z.enum(['true', 'false']).optional();

export const listDecisionsQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_DECISION_LIST_LIMIT)
    .default(DEFAULT_DECISION_LIST_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  status: z.enum(DECISION_STATES).optional(),
  category: z.enum(DECISION_CATEGORIES).optional(),
  sourceKind: z.enum(DECISION_SOURCE_KINDS).optional(),
  addressedOrgId: z.uuid().optional(),
  affectedOrgId: z.uuid().optional(),
  raisedByOrgId: z.uuid().optional(),
  dueBefore: z.iso.date().optional(),
  dueAfter: z.iso.date().optional(),
  overdue: flag(),
  criticalToHandover: flag(),
  /** What the caller’s company is asked to decide. */
  mine: z.literal('true').optional(),
});
export type ListDecisionsQuery = z.infer<typeof listDecisionsQuerySchema>;

const detail = (description: string) => ({ description, schema: decisionDetailSchema });

export const listDecisionsRoute = defineRoute({
  operationId: 'listClientDecisions',
  method: 'get',
  path: COLLECTION,
  summary: 'The decisions the caller’s company holds, by due date.',
  tags,
  responses: {
    200: { description: 'A page', schema: decisionListSchema },
    400: problem('Invalid query or cursor'),
    403: forbidden,
  },
});

export const createDecisionRoute = defineRoute({
  operationId: 'createClientDecision',
  method: 'post',
  path: COLLECTION,
  summary: 'Create a draft decision request. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: detail('The draft'),
    400: problem('Invalid request or missing key'),
    403: forbidden,
    422: problem('A reference or a field is not valid, or the text holds an amount'),
  },
});

export const getDecisionRoute = defineRoute({
  operationId: 'getClientDecision',
  method: 'get',
  path: ITEM,
  summary: 'One decision with its options, links and files. The `ETag` is its row version.',
  tags,
  responses: { 200: detail('The decision'), 403: forbidden, 404: hidden },
});

export const updateDecisionRoute = defineRoute({
  operationId: 'updateClientDecision',
  method: 'patch',
  path: ITEM,
  summary: 'Change a draft or a returned decision. Needs `If-Match`.',
  tags,
  responses: {
    200: detail('The decision'),
    403: forbidden,
    404: hidden,
    409: changed,
    422: problem('Not open to changes, or a field is not valid'),
  },
});

export const listDecisionUpdatesRoute = defineRoute({
  operationId: 'listClientDecisionUpdates',
  method: 'get',
  path: `${ITEM}/updates`,
  summary: 'The history of a decision, oldest first.',
  tags,
  responses: {
    200: { description: 'The history', schema: decisionUpdateListSchema },
    403: forbidden,
    404: hidden,
  },
});

const partProblems = {
  403: forbidden,
  404: hidden,
  422: problem('Not open to changes, or a field is not valid'),
};

const addPart = (operationId: string, part: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${ITEM}/${part}`,
    summary: `${summary} Needs \`Idempotency-Key\`.`,
    tags,
    responses: { 201: detail('The decision'), ...partProblems },
  });

const removePart = (operationId: string, part: string, parameter: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'delete',
    path: `${ITEM}/${part}/{${parameter}}`,
    summary,
    tags,
    responses: { 200: detail('The decision'), ...partProblems },
  });

export const createDecisionOptionRoute = addPart(
  'addClientDecisionOption',
  'options',
  'Add an option.',
);
export const updateDecisionOptionRoute = defineRoute({
  operationId: 'updateClientDecisionOption',
  method: 'patch',
  path: `${ITEM}/options/{optionId}`,
  summary: 'Change an option. Needs `If-Match` of the decision.',
  tags,
  responses: { 200: detail('The decision'), 409: changed, ...partProblems },
});
export const removeDecisionOptionRoute = removePart(
  'removeClientDecisionOption',
  'options',
  'optionId',
  'Remove an option.',
);
export const createDecisionLinkRoute = addPart('addClientDecisionLink', 'links', 'Link a record.');
export const removeDecisionLinkRoute = removePart(
  'removeClientDecisionLink',
  'links',
  'linkId',
  'Remove a link.',
);
export const createDecisionFileRoute = addPart(
  'addClientDecisionFile',
  'files',
  'Give an uploaded file its role.',
);
export const removeDecisionFileRoute = removePart(
  'removeClientDecisionFile',
  'files',
  'fileId',
  'Take a file off the decision.',
);

export const listDecisionPartiesRoute = defineRoute({
  operationId: 'listClientDecisionParties',
  method: 'get',
  path: '/v1/projects/{projectId}/client-decision-parties',
  summary: 'The companies a decision can be asked of, and said to affect.',
  tags,
  responses: {
    200: { description: 'The companies', schema: decisionPartiesSchema },
    403: forbidden,
  },
});
