import { z } from 'zod';
import { defineEventContract } from '../contract.js';

const payload = z.strictObject({
  alert_id: z.uuid().meta({ sensitivity: 'S0' }),
  rule_key: z.string().max(48).meta({ sensitivity: 'S0' }),
  subject_type: z.enum(['leaf', 'milestone', 'project']).meta({ sensitivity: 'S0' }),
  subject_id: z.uuid().meta({ sensitivity: 'S0' }),
  severity: z.enum(['watch', 'at_risk', 'missed']).meta({ sensitivity: 'S0' }),
  responsible_org_id: z.uuid().nullable().meta({ sensitivity: 'S0' }),
});

/** A delay alert opened, or its severity changed. Ids and codes only. */
export const progressAlertRaisedV1 = defineEventContract({
  type: 'progress_alert.raised.v1',
  aggregateType: 'progress_alert',
  payload,
});

/** A delay alert closed after two days without its condition. */
export const progressAlertClearedV1 = defineEventContract({
  type: 'progress_alert.cleared.v1',
  aggregateType: 'progress_alert',
  payload,
});

/**
 * One evaluation that opened alerts or made some worse. The notifications are planned from it, one
 * per person and run, however many alerts the run has.
 */
export const progressAlertRunRecordedV1 = defineEventContract({
  type: 'progress_alert_run.recorded.v1',
  aggregateType: 'progress_alert_run',
  payload: z.strictObject({
    run_at: z.iso.datetime().meta({ sensitivity: 'S0' }),
    /** Something is at risk or missed. */
    late: z.boolean().meta({ sensitivity: 'S0' }),
    /** Something is only to be watched. */
    watch: z.boolean().meta({ sensitivity: 'S0' }),
  }),
});
