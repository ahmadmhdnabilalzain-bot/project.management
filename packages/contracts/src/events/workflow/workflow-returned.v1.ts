import { z } from 'zod';
import { defineEventContract } from '../contract.js';
import {
  workflowCycleField,
  workflowInstanceIdField,
  workflowRecordRefField,
  workflowTemplateKeyField,
} from './workflow-fields.js';

/** A cycle ended with `revise_and_resubmit` or `rejected`; the instance now awaits resubmission (ADR-0014 D3). */
export const workflowReturnedV1 = defineEventContract({
  type: 'workflow.returned.v1',
  aggregateType: 'workflow_instance',
  payload: z.strictObject({
    workflow_instance_id: workflowInstanceIdField,
    record_ref: workflowRecordRefField,
    template_key: workflowTemplateKeyField,
    outcome: z.enum(['revise_and_resubmit', 'rejected']).meta({ sensitivity: 'S1' }),
    cycle: workflowCycleField,
  }),
});
