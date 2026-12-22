import { z } from 'zod';
import { WORKFLOW_STEP_OUTCOMES } from '../../workflow/index.js';
import { defineEventContract } from '../contract.js';
import {
  workflowCycleField,
  workflowInstanceIdField,
  workflowRecordRefField,
  workflowStepIdField,
  workflowStepKeyField,
  workflowTemplateKeyField,
} from './workflow-fields.js';

/** A step was decided by a person or, for `deemed_accepted`, by the timer tick. */
export const workflowStepDecidedV1 = defineEventContract({
  type: 'workflow.step_decided.v1',
  aggregateType: 'workflow_step',
  payload: z.strictObject({
    workflow_instance_id: workflowInstanceIdField,
    record_ref: workflowRecordRefField,
    template_key: workflowTemplateKeyField,
    step_id: workflowStepIdField,
    step_key: workflowStepKeyField,
    cycle: workflowCycleField,
    outcome: z.enum(WORKFLOW_STEP_OUTCOMES).meta({ sensitivity: 'S1' }),
    decided_by: z.enum(['user', 'system']).meta({ sensitivity: 'S0' }),
    /** How long after its due moment the tick fired, when a timer caused this. */
    late_by_seconds: z.number().int().min(0).optional().meta({ sensitivity: 'S0' }),
  }),
});
