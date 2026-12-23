import { workflowClosedV1, workflowReturnedV1 } from '@pm/contracts';
import { defineNotificationType } from '../domain/notification-type.js';
import { instanceSubmitters } from '../persistence/planner.repository.js';

/**
 * The answer to what somebody sent (design 02 §7.4, "code recorded"): the record came back, or its
 * review is complete. Told to whoever sent it, never before the chain says so (RULINGS §26). No
 * outcome, comment or amount is in the notice; the record shows each reader what they may see.
 */
export const workflowRecordReturned = defineNotificationType({
  typeKey: 'workflow.record_returned',
  class: 'outcome',
  urgency: 'normal',
  eventName: workflowReturnedV1.type,
  params: {},
  messages: {
    en: { title: 'What you sent was returned to you' },
    ar: { title: 'أُعيد إليكم ما أرسلتموه' },
  },
  reason: 'submitter',
  recipients: ({ tx, event }) =>
    instanceSubmitters(tx, workflowReturnedV1.payload.parse(event.payload).workflow_instance_id),
  content: (event) => ({
    record: workflowReturnedV1.payload.parse(event.payload).record_ref,
    params: {},
  }),
});

export const workflowRecordClosed = defineNotificationType({
  typeKey: 'workflow.record_closed',
  class: 'outcome',
  urgency: 'normal',
  eventName: workflowClosedV1.type,
  params: {},
  messages: {
    en: { title: 'The review of what you sent is complete' },
    ar: { title: 'اكتملت مراجعة ما أرسلتموه' },
  },
  reason: 'submitter',
  recipients: async ({ tx, event }) => {
    const { outcome, workflow_instance_id: instanceId } = workflowClosedV1.payload.parse(
      event.payload,
    );
    // A withdrawal is the sender's own act, or the module clearing its record: nothing to answer.
    return outcome === 'withdrawn' ? [] : instanceSubmitters(tx, instanceId);
  },
  content: (event) => ({
    record: workflowClosedV1.payload.parse(event.payload).record_ref,
    params: {},
  }),
});
