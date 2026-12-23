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

/** A step opened for its assignees. Who they are is read through the engine; a notification is planned by ADR-0015's planner, never sent here. */
export const workflowStepOpenedV1 = defineEventContract({
  type: 'workflow.step_opened.v1',
  aggregateType: 'workflow_step',
  payload: z.strictObject({
    workflow_instance_id: workflowInstanceIdField,
    record_ref: workflowRecordRefField,
    template_key: workflowTemplateKeyField,
    step_id: workflowStepIdField,
    step_key: workflowStepKeyField,
    cycle: workflowCycleField,
    due_at: z.iso.datetime().nullable().meta({ sensitivity: 'S0' }),
    /** Set for a reassigned step: only these are told, the others were told already. */
    new_user_ids: z.array(z.uuid()).min(1).optional().meta({ sensitivity: 'S1' }),
  }),
});
