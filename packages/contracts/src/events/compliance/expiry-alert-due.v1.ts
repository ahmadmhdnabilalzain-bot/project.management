import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/**
 * `compliance.expiry_alert_due.v1` (PRV): a company's own document reached a warning step. Ids
 * and whether the date has passed, never a date, a number, a type or a name. It names no project:
 * the document is the company's.
 */
export const complianceExpiryAlertDueV1 = defineEventContract({
  type: 'compliance.expiry_alert_due.v1',
  // The notice, not the document: every step of one document is an event of its own.
  aggregateType: 'expiry_notice',
  payload: z.strictObject({
    /** The company that holds the document: it is read in that company's scope. */
    owner_org_id: z.uuid().meta({ sensitivity: 'S0' }),
    document_kind: z.enum(['person', 'company']).meta({ sensitivity: 'S0' }),
    document_id: z.uuid().meta({ sensitivity: 'S0' }),
    state: z.enum(['expiring', 'expired']).meta({ sensitivity: 'S0' }),
  }),
});
