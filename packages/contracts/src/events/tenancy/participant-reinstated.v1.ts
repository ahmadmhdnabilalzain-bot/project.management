import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** The host took a suspended company back, in the parts that suspension stopped. One event for one act: its administrators are told once. Ids only. */
export const participantReinstatedV1 = defineEventContract({
  type: 'participant.reinstated.v1',
  aggregateType: 'participant',
  payload: z.strictObject({
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
    /** Every part the act changed; the one it was asked on comes first. */
    participant_ids: z.array(z.uuid()).min(1).meta({ sensitivity: 'S0' }),
  }),
});
