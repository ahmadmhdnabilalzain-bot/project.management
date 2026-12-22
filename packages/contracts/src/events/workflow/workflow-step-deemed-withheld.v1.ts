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

/**
 * A deemed outcome was due and the system was too late to grant it. The step stays open: both sides
 * are told that the automatic decision was withheld because the system was late.
 *
 * Open point: a CON instance emits no event yet, so its withheld outcome is only the mark on the
 * step, the audit entry and the operator alert until CON event types exist.
 */
export const workflowStepDeemedWithheldV1 = defineEventContract({
  type: 'workflow.step_deemed_withheld.v1',
  aggregateType: 'workflow_step',
  payload: z.strictObject({
    workflow_instance_id: workflowInstanceIdField,
    record_ref: workflowRecordRefField,
    template_key: workflowTemplateKeyField,
    step_id: workflowStepIdField,
    step_key: workflowStepKeyField,
    cycle: workflowCycleField,
    late_by_seconds: z.number().int().min(0).meta({ sensitivity: 'S0' }),
  }),
});
