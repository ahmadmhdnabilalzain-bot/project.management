import { workflowStepOpenedV1 } from '@pm/contracts';
import { WorkItemGateway } from '../../workflow/index.js';
import { defineNotificationType } from '../domain/notification-type.js';

const workItems = new WorkItemGateway();

/** "A step is waiting for you" (spec 01 §5.1): told to whoever holds an open item of the step. */
export const workflowStepAssigned = defineNotificationType({
  typeKey: 'workflow.step_assigned',
  class: 'assignment',
  urgency: 'normal',
  eventName: workflowStepOpenedV1.type,
  // No step key: no closed list of them exists, and the title does not name the step.
  params: {},
  messages: {
    en: { title: 'A step is waiting for you' },
    ar: { title: 'خطوة بانتظارك' },
  },
  reason: 'assignee',
  recipients: async ({ tx, event }) => {
    const payload = workflowStepOpenedV1.payload.parse(event.payload);
    const holders = await workItems.openAssignees(tx, payload.step_id);
    const added = payload.new_user_ids;
    return added === undefined ? holders : holders.filter(({ userId }) => added.includes(userId));
  },
  content: (event) => {
    const payload = workflowStepOpenedV1.payload.parse(event.payload);
    return { record: payload.record_ref, params: {} };
  },
});
