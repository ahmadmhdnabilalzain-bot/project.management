import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';
import { inspectionNodeSchema, namedSchema } from './inspections.js';

/**
 * Non-conformance reports with their corrective and preventive action (design
 * `docs/design/04-quality.md` §2.6 and §3.3). Acceptance of the root cause and the action is a
 * decision of the approval engine (`POST /workflow/steps/{stepId}/decisions`). No field here holds
 * an amount: the cost record is a separate, contract-only resource.
 */

export const NCR_STATUSES = [
  'draft',
  'issued',
  'acknowledged',
  'rca_proposed',
  'accepted',
  'rectified',
  're_inspection',
  'closed',
  'effectiveness_checked',
  'void',
] as const;
export type NcrStatus = (typeof NCR_STATUSES)[number];
export const NCR_ACTIONS = [
  'edit',
  'issue',
  'void',
  'acknowledge',
  'respond',
  'rectified',
  'reinspection',
  'close',
  'effectiveness',
  'decideCost',
  'decideWithoutContract',
] as const;
export type NcrAction = (typeof NCR_ACTIONS)[number];
export const NCR_SEVERITIES = ['minor', 'major', 'critical'] as const;
export type NcrSeverity = (typeof NCR_SEVERITIES)[number];
/** `mir`, `lab_test` and `sample_mismatch` join with the slices that have those records. */
export const NCR_SOURCES = ['wir', 'audit', 'observation'] as const;
export type NcrSource = (typeof NCR_SOURCES)[number];
export const NCR_DISPOSITIONS = ['rework', 'use_as_is', 'repair', 'reject'] as const;
export type NcrDisposition = (typeof NCR_DISPOSITIONS)[number];
export const NCR_ROOT_CAUSES = [
  'material',
  'method',
  'workmanship',
  'design',
  'supervision',
  'equipment',
  'environment',
  'documentation',
] as const;
export type NcrRootCause = (typeof NCR_ROOT_CAUSES)[number];
/** Whether closing waits for a cost decision (§2.6). A flag of state, never an amount. */
export const NCR_COST_STATES = ['not_assessed', 'none', 'pending_decision', 'decided'] as const;
export type NcrCostState = (typeof NCR_COST_STATES)[number];
export const NCR_NO_CONTRACT_BASES = ['rework_at_own_cost', 'accepted_as_is', 'rejected'] as const;
export type NcrNoContractBasis = (typeof NCR_NO_CONTRACT_BASES)[number];

export const NCR_LIMITS = { text: 2_000, category: 64, page: 100, delayDays: 3_650 } as const;
/** R-16: a root cause narrative is at least one sentence. */
export const NCR_MIN_NARRATIVE = 10;

const words = visibleTextSchema(NCR_LIMITS.text);
// A trade code: accepts 'CIVIL' or 'MEP-2', rejects 'civil works' (a space). Stored in capitals, so
// that 'civil' does not slip past a person's limit to 'CIVIL'.
const disciplineCode = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,32}$/)
  .toUpperCase();
const lang = z.enum(['en', 'ar']);
const instant = z.iso.datetime();
const day = z.iso.date();

const ncrFields = z.strictObject({
  sourceKind: z.enum(NCR_SOURCES),
  /** The rejected inspection request, for `wir`. */
  sourceRequestId: z.uuid().optional(),
  disciplineCode,
  category: visibleTextSchema(NCR_LIMITS.category),
  severity: z.enum(NCR_SEVERITIES),
  description: words,
  lang,
  wbsNodeId: z.uuid().optional(),
  locationNodeId: z.uuid(),
  responsibleOrgId: z.uuid(),
  /**
   * The main contractor that answers for a company without a sign-in (L-061). Needed only when the
   * project has more than one and the writer's own company is not among them.
   */
  respondingOrgId: z.uuid().optional(),
  causesDelay: z.boolean(),
  delayDaysEstimate: z.number().int().min(0).max(NCR_LIMITS.delayDays).optional(),
  affectedWbsNodeId: z.uuid().optional(),
  affectedLocationNodeId: z.uuid().optional(),
});

const delayNamed = (ncr: {
  causesDelay?: boolean | undefined;
  affectedWbsNodeId?: string | undefined;
  affectedLocationNodeId?: string | undefined;
}) => ncr.causesDelay !== true || Boolean(ncr.affectedWbsNodeId && ncr.affectedLocationNodeId);
const DELAY_MESSAGE = 'A delay names the activity and the place it holds up.';

export const createNcrRequestSchema = ncrFields
  .refine((ncr) => (ncr.sourceKind === 'wir') === Boolean(ncr.sourceRequestId), {
    path: ['sourceRequestId'],
    error: 'Name the inspection exactly when it is the source.',
  })
  .refine(delayNamed, { path: ['causesDelay'], error: DELAY_MESSAGE });
export type CreateNcrRequest = z.infer<typeof createNcrRequestSchema>;

/** A draft is rewritten whole, so the delay rule is checked on what will be stored. */
export const editNcrRequestSchema = ncrFields
  .omit({ sourceKind: true, sourceRequestId: true })
  .refine(delayNamed, { path: ['causesDelay'], error: DELAY_MESSAGE });
export type EditNcrRequest = z.infer<typeof editNcrRequestSchema>;

export const voidNcrRequestSchema = z.strictObject({ reason: words });
export type VoidNcrRequest = z.infer<typeof voidNcrRequestSchema>;

export const ncrResponseRequestSchema = z.strictObject({
  rootCauseCategory: z.enum(NCR_ROOT_CAUSES),
  rootCauseNarrative: words,
  proposedDisposition: z.enum(NCR_DISPOSITIONS),
  correctiveAction: words,
  preventiveAction: words,
  actionDueOn: day,
  lang,
});
export type NcrResponseRequest = z.infer<typeof ncrResponseRequestSchema>;

export const ncrRectifiedRequestSchema = z.strictObject({ note: words });
export type NcrRectifiedRequest = z.infer<typeof ncrRectifiedRequestSchema>;

export const ncrReinspectionRequestSchema = z.strictObject({ inspectionRequestId: z.uuid() });
export type NcrReinspectionRequest = z.infer<typeof ncrReinspectionRequestSchema>;

export const ncrEffectivenessRequestSchema = z.strictObject({ note: words });
export type NcrEffectivenessRequest = z.infer<typeof ncrEffectivenessRequestSchema>;

export const ncrSummarySchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  status: z.enum(NCR_STATUSES),
  severity: z.enum(NCR_SEVERITIES),
  category: z.string(),
  disciplineCode: z.string(),
  locationNodeId: z.uuid(),
  responsibleOrgId: z.uuid(),
  issuerOrgId: z.uuid(),
  location: inspectionNodeSchema,
  responsibleName: namedSchema,
  causesDelay: z.boolean(),
  delayDaysEstimate: z.number().int().nullable(),
  costState: z.enum(NCR_COST_STATES),
  /** True when an estimate of the cost is on file. Never the amount. */
  hasCost: z.boolean(),
  dueAt: instant.nullable(),
  rowVersion: z.number().int(),
});
export type NcrSummary = z.infer<typeof ncrSummarySchema>;

export const ncrListSchema = z.object({
  items: z.array(ncrSummarySchema),
  nextCursor: z.string().nullable(),
});
export type NcrList = z.infer<typeof ncrListSchema>;

export const listNcrsQuerySchema = z.strictObject({
  status: z.enum(NCR_STATUSES).optional(),
  severity: z.enum(NCR_SEVERITIES).optional(),
  limit: z.coerce.number().int().min(1).max(NCR_LIMITS.page).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListNcrsQuery = z.infer<typeof listNcrsQuerySchema>;

export const ncrDetailSchema = ncrSummarySchema.extend({
  sourceKind: z.enum(NCR_SOURCES),
  sourceRequestId: z.uuid().nullable(),
  description: z.string(),
  lang,
  wbsNodeId: z.uuid().nullable(),
  affectedWbsNodeId: z.uuid().nullable(),
  affectedLocationNodeId: z.uuid().nullable(),
  /** The company that answers: the responsible one, or the contractor that acts for it. */
  respondingOrgId: z.uuid().nullable(),
  disposition: z.enum(NCR_DISPOSITIONS).nullable(),
  issuedAt: instant.nullable(),
  voidReason: z.string().nullable(),
  /** Each round of root cause and action, oldest first. */
  responses: z.array(
    z.object({
      cycleNo: z.number().int(),
      capaRef: z.string(),
      rootCauseCategory: z.enum(NCR_ROOT_CAUSES),
      rootCauseNarrative: z.string(),
      proposedDisposition: z.enum(NCR_DISPOSITIONS),
      correctiveAction: z.string(),
      preventiveAction: z.string(),
      actionDueOn: day,
      lang,
      submittedAt: instant,
      decision: z.enum(['accepted', 'rejected']).nullable(),
      decidedAt: instant.nullable(),
      decisionComment: z.string().nullable(),
    }),
  ),
  rectifiedAt: instant.nullable(),
  rectificationNote: z.string().nullable(),
  reinspectionRequestId: z.uuid().nullable(),
  closedAt: instant.nullable(),
  effectivenessCheckedAt: instant.nullable(),
  effectivenessNote: z.string().nullable(),
  /** The decision taken where there is no contract to hold a cost. */
  noContractBasis: z.enum(NCR_NO_CONTRACT_BASES).nullable(),
  noContractReason: z.string().nullable(),
  costDecidedAt: instant.nullable(),
  issuerName: namedSchema,
  respondingName: namedSchema.nullable(),
  workPackage: inspectionNodeSchema.nullable(),
  affectedWorkPackage: inspectionNodeSchema.nullable(),
  affectedLocation: inspectionNodeSchema.nullable(),
  /** The reference of the inspection the report was raised from; null when the caller may not see it. */
  sourceRef: z.string().nullable(),
  reinspectionRef: z.string().nullable(),
  /** The inspections that would check this work again; empty unless `reinspection` is offered. */
  reinspectionOptions: z.array(z.object({ id: z.uuid(), ref: z.string() })),
  /** What the caller may do now, besides deciding `openStep`. */
  actions: z.array(z.enum(NCR_ACTIONS)),
  /** The step the action is accepted or sent back on, for whoever may decide it. */
  openStep: z.object({ stepId: z.uuid(), rowVersion: z.number().int() }).nullable(),
});
export type NcrDetail = z.infer<typeof ncrDetailSchema>;

/** What the form of a report offers the caller. */
export const ncrChoicesSchema = z.object({
  /** `false`: the caller writes no reports, and the lists are empty. */
  canCreate: z.boolean(),
  disciplines: z.array(z.string()),
  anyDiscipline: z.boolean(),
  locations: z.array(inspectionNodeSchema.extend({ only: z.array(z.string()).optional() })),
  workPackages: z.array(inspectionNodeSchema),
  /** The companies a report can be about. */
  companies: z.array(namedSchema.extend({ id: z.uuid(), signsIn: z.boolean() })),
  mainContractors: z.array(namedSchema.extend({ id: z.uuid() })),
  /** Rejected inspections a report can be raised from. */
  rejectedInspections: z.array(
    z.object({
      id: z.uuid(),
      ref: z.string(),
      disciplineCode: z.string(),
      locationNodeId: z.uuid(),
      wbsNodeId: z.uuid(),
      ownerOrgId: z.uuid(),
    }),
  ),
});
export type NcrChoices = z.infer<typeof ncrChoicesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const BASE = '/v1/projects/{projectId}/ncrs';
const ONE = `${BASE}/{ncrId}`;
const tags = ['quality'];
const hidden = problem('Missing, or not one the caller’s company may see');
const written = {
  200: { description: 'The NCR after the change', schema: ncrDetailSchema },
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: hidden,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state or a reference does not allow it'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const ncrChoicesRoute = defineRoute({
  operationId: 'getNcrChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/ncr-choices',
  summary: 'What the form of a report offers the caller.',
  tags,
  responses: {
    200: { description: 'The choices', schema: ncrChoicesSchema },
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const listNcrsRoute = defineRoute({
  operationId: 'listNcrs',
  method: 'get',
  path: BASE,
  summary: 'Non-conformance reports the caller may see, newest first.',
  tags,
  responses: {
    200: { description: 'The reports', schema: ncrListSchema },
    400: problem('Invalid query'),
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const getNcrRoute = defineRoute({
  operationId: 'getNcr',
  method: 'get',
  path: ONE,
  summary: 'One report with its rounds of root cause and action.',
  tags,
  responses: {
    200: { description: 'The report', schema: ncrDetailSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const createNcrRoute = defineRoute({
  operationId: 'createNcr',
  method: 'post',
  path: BASE,
  summary: 'Write a non-conformance report as a draft. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft', schema: ncrDetailSchema },
    400: written[400],
    403: written[403],
    404: hidden,
    409: written[409],
    422: written[422],
    428: written[428],
  },
});

const change = (operationId: string, path: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${ONE}/${path}`,
    summary: `${summary} Needs \`If-Match\` and \`Idempotency-Key\`.`,
    tags,
    responses: written,
  });

export const editNcrRoute = defineRoute({
  operationId: 'editNcr',
  method: 'put',
  path: ONE,
  summary: 'Rewrite a draft. Needs `If-Match`.',
  tags,
  responses: written,
});
export const issueNcrRoute = change('issueNcr', 'issue', 'Issue a draft.');
export const voidNcrRoute = change('voidNcr', 'void', 'Withdraw an issued report, with a reason.');
export const acknowledgeNcrRoute = change(
  'acknowledgeNcr',
  'acknowledge',
  'The answering company acknowledges.',
);
export const respondNcrRoute = change(
  'respondNcr',
  'response',
  'Send the root cause and the corrective and preventive action.',
);
export const rectifiedNcrRoute = change(
  'reportNcrRectified',
  'rectified',
  'Report the defect put right.',
);
export const reinspectionNcrRoute = change(
  'linkNcrReinspection',
  'reinspection',
  'Name the inspection request that checks the work again.',
);
export const closeNcrRoute = change('closeNcr', 'close', 'Close after a passed re-inspection.');
export const effectivenessNcrRoute = change(
  'checkNcrEffectiveness',
  'effectiveness',
  'Record that the preventive action works.',
);

export const NCR_ROUTES = [
  ncrChoicesRoute,
  listNcrsRoute,
  getNcrRoute,
  createNcrRoute,
  editNcrRoute,
  issueNcrRoute,
  voidNcrRoute,
  acknowledgeNcrRoute,
  respondNcrRoute,
  rectifiedNcrRoute,
  reinspectionNcrRoute,
  closeNcrRoute,
  effectivenessNcrRoute,
] as const;
