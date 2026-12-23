import { z } from 'zod';
import { WORKFLOW_SYSTEM_WITHDRAW_REASONS } from '../../workflow/index.js';
import { defineEventContract } from '../contract.js';
import {
  workflowCycleField,
  workflowInstanceIdField,
  workflowRecordRefField,
  workflowTemplateKeyField,
} from './workflow-fields.js';

/**
 * E-01 `workflow.closed` (ADR-0014 D3, D7), a thin event: which instance closed, on which
 * record, with which outcome. Anything else is read through the engine's read interface,
 * in tenant context.
 *
 * The contract evolved additively (ADR-0013 D8): `deemed_accepted` joined the outcomes, and
 * `decisive_outcome` and `closed_by` are optional so earlier producers and fixtures still
 * validate. The engine always sends both, and it never sends `rejected` as a close outcome:
 * a rejection returns the record to its author and is carried by `workflow.returned.v1`.
 */
export const workflowClosedV1 = defineEventContract({
  type: 'workflow.closed.v1',
  aggregateType: 'workflow_instance',
  payload: z.strictObject({
    workflow_instance_id: workflowInstanceIdField,
    record_ref: workflowRecordRefField,
    template_key: workflowTemplateKeyField,
    outcome: z
      .enum([
        'approved',
        'approved_with_comments',
        'rejected',
        'noted',
        'deemed_accepted',
        'withdrawn',
      ])
      .meta({ sensitivity: 'S1' }),
    /** The last non-informational decision of the cycle, or null: a chain that ends with an acknowledgement is still told apart. */
    decisive_outcome: z
      .enum(['approved', 'approved_with_comments', 'deemed_accepted'])
      .nullable()
      .optional()
      .meta({ sensitivity: 'S1' }),
    closed_by: z.enum(['user', 'system']).optional().meta({ sensitivity: 'S0' }),
    /** Present only when the owning module withdrew the instance as the system. */
    reason_code: z.enum(WORKFLOW_SYSTEM_WITHDRAW_REASONS).optional().meta({ sensitivity: 'S0' }),
    cycle: workflowCycleField,
    /** The steps that were open when the instance was withdrawn: who held them is told. */
    withdrawn_step_ids: z.array(z.uuid()).max(100).optional().meta({ sensitivity: 'S0' }),
  }),
});
