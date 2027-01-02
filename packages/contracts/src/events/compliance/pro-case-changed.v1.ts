import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * `compliance.pro_case_changed.v1` (PRV): something happened on a company's PRO case that somebody
 * is waiting for. Ids and the kind of change only: no name, paper or date. It names no project.
 */
export const complianceProCaseChangedV1 = defineEventContract({
  type: 'compliance.pro_case_changed.v1',
  // The line of the case's timeline: one change of one case is one event.
  aggregateType: 'pro_case_event',
  payload: z.strictObject({
    /** The company that holds the case: it is read in that company's scope. */
    owner_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    case_id: z.uuid().meta({ sensitivity: 'S0' }),
    change: z
      .enum(['assigned', 'blocked', 'completed', 'renewal_ready', 'paper_removed'])
      .meta({ sensitivity: 'S0' }),
  }),
});
