import { z } from 'zod';
import { defineEventContract } from '../contract.js';
import {
  workflowCycleField,
  workflowInstanceIdField,
  workflowRecordRefField,
  workflowStepIdField,
  workflowStepKeyField,
  workflowTemplateKeyField,
} from './workflow-fields.js';

/** E-02 `workflow.sla_breached` (webhook alias `step.overdue`): a step passed its due time, or a further escalation level fired. */
export const workflowSlaBreachedV1 = defineEventContract({
  type: 'workflow.sla_breached.v1',
  aggregateType: 'workflow_step',
  payload: z.strictObject({
    workflow_instance_id: workflowInstanceIdField,
    record_ref: workflowRecordRefField,
    template_key: workflowTemplateKeyField,
    step_id: workflowStepIdField,
    step_key: workflowStepKeyField,
    cycle: workflowCycleField,
    /** 0 for the breach itself, 1 and up for each escalation level. */
    escalation_level: z.number().int().min(0).max(10).meta({ sensitivity: 'S0' }),
    /** How long after its due moment the tick fired, when a timer caused this. */
    late_by_seconds: z.number().int().min(0).optional().meta({ sensitivity: 'S0' }),
  }),
});
