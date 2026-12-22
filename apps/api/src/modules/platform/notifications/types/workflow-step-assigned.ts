import { workflowStepOpenedV1 } from '@pm/contracts';
import { z } from 'zod';
import { WorkItemGateway } from '../../workflow/index.js';
import { defineNotificationType } from '../domain/notification-type.js';

const workItems = new WorkItemGateway();

/** "A step is waiting for you" (spec 01 §5.1): told to whoever holds an open item of the step. */
export const workflowStepAssigned = defineNotificationType({
  typeKey: 'workflow.step_assigned',
  class: 'assignment',
  urgency: 'normal',
  eventName: workflowStepOpenedV1.type,
  paramsSchema: z.strictObject({ stepKey: z.string().max(64).meta({ sensitivity: 'S0' }) }),
  messages: {
    en: { title: 'A step is waiting for you' },
    ar: { title: 'خطوة بانتظارك' },
  },
  reason: 'assignee',
  recipients: ({ tx, event }) =>
    workItems.openAssignees(tx, workflowStepOpenedV1.payload.parse(event.payload).step_id),
  content: (event) => {
    const payload = workflowStepOpenedV1.payload.parse(event.payload);
    return { record: payload.record_ref, params: { stepKey: payload.step_key } };
  },
});
