/** The figures of the decision log, as the caller may see them (design §5.1 and §6). */
import { z } from 'zod';
import { defineRoute } from '../route-contract.js';
import { COLLECTION, forbidden, tags } from './route-parts.js';
import { DECISION_CATEGORIES } from './values.js';

const count = z.number().int().min(0);

export const decisionSummarySchema = z.object({
  /** With the client, or back with the company that asks. Drafts are not counted. */
  open: count,
  overdue: count,
  /** Not late, and due today or in the seven days after it. */
  dueNext7Days: count,
  byCategory: z.array(
    z.object({ category: z.enum(DECISION_CATEGORIES), open: count, overdue: count }),
  ),
  /** The largest declared effect of one decision. Effects are never added up. */
  maxDeclaredSlipDays: count,
  oldestOverdueDays: count,
  decidedLateLast30Days: count,
});
export type DecisionSummary = z.infer<typeof decisionSummarySchema>;

export const getDecisionSummaryRoute = defineRoute({
  operationId: 'getClientDecisionSummary',
  method: 'get',
  path: `${COLLECTION}/summary`,
  summary: 'Counts of the open and late decisions the caller may see.',
  tags,
  responses: {
    200: { description: 'The counts', schema: decisionSummarySchema },
    403: forbidden,
  },
});
