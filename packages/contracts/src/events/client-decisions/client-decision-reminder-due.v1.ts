import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A decision is still awaited and its due date is a few working days off. */
export const clientDecisionReminderDueV1 = defineEventContract({
  type: 'client_decision.reminder_due.v1',
  // The reminder, not the decision: several reminders can fall on one version of it.
  aggregateType: 'client_decision_reminder',
  payload: z.strictObject({
    decision_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The company that raised it: the decision is read in its scope. */
    owner_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** The configured offset that fell: working days left before the due date. */
    offset_days: z.number().int().min(0).meta({ sensitivity: 'S0' }),
  }),
});
