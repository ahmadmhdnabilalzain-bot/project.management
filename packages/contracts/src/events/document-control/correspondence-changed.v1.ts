import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A reply is its own record, so it is announced as `sent`. */
export const CORRESPONDENCE_CHANGES = [
  'sent',
  'acknowledged',
  'effect_stated',
  'closed',
  'voided',
] as const;

/**
 * An instruction, letter or memo moved on. Ids only: what a reader is shown is read from the record,
 * under their own grant.
 */
export const correspondenceChangedV1 = defineEventContract({
  type: 'correspondence.changed.v1',
  aggregateType: 'correspondence',
  payload: z.strictObject({
    correspondence_id: z.uuid().meta({ sensitivity: 'S0' }),
    change: z.enum(CORRESPONDENCE_CHANGES).meta({ sensitivity: 'S0' }),
    /** The company that made the change. It holds the record, so its scope can read it. */
    acting_org_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
