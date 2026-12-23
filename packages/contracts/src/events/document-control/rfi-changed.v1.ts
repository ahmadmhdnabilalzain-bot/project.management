import { z } from 'zod';
import { defineEventContract } from '../contract.js';

export const RFI_CHANGES = [
  'sent',
  'clarification_requested',
  'replied',
  'answered',
  'closed',
  'voided',
  'reopened',
] as const;

/**
 * A request for information moved on. Ids only: what a reader is shown is read from the record,
 * under their own grant.
 */
export const rfiChangedV1 = defineEventContract({
  type: 'rfi.changed.v1',
  aggregateType: 'rfi',
  payload: z.strictObject({
    rfi_id: z.uuid().meta({ sensitivity: 'S0' }),
    change: z.enum(RFI_CHANGES).meta({ sensitivity: 'S0' }),
    /** The company that made the change. It holds the record, so its scope can read it. */
    acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
