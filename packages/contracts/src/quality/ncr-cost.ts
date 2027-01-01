/**
 * The cost of a non-conformance report (design `docs/design/04-quality.md` §2.6, G-24). The amount
 * travels on these routes only, between the two companies of the contract. The report itself says
 * no more than `costState` and `hasCost`.
 */
import { z } from 'zod';
import { defineRoute } from '../route-contract.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { visibleTextSchema } from '../visible-text.js';
import { NCR_LIMITS, NCR_NO_CONTRACT_BASES, ncrDetailSchema } from './ncrs.js';

export const NCR_BACKCHARGE_DECISIONS = ['none_required', 'estimated'] as const;
export type NcrBackchargeDecision = (typeof NCR_BACKCHARGE_DECISIONS)[number];
/** Decided on the contract with the responsible company, or without one on file. */
export const NCR_COST_PATHS = ['contract', 'no_contract'] as const;
export type NcrCostPath = (typeof NCR_COST_PATHS)[number];

const reason = visibleTextSchema(NCR_LIMITS.text);
/** Needed only when the caller holds more than one contract with the responsible company. */
const contractId = z.uuid().optional();

export const ncrCostRequestSchema = z.discriminatedUnion('decision', [
  z.strictObject({
    decision: z.literal('none_required'),
    basis: z.enum(NCR_NO_CONTRACT_BASES),
    reason,
    contractId,
  }),
  z.strictObject({
    decision: z.literal('estimated'),
    estimatedCostMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    currency: z.literal('AED'),
    reason,
    contractId,
  }),
]);
export type NcrCostRequest = z.infer<typeof ncrCostRequestSchema>;

export const ncrNoContractDecisionRequestSchema = z.strictObject({
  basis: z.enum(NCR_NO_CONTRACT_BASES),
  reason,
});
export type NcrNoContractDecisionRequest = z.infer<typeof ncrNoContractDecisionRequestSchema>;

export const ncrCostSchema = z.object({
  contractId: z.uuid(),
  decision: z.enum(NCR_BACKCHARGE_DECISIONS),
  noChargeBasis: z.enum(NCR_NO_CONTRACT_BASES).nullable(),
  reason: z.string(),
  estimatedCostMinor: z.number().int().nullable(),
  currency: z.string().nullable(),
  decidedAt: z.iso.datetime(),
});
export type NcrCost = z.infer<typeof ncrCostSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const ONE = '/v1/projects/{projectId}/ncrs/{ncrId}';
const tags = ['quality'];
const decided = {
  200: {
    description: 'The report after the decision, without the amount',
    schema: ncrDetailSchema,
  },
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: problem('Missing, or not one the caller’s company may see'),
  409: problem('Changed since it was read'),
  422: problem('The state or the contract does not allow it'),
  428: problem('`If-Match` is missing'),
};

export const getNcrCostRoute = defineRoute({
  operationId: 'getNcrCost',
  method: 'get',
  path: `${ONE}/cost`,
  summary: 'The cost decision, for the two companies of the contract.',
  tags,
  responses: {
    200: { description: 'The decision', schema: ncrCostSchema },
    403: problem('Not allowed'),
    404: problem('No decision this caller may read'),
  },
});
export const putNcrCostRoute = defineRoute({
  operationId: 'decideNcrCost',
  method: 'put',
  path: `${ONE}/cost`,
  summary: 'The employer records the estimate, or that nothing is charged. Needs `If-Match`.',
  tags,
  responses: decided,
});
export const putNcrNoContractDecisionRoute = defineRoute({
  operationId: 'decideNcrWithoutContract',
  method: 'put',
  path: `${ONE}/no-contract-decision`,
  summary: 'The decision for a subcontractor with no subcontract on file. Needs `If-Match`.',
  tags,
  responses: decided,
});

export const NCR_COST_ROUTES = [
  getNcrCostRoute,
  putNcrCostRoute,
  putNcrNoContractDecisionRoute,
] as const;
