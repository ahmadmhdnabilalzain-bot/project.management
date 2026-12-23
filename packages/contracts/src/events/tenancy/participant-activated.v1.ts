import { z } from 'zod';
import { defineEventContract } from '../contract.js';

/** A company accepted its place on a project and may now be given records. Ids only. */
export const participantActivatedV1 = defineEventContract({
  type: 'participant.activated.v1',
  aggregateType: 'participant',
  payload: z.strictObject({
    participant_id: z.uuid().meta({ sensitivity: 'S0' }),
    organisation_id: z.uuid().meta({ sensitivity: 'S0' }),
  }),
});
