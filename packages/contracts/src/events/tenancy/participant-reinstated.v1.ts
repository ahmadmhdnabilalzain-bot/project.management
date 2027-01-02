import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** The host took a suspended company back. Ids only: its administrators are told. */
export const participantReinstatedV1 = defineEventContract({
  type: 'participant.reinstated.v1',
  aggregateType: 'participant',
  payload: z.strictObject({
    participant_id: z.uuid().meta({ sensitivity: 'S0' }),
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
