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

/** A reminder offset before a step's due time was reached. The planner turns it into a notification (ADR-0015). */
export const workflowStepReminderDueV1 = defineEventContract({
  type: 'workflow.step_reminder_due.v1',
  aggregateType: 'workflow_step',
  payload: z.strictObject({
    workflow_instance_id: workflowInstanceIdField,
    record_ref: workflowRecordRefField,
    template_key: workflowTemplateKeyField,
    step_id: workflowStepIdField,
    step_key: workflowStepKeyField,
    cycle: workflowCycleField,
    /** How long after its due moment the tick fired, when a timer caused this. */
    late_by_seconds: z.number().int().min(0).optional().meta({ sensitivity: 'S0' }),
  }),
});
