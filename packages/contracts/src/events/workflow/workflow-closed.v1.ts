import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * E-01 `workflow.closed`, cut down to a thin event (ADR-0013 PR 3): which workflow
 * instance closed, on which record, with which outcome. Duration, who closed it and
 * anything else are read from the workflow module's read interface, in tenant context.
 */
export const workflowClosedV1 = defineEventContract({
  type: 'workflow.closed.v1',
  aggregateType: 'workflow_instance',
  payload: z.strictObject({
    workflow_instance_id: z.uuid().meta({ sensitivity: 'S0' }),
    record_ref: z
      .strictObject({
        type: z
          .string()
          .max(64)
          .regex(/^[a-z][a-z0-9_]*$/)
          .meta({ sensitivity: 'S0' }),
        id: z.uuid().meta({ sensitivity: 'S0' }),
      })
      .meta({ sensitivity: 'S0' }),
    template_key: z
      .string()
      .max(96)
      .regex(/^[a-z0-9][a-z0-9_.]*$/)
      .meta({ sensitivity: 'S0' }),
    outcome: z
      .enum(['approved', 'approved_with_comments', 'rejected', 'noted', 'withdrawn'])
      .meta({ sensitivity: 'S1' }),
    cycle: z.number().int().min(1).max(1000).meta({ sensitivity: 'S0' }),
  }),
});
